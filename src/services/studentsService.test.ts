import { describe, expect, it, vi } from "vitest";
import type { RosterDryRunDiff } from "@/domain/rosterCsv";
import { PAUSED_DB_USER_MESSAGE } from "@/services/authErrors";
import type { StudentInsert, StudentRow } from "@/services/database.types";
import {
  STUDENT_SELECT_COLUMNS,
  createStudentsService,
  type StudentImportDiffInput,
} from "@/services/studentsService";
import {
  SupabaseConfigError,
  type TypedSupabaseClient,
} from "@/services/supabaseClient";

interface MockPostgrestResponse<T = unknown> {
  data: T | null;
  error: unknown;
  status?: number;
  statusText?: string;
}

const STUDENT_1: StudentRow = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Peña, Mateo",
  section: "7-A",
  qr_value: "STU-QR-001",
  created_at: "2026-12-20T00:00:00.000Z",
  updated_at: "2026-12-20T00:00:00.000Z",
};

const STUDENT_2: StudentRow = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Santos, Alex Rivera",
  section: "7-B",
  qr_value: "STU-QR-002",
  created_at: "2026-12-20T00:00:00.000Z",
  updated_at: "2026-12-20T00:00:00.000Z",
};

interface MockStudentsClientHarness {
  readonly client: TypedSupabaseClient;
  readonly calls: {
    readonly from: string[];
    readonly select: string[];
    readonly order: Array<{ column: string; ascending: boolean }>;
    readonly insert: unknown[];
    readonly update: Array<{ payload: unknown; eqColumn: string; eqValue: unknown }>;
    readonly deleteCount: number;
    readonly sequence: string[];
  };
}

function createMockStudentsClient(handlers: {
  onList?: () => Promise<MockPostgrestResponse<StudentRow[]>>;
  onInsert?: (payload: unknown) => Promise<MockPostgrestResponse<StudentRow>>;
  onUpdate?: (
    payload: unknown,
    eqColumn: string,
    eqValue: unknown,
  ) => Promise<MockPostgrestResponse<StudentRow>>;
}): MockStudentsClientHarness {
  const calls = {
    from: [] as string[],
    select: [] as string[],
    order: [] as Array<{ column: string; ascending: boolean }>,
    insert: [] as unknown[],
    update: [] as Array<{ payload: unknown; eqColumn: string; eqValue: unknown }>,
    deleteCount: 0,
    sequence: [] as string[],
  };

  const client = {
    from(table: string) {
      calls.from.push(table);
      return {
        select(columns: string) {
          calls.select.push(columns);
          const orderChain = {
            order(column: string, opts?: { ascending?: boolean }) {
              calls.order.push({
                column,
                ascending: opts?.ascending ?? true,
              });
              if (calls.order.length >= 2) {
                calls.sequence.push("list");
                return handlers.onList
                  ? handlers.onList()
                  : Promise.resolve({ data: [], error: null, status: 200 });
              }
              return orderChain;
            },
          };
          return orderChain;
        },
        insert(payload: unknown) {
          calls.insert.push(payload);
          calls.sequence.push("insert");
          return {
            select(columns: string) {
              calls.select.push(columns);
              return {
                single() {
                  return handlers.onInsert
                    ? handlers.onInsert(payload)
                    : Promise.resolve({ data: STUDENT_1, error: null, status: 201 });
                },
              };
            },
          };
        },
        update(payload: unknown) {
          return {
            eq(eqColumn: string, eqValue: unknown) {
              calls.update.push({ payload, eqColumn, eqValue });
              calls.sequence.push(`update:${String(eqValue)}`);
              return {
                select(columns: string) {
                  calls.select.push(columns);
                  return {
                    single() {
                      return handlers.onUpdate
                        ? handlers.onUpdate(payload, eqColumn, eqValue)
                        : Promise.resolve({
                            data: STUDENT_1,
                            error: null,
                            status: 200,
                          });
                    },
                  };
                },
              };
            },
          };
        },
        delete() {
          calls.deleteCount += 1;
          throw new Error("DELETE must never be called by studentsService");
        },
      };
    },
  } as unknown as TypedSupabaseClient;

  return { client, calls };
}

describe("studentsService (T-20)", () => {
  describe("listStudents", () => {
    it("queries students ordered by section ASC, name ASC with explicit columns", async () => {
      const harness = createMockStudentsClient({
        onList: async () => ({
          data: [STUDENT_1, STUDENT_2],
          error: null,
          status: 200,
        }),
      });
      const service = createStudentsService({ client: harness.client });

      const result = await service.listStudents();

      expect(result).toEqual({ ok: true, data: [STUDENT_1, STUDENT_2] });
      expect(harness.calls.from).toEqual(["students"]);
      expect(harness.calls.select).toEqual([STUDENT_SELECT_COLUMNS]);
      expect(harness.calls.order).toEqual([
        { column: "section", ascending: true },
        { column: "name", ascending: true },
      ]);
      expect(harness.calls.deleteCount).toBe(0);
    });

    it("merges outer PostgREST HTTP 401 onto error and maps to AUTH_REQUIRED", async () => {
      const harness = createMockStudentsClient({
        onList: async () => ({
          data: null,
          error: { message: "JWT expired" },
          status: 401,
        }),
      });
      const service = createStudentsService({ client: harness.client });

      const result = await service.listStudents();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("AUTH_REQUIRED");
        expect(result.error.httpStatus).toBe(401);
        expect(result.error.rawError).toMatchObject({
          message: "JWT expired",
          status: 401,
        });
      }
    });

    it("merges outer status when error has { status: undefined } and preserves non-enumerable Error props", async () => {
      const undefinedStatusHarness = createMockStudentsClient({
        onList: async () => ({
          data: null,
          error: { status: undefined, message: "JWT expired" },
          status: 401,
        }),
      });
      const undefinedStatusResult = await createStudentsService({
        client: undefinedStatusHarness.client,
      }).listStudents();

      expect(undefinedStatusResult.ok).toBe(false);
      if (!undefinedStatusResult.ok) {
        expect(undefinedStatusResult.error.code).toBe("AUTH_REQUIRED");
        expect(undefinedStatusResult.error.httpStatus).toBe(401);
        expect(undefinedStatusResult.error.rawError).toMatchObject({
          message: "JWT expired",
          status: 401,
        });
      }

      const nativeErr = new TypeError("Failed to fetch");
      const nativeErrHarness = createMockStudentsClient({
        onList: async () => ({
          data: null,
          error: nativeErr,
          status: 503,
        }),
      });
      const nativeErrResult = await createStudentsService({
        client: nativeErrHarness.client,
      }).listStudents();

      expect(nativeErrResult.ok).toBe(false);
      if (!nativeErrResult.ok) {
        expect(nativeErrResult.error.code).toBe("PAUSED_OR_UNREACHABLE");
        expect(nativeErrResult.error.rawError).toMatchObject({
          name: "TypeError",
          message: "Failed to fetch",
          status: 503,
        });
      }
    });

    it.each(["PGRST301", "PGRST302", "PGRST303"])(
      "maps PostgREST %s to AUTH_REQUIRED",
      async (pgrstCode) => {
        const harness = createMockStudentsClient({
          onList: async () => ({
            data: null,
            error: { code: pgrstCode, message: "JWT invalid" },
            status: 401,
          }),
        });
        const service = createStudentsService({ client: harness.client });

        const result = await service.listStudents();

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe("AUTH_REQUIRED");
        }
      },
    );

    it("maps HTTP 503 and network TypeError to PAUSED_OR_UNREACHABLE", async () => {
      const pausedHarness = createMockStudentsClient({
        onList: async () => ({
          data: null,
          error: { message: "Service Unavailable" },
          status: 503,
        }),
      });
      const pausedResult = await createStudentsService({
        client: pausedHarness.client,
      }).listStudents();

      expect(pausedResult.ok).toBe(false);
      if (!pausedResult.ok) {
        expect(pausedResult.error.code).toBe("PAUSED_OR_UNREACHABLE");
        expect(pausedResult.error.userMessage).toBe(PAUSED_DB_USER_MESSAGE);
        expect(pausedResult.error.retryable).toBe(true);
      }

      const fetchHarness = createMockStudentsClient({
        onList: async () => {
          throw new TypeError("Failed to fetch");
        },
      });
      const fetchResult = await createStudentsService({
        client: fetchHarness.client,
      }).listStudents();

      expect(fetchResult.ok).toBe(false);
      if (!fetchResult.ok) {
        expect(fetchResult.error.code).toBe("PAUSED_OR_UNREACHABLE");
      }
    });

    it("maps 42501 and HTTP 403 to RLS_DENIED (never AUTH_REQUIRED)", async () => {
      const rlsHarness = createMockStudentsClient({
        onList: async () => ({
          data: null,
          error: { code: "42501", message: "permission denied for table students" },
          status: 403,
        }),
      });
      const rlsResult = await createStudentsService({
        client: rlsHarness.client,
      }).listStudents();

      expect(rlsResult.ok).toBe(false);
      if (!rlsResult.ok) {
        expect(rlsResult.error.code).toBe("RLS_DENIED");
        expect(rlsResult.error.sqlState).toBe("42501");
      }
    });

    it("maps SupabaseConfigError thrown during client resolution to CONFIG_ERROR", async () => {
      const harness = createMockStudentsClient({
        onList: async () => {
          throw new SupabaseConfigError("Missing env", ["VITE_SUPABASE_URL"]);
        },
      });
      const result = await createStudentsService({
        client: harness.client,
      }).listStudents();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("CONFIG_ERROR");
        expect(result.error.retryable).toBe(false);
      }
    });
  });

  describe("createStudent", () => {
    it("validates locally and rejects blank fields without calling Supabase", async () => {
      const onInsert = vi.fn();
      const harness = createMockStudentsClient({ onInsert });
      const service = createStudentsService({ client: harness.client });

      const result = await service.createStudent({
        name: "   ",
        section: "7-A",
        qr_value: "STU-QR-099",
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("VALIDATION_ERROR");
        expect(result.error.issues?.some((i) => i.field === "name")).toBe(true);
      }
      expect(onInsert).not.toHaveBeenCalled();
    });

    it("trims input, inserts StudentInsert, and returns StudentRow", async () => {
      const input: StudentInsert = {
        name: "  Peña, Mateo  ",
        section: " 7-A ",
        qr_value: " STU-QR-001 ",
      };
      const harness = createMockStudentsClient({
        onInsert: async () => ({
          data: STUDENT_1,
          error: null,
          status: 201,
        }),
      });
      const service = createStudentsService({ client: harness.client });

      const result = await service.createStudent(input);

      expect(result).toEqual({ ok: true, data: STUDENT_1 });
      expect(harness.calls.insert).toEqual([
        { name: "Peña, Mateo", section: "7-A", qr_value: "STU-QR-001" },
      ]);
      // Caller input must not be mutated
      expect(input.name).toBe("  Peña, Mateo  ");
    });

    it("maps 23505 (uq_students_qr_value) to UNIQUE_VIOLATION with friendly message", async () => {
      const harness = createMockStudentsClient({
        onInsert: async () => ({
          data: null,
          error: {
            code: "23505",
            message: 'duplicate key value violates unique constraint "uq_students_qr_value"',
            details: "Key (qr_value)=(STU-QR-001) already exists.",
          },
          status: 409,
        }),
      });
      const result = await createStudentsService({
        client: harness.client,
      }).createStudent({
        name: "Peña, Mateo",
        section: "7-A",
        qr_value: "STU-QR-001",
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("UNIQUE_VIOLATION");
        expect(result.error.constraint).toBe("uq_students_qr_value");
        expect(result.error.userMessage).toMatch(/QR value already exists/i);
        expect(result.error.userMessage).not.toContain("Key (qr_value)");
      }
    });

    it("maps 23514 constraint names via prototype-safe lookup to CHECK_VIOLATION", async () => {
      const harness = createMockStudentsClient({
        onInsert: async () => ({
          data: null,
          error: {
            code: "23514",
            message: 'new row violates check constraint "students_section_not_blank"',
          },
          status: 400,
        }),
      });
      const result = await createStudentsService({
        client: harness.client,
      }).createStudent({
        name: "Peña, Mateo",
        section: "7-A",
        qr_value: "STU-QR-001",
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("CHECK_VIOLATION");
        expect(result.error.constraint).toBe("students_section_not_blank");
        expect(result.error.userMessage).toMatch(/section/i);
      }
    });
  });

  describe("applyRosterDiff", () => {
    it("blocks immediately with zero DB calls when diff.errors is non-empty", async () => {
      const onUpdate = vi.fn();
      const onInsert = vi.fn();
      const harness = createMockStudentsClient({ onUpdate, onInsert });
      const service = createStudentsService({ client: harness.client });

      const diff: StudentImportDiffInput = {
        toUpdate: [],
        toInsert: [
          {
            lineNumber: 2,
            student: { name: "Reyes, Mia", section: "7-A", qr_value: "STU-QR-003" },
          },
        ],
        errors: [
          {
            code: "DUPLICATE_QR_VALUE",
            lineNumber: 2,
            field: "qr_value",
            qrValue: "STU-QR-003",
            conflictingLineNumbers: [2, 3],
            message: 'Line 2: Duplicate qr_value "STU-QR-003" conflicts with lines 2, 3.',
          },
        ],
      };

      const result = await service.applyRosterDiff(diff);

      expect(result.status).toBe("blocked");
      expect(result.notAttemptedCount).toBe(1);
      expect(onUpdate).not.toHaveBeenCalled();
      expect(onInsert).not.toHaveBeenCalled();
    });

    it("executes updates sequentially by entry.studentId first, then inserts, with zero deletes", async () => {
      const updatedRow: StudentRow = { ...STUDENT_1, section: "7-B" };
      const insertedRow: StudentRow = {
        id: "33333333-3333-4333-8333-333333333333",
        name: "Reyes, Mia",
        section: "7-A",
        qr_value: "STU-QR-003",
        created_at: "2026-12-20T00:00:00.000Z",
        updated_at: "2026-12-20T00:00:00.000Z",
      };

      const harness = createMockStudentsClient({
        onUpdate: async () => ({ data: updatedRow, error: null, status: 200 }),
        onInsert: async () => ({ data: insertedRow, error: null, status: 201 }),
      });
      const service = createStudentsService({ client: harness.client });

      const diff: Pick<RosterDryRunDiff, "toInsert" | "toUpdate"> = {
        toUpdate: [
          {
            lineNumber: 2,
            studentId: STUDENT_1.id,
            qr_value: STUDENT_1.qr_value,
            name: STUDENT_1.name,
            section: "7-B",
            previousName: STUDENT_1.name,
            previousSection: "7-A",
            changedFields: ["section"],
            update: {
              name: STUDENT_1.name,
              section: "7-B",
              qr_value: STUDENT_1.qr_value,
            },
          },
        ],
        toInsert: [
          {
            lineNumber: 3,
            student: { name: "Reyes, Mia", section: "7-A", qr_value: "STU-QR-003" },
          },
        ],
      };

      const result = await service.applyRosterDiff(diff);

      expect(result.status).toBe("success");
      expect(result.updated).toEqual([updatedRow]);
      expect(result.inserted).toEqual([insertedRow]);
      expect(result.failed).toEqual([]);
      expect(result.notAttemptedCount).toBe(0);
      expect(harness.calls.sequence).toEqual([`update:${STUDENT_1.id}`, "insert"]);
      expect(harness.calls.update[0]).toEqual({
        payload: {
          name: STUDENT_1.name,
          section: "7-B",
          qr_value: STUDENT_1.qr_value,
        },
        eqColumn: "id",
        eqValue: STUDENT_1.id,
      });
      expect(harness.calls.deleteCount).toBe(0);
    });

    it("continues on row-level errors (PGRST116, 23505) and reports partial_failure", async () => {
      const insertedRow: StudentRow = {
        id: "33333333-3333-4333-8333-333333333333",
        name: "Reyes, Mia",
        section: "7-A",
        qr_value: "STU-QR-003",
        created_at: "2026-12-20T00:00:00.000Z",
        updated_at: "2026-12-20T00:00:00.000Z",
      };

      let insertIdx = 0;
      const harness = createMockStudentsClient({
        onUpdate: async () => ({
          data: null,
          error: { code: "PGRST116", message: "The result contains 0 rows" },
          status: 406,
        }),
        onInsert: async () => {
          insertIdx += 1;
          if (insertIdx === 1) {
            return { data: insertedRow, error: null, status: 201 };
          }
          return {
            data: null,
            error: {
              code: "23505",
              message: 'duplicate key value violates unique constraint "uq_students_qr_value"',
            },
            status: 409,
          };
        },
      });
      const service = createStudentsService({ client: harness.client });

      const result = await service.applyRosterDiff({
        toUpdate: [
          {
            lineNumber: 2,
            studentId: STUDENT_1.id,
            qr_value: STUDENT_1.qr_value,
            name: STUDENT_1.name,
            section: "7-C",
            previousName: STUDENT_1.name,
            previousSection: "7-A",
            changedFields: ["section"],
            update: { section: "7-C" },
          },
        ],
        toInsert: [
          {
            lineNumber: 3,
            student: { name: "Reyes, Mia", section: "7-A", qr_value: "STU-QR-003" },
          },
          {
            lineNumber: 4,
            student: { name: "Cruz, Noel", section: "7-A", qr_value: "STU-QR-002" },
          },
        ],
      });

      expect(result.status).toBe("partial_failure");
      expect(result.inserted).toEqual([insertedRow]);
      expect(result.updated).toEqual([]);
      expect(result.failed).toHaveLength(2);
      expect(result.failed[0]?.error.code).toBe("NOT_FOUND");
      expect(result.failed[0]?.lineNumber).toBe(2);
      expect(result.failed[1]?.error.code).toBe("UNIQUE_VIOLATION");
      expect(result.failed[1]?.lineNumber).toBe(4);
      expect(result.notAttemptedCount).toBe(0);
    });

    it("aborts immediately on AUTH_REQUIRED and sets notAttemptedCount", async () => {
      const onInsert = vi.fn();
      const harness = createMockStudentsClient({
        onUpdate: async () => ({
          data: null,
          error: { code: "PGRST301", message: "JWT expired" },
          status: 401,
        }),
        onInsert,
      });
      const service = createStudentsService({ client: harness.client });

      const result = await service.applyRosterDiff({
        toUpdate: [
          {
            lineNumber: 2,
            studentId: STUDENT_1.id,
            qr_value: STUDENT_1.qr_value,
            name: STUDENT_1.name,
            section: "7-C",
            previousName: STUDENT_1.name,
            previousSection: "7-A",
            changedFields: ["section"],
            update: { section: "7-C" },
          },
        ],
        toInsert: [
          {
            lineNumber: 3,
            student: { name: "Reyes, Mia", section: "7-A", qr_value: "STU-QR-003" },
          },
        ],
      });

      expect(result.status).toBe("failed");
      expect(result.abortedReason).toBe("AUTH_REQUIRED");
      expect(result.notAttemptedCount).toBe(1);
      expect(onInsert).not.toHaveBeenCalled();
    });

    it("aborts immediately on PAUSED_OR_UNREACHABLE and preserves partial commits", async () => {
      const updatedRow: StudentRow = { ...STUDENT_1, section: "7-C" };
      const harness = createMockStudentsClient({
        onUpdate: async () => ({ data: updatedRow, error: null, status: 200 }),
        onInsert: async () => ({
          data: null,
          error: { message: "Service Unavailable" },
          status: 503,
        }),
      });
      const service = createStudentsService({ client: harness.client });

      const result = await service.applyRosterDiff({
        toUpdate: [
          {
            lineNumber: 2,
            studentId: STUDENT_1.id,
            qr_value: STUDENT_1.qr_value,
            name: STUDENT_1.name,
            section: "7-C",
            previousName: STUDENT_1.name,
            previousSection: "7-A",
            changedFields: ["section"],
            update: { section: "7-C" },
          },
        ],
        toInsert: [
          {
            lineNumber: 3,
            student: { name: "Reyes, Mia", section: "7-A", qr_value: "STU-QR-003" },
          },
          {
            lineNumber: 4,
            student: { name: "Cruz, Noel", section: "7-A", qr_value: "STU-QR-004" },
          },
        ],
      });

      expect(result.status).toBe("partial_failure");
      expect(result.abortedReason).toBe("PAUSED_OR_UNREACHABLE");
      expect(result.updated).toEqual([updatedRow]);
      expect(result.failed).toHaveLength(1);
      expect(result.notAttemptedCount).toBe(1);
    });
  });
});
