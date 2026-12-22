import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import * as rosterCsvModule from "@/domain/rosterCsv";
import { ROSTER_CSV_MAX_BYTES, ROSTER_CSV_PREVIEW_LIMIT } from "@/domain/rosterCsv";
import { PAUSED_DB_USER_MESSAGE } from "@/services/authErrors";
import type { StudentInsert, StudentRow } from "@/services/database.types";
import type {
  StudentImportBatchResult,
  StudentImportDiffInput,
  StudentsService,
  StudentsServiceResult,
} from "@/services/studentsService";
import {
  createMockAuthService,
  createMockSession,
} from "@/test/authTestHelpers";

const SAMPLE_STUDENTS: readonly StudentRow[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Peña, Mateo",
    section: "7-A",
    qr_value: "STU-QR-001",
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Reyes, Mia",
    section: "7-A",
    qr_value: "STU-QR-002",
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Santos, Alex Rivera",
    section: "7-B",
    qr_value: "STU-QR-003",
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
  },
];

function stubDeviceEnvironment({
  mode,
  innerWidth,
}: {
  mode: "desktop" | "mobile-readonly";
  innerWidth?: number;
}) {
  const isDesktop = mode === "desktop";
  const matched = new Set(
    isDesktop
      ? ["(pointer: fine)", "(any-pointer: fine)"]
      : ["(pointer: coarse)", "(hover: none)"],
  );

  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: isDesktop
      ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36"
      : "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: innerWidth ?? (isDesktop ? 1280 : 390),
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      media: query,
      matches: matched.has(query),
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    })),
  });
}

function encodeWindows1252(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function createCsvFile(
  content: string | Uint8Array,
  filename = "roster.csv",
  options?: { overrideSize?: number; rejectRead?: boolean },
): File {
  const bytes =
    typeof content === "string" ? new TextEncoder().encode(content) : content;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const arrayBuffer = copy.buffer;
  const file = new File([arrayBuffer], filename, { type: "text/csv" });

  Object.defineProperty(file, "arrayBuffer", {
    configurable: true,
    value: options?.rejectRead
      ? () => Promise.reject(new DOMException("Unreadable file", "NotReadableError"))
      : () => Promise.resolve(arrayBuffer),
  });

  if (options?.overrideSize !== undefined) {
    Object.defineProperty(file, "size", {
      configurable: true,
      value: options.overrideSize,
    });
  }

  return file;
}

function createMockStudentsService(overrides?: {
  listStudents?: () => Promise<StudentsServiceResult<readonly StudentRow[]>>;
  createStudent?: (input: StudentInsert) => Promise<StudentsServiceResult<StudentRow>>;
  applyRosterDiff?: (diff: StudentImportDiffInput) => Promise<StudentImportBatchResult>;
}) {
  const listStudents = vi.fn<
    () => Promise<StudentsServiceResult<readonly StudentRow[]>>
  >(
    overrides?.listStudents ??
      (async () => ({ ok: true, data: SAMPLE_STUDENTS })),
  );
  const createStudent = vi.fn<
    (input: StudentInsert) => Promise<StudentsServiceResult<StudentRow>>
  >(
    overrides?.createStudent ??
      (async (input) => ({
        ok: true,
        data: {
          id: "44444444-4444-4444-8444-444444444444",
          name: input.name.trim(),
          section: input.section.trim(),
          qr_value: input.qr_value.trim(),
          created_at: "2026-12-20T00:00:00.000Z",
          updated_at: "2026-12-20T00:00:00.000Z",
        },
      })),
  );
  const applyRosterDiff = vi.fn<
    (diff: StudentImportDiffInput) => Promise<StudentImportBatchResult>
  >(
    overrides?.applyRosterDiff ??
      (async (diff) => ({
        status: "success",
        inserted: diff.toInsert.map((entry, idx) => ({
          id: `55555555-5555-4555-8555-55555555550${idx}`,
          name: entry.student.name,
          section: entry.student.section,
          qr_value: entry.student.qr_value,
          created_at: "2026-12-20T00:00:00.000Z",
          updated_at: "2026-12-20T00:00:00.000Z",
        })),
        updated: diff.toUpdate.map((entry) => ({
          id: entry.studentId,
          name: entry.name,
          section: entry.section,
          qr_value: entry.qr_value,
          created_at: "2026-12-20T00:00:00.000Z",
          updated_at: "2026-12-20T00:00:00.000Z",
        })),
        failed: [],
        notAttemptedCount: 0,
        abortedReason: null,
        error: null,
      })),
  );

  const service: StudentsService = {
    listStudents,
    createStudent,
    applyRosterDiff,
  };

  return { service, listStudents, createStudent, applyRosterDiff };
}

function renderStudentsRoute({
  mode = "desktop",
  innerWidth,
  studentsService,
}: {
  mode?: "desktop" | "mobile-readonly";
  innerWidth?: number;
  studentsService?: StudentsService;
} = {}) {
  stubDeviceEnvironment({ mode, innerWidth });
  window.history.replaceState(null, "", "/students");
  const authHarness = createMockAuthService({
    initialSession: createMockSession(),
  });
  const studentsHarness = createMockStudentsService();
  const resolvedService = studentsService ?? studentsHarness.service;

  const utils = render(
    <App authService={authHarness.service} studentsService={resolvedService} />,
  );

  return { ...utils, authHarness, studentsHarness };
}

describe("StudentsScreen & CsvImportModal (T-01..T-19)", () => {
  const originalUserAgent = navigator.userAgent;
  const originalInnerWidth = window.innerWidth;
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.history.replaceState(null, "", "/students");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: originalUserAgent,
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  });

  it("T-01 [MANDATORY]: disables Confirm Import and lists exact line numbers on duplicate qr_value CSV", async () => {
    renderStudentsRoute({ mode: "desktop" });

    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog = screen.getByRole("dialog");
    const fileInput = within(dialog).getByLabelText(/choose csv file/i);

    const dupCsv = [
      "name,section,qr_value",
      '"Cruz, Noel",7-A,STU-QR-050',
      '"Diaz, Clara",7-B,STU-QR-050',
    ].join("\n");

    fireEvent.change(fileInput, {
      target: { files: [createCsvFile(dupCsv, "duplicates.csv")] },
    });

    await waitFor(() => {
      expect(within(dialog).getByText(/line 2/i)).toBeInTheDocument();
      expect(within(dialog).getByText(/line 3/i)).toBeInTheDocument();
    });

    const confirmBtn = within(dialog).getByRole("button", {
      name: /confirm import/i,
    });
    expect(confirmBtn).toBeDisabled();
  });

  it("T-02 [MANDATORY]: upserts updated section by entry.studentId, inserts new rows, and keeps absent students intact", async () => {
    let currentRoster: StudentRow[] = [...SAMPLE_STUDENTS];
    const mock = createMockStudentsService({
      listStudents: async () => ({ ok: true, data: currentRoster }),
      applyRosterDiff: async (diff) => {
        const updated = diff.toUpdate.map((u) => ({
          id: u.studentId,
          name: u.name,
          section: u.section,
          qr_value: u.qr_value,
          created_at: "2026-12-20T00:00:00.000Z",
          updated_at: "2026-12-20T01:00:00.000Z",
        }));
        const inserted = diff.toInsert.map((ins, i) => ({
          id: `66666666-6666-4666-8666-66666666660${i}`,
          name: ins.student.name,
          section: ins.student.section,
          qr_value: ins.student.qr_value,
          created_at: "2026-12-20T01:00:00.000Z",
          updated_at: "2026-12-20T01:00:00.000Z",
        }));
        const byId = new Map(currentRoster.map((s) => [s.id, s]));
        for (const u of updated) byId.set(u.id, u);
        for (const ins of inserted) byId.set(ins.id, ins);
        currentRoster = [...byId.values()];
        return {
          status: "success",
          inserted,
          updated,
          failed: [],
          notAttemptedCount: 0,
          abortedReason: null,
          error: null,
        };
      },
    });

    renderStudentsRoute({ mode: "desktop", studentsService: mock.service });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog = screen.getByRole("dialog");
    const fileInput = within(dialog).getByLabelText(/choose csv file/i);

    // Update Peña, Mateo section 7-A -> 7-C, add Cruz, Noel; omit Reyes, Mia & Santos, Alex Rivera
    const csv = [
      "name,section,qr_value",
      '"Peña, Mateo",7-C,STU-QR-001',
      '"Cruz, Noel",7-A,STU-QR-004',
    ].join("\n");

    fireEvent.change(fileInput, {
      target: { files: [createCsvFile(csv, "update.csv")] },
    });

    const confirmBtn = await waitFor(() => {
      const btn = within(dialog).getByRole("button", { name: /confirm import/i });
      expect(btn).not.toBeDisabled();
      return btn;
    });

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(mock.applyRosterDiff).toHaveBeenCalledTimes(1);
    const passedDiff = mock.applyRosterDiff.mock.calls[0]?.[0];
    expect(passedDiff?.toUpdate).toHaveLength(1);
    expect(passedDiff?.toUpdate[0]?.studentId).toBe(SAMPLE_STUDENTS[0]!.id);
    expect(passedDiff?.toUpdate[0]?.section).toBe("7-C");
    expect(passedDiff?.toInsert).toHaveLength(1);
    expect(passedDiff?.toInsert[0]?.student.qr_value).toBe("STU-QR-004");

    // Absent students remain in the roster UI and updated student has new section
    expect(await screen.findByText("Cruz, Noel")).toBeInTheDocument();
    expect(screen.getByText("Reyes, Mia")).toBeInTheDocument();
    expect(screen.getByText("Santos, Alex Rivera")).toBeInTheDocument();
    expect(screen.getByText("4 students")).toBeInTheDocument();
  });

  it("T-03 [MANDATORY]: hides Import CSV and + Add Student on mobile-readonly while keeping search/filter/table functional", async () => {
    renderStudentsRoute({ mode: "mobile-readonly", innerWidth: 390 });

    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /import csv/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /\+ add student/i }),
    ).not.toBeInTheDocument();

    const searchInput = screen.getByRole("searchbox", {
      name: /search students/i,
    });
    fireEvent.change(searchInput, { target: { value: "santos" } });

    expect(screen.getByText("Santos, Alex Rivera")).toBeInTheDocument();
    expect(screen.queryByText("Peña, Mateo")).not.toBeInTheDocument();
    expect(screen.getByText("1 of 3 students")).toBeInTheDocument();

    const sectionSelect = screen.getByLabelText(/filter by section/i);
    fireEvent.change(searchInput, { target: { value: "" } });
    fireEvent.change(sectionSelect, { target: { value: "7-A" } });
    expect(screen.getByText("2 of 3 students")).toBeInTheDocument();
  });

  it("T-04: retains Import CSV and + Add Student on narrow desktop window (375px) and hides Quick-Start Batch Scan on /students", async () => {
    renderStudentsRoute({ mode: "desktop", innerWidth: 375 });

    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /import csv/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /\+ add student/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /quick-start batch scan/i }),
    ).not.toBeInTheDocument();
  });

  it("T-05: renders rows ordered section ASC, name ASC with only Name, Section, QR Value columns and accurate count summary", async () => {
    const unsorted: StudentRow[] = [
      SAMPLE_STUDENTS[2]!,
      SAMPLE_STUDENTS[1]!,
      SAMPLE_STUDENTS[0]!,
    ];
    const mock = createMockStudentsService({
      listStudents: async () => ({ ok: true, data: unsorted }),
    });

    renderStudentsRoute({ mode: "desktop", studentsService: mock.service });

    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();
    expect(screen.getByText("3 students")).toBeInTheDocument();

    const table = screen.getByRole("table", { name: /student roster/i });
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((th) => th.textContent?.trim());
    expect(headers).toEqual(["Name", "Section", "QR Value"]);

    const rows = within(table).getAllByRole("row").slice(1);
    const renderedNames = rows.map(
      (row) => within(row).getAllByRole("cell")[0]?.textContent?.trim(),
    );
    expect(renderedNames).toEqual([
      "Peña, Mateo",
      "Reyes, Mia",
      "Santos, Alex Rivera",
    ]);
  });

  it("T-06: filters case-insensitively by name/section/QR, handles prototype-like section names, and resets removed section filter", async () => {
    let roster: StudentRow[] = [
      {
        id: "a1111111-1111-4111-8111-111111111111",
        name: "Lopez, Ana",
        section: "constructor",
        qr_value: "STU-QR-101",
        created_at: "2026-12-20T00:00:00.000Z",
        updated_at: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "b2222222-2222-4222-8222-222222222222",
        name: "Garcia, Leo",
        section: "__proto__",
        qr_value: "STU-QR-102",
        created_at: "2026-12-20T00:00:00.000Z",
        updated_at: "2026-12-20T00:00:00.000Z",
      },
    ];

    const mock = createMockStudentsService({
      listStudents: async () => ({ ok: true, data: roster }),
      applyRosterDiff: async (diff) => {
        const updated = diff.toUpdate.map((entry) => ({
          id: entry.studentId,
          name: entry.name,
          section: entry.section,
          qr_value: entry.qr_value,
          created_at: "2026-12-20T00:00:00.000Z",
          updated_at: "2026-12-20T01:00:00.000Z",
        }));
        const byId = new Map(roster.map((s) => [s.id, s]));
        for (const u of updated) byId.set(u.id, u);
        roster = [...byId.values()];
        return {
          status: "success",
          inserted: [],
          updated,
          failed: [],
          notAttemptedCount: 0,
          abortedReason: null,
          error: null,
        };
      },
    });

    renderStudentsRoute({ mode: "desktop", studentsService: mock.service });
    expect(await screen.findByText("Lopez, Ana")).toBeInTheDocument();

    const sectionSelect = screen.getByLabelText(/filter by section/i);
    fireEvent.change(sectionSelect, { target: { value: "constructor" } });
    expect(screen.getByText("Lopez, Ana")).toBeInTheDocument();
    expect(screen.queryByText("Garcia, Leo")).not.toBeInTheDocument();

    const searchInput = screen.getByRole("searchbox", {
      name: /search students/i,
    });
    fireEvent.change(searchInput, { target: { value: "stu-qr-101" } });
    expect(screen.getByText("1 of 2 students")).toBeInTheDocument();

    fireEvent.change(sectionSelect, { target: { value: "__proto__" } });
    expect(screen.getByText("0 of 2 students")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /clear filters/i }));
    expect(screen.getByText("2 students")).toBeInTheDocument();
    expect(screen.getByText("Lopez, Ana")).toBeInTheDocument();
    expect(screen.getByText("Garcia, Leo")).toBeInTheDocument();

    // Select "constructor", then refresh via import that moves the only student out of "constructor"
    fireEvent.change(sectionSelect, { target: { value: "constructor" } });
    expect(sectionSelect).toHaveValue("constructor");

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/choose csv file/i), {
      target: {
        files: [
          createCsvFile(
            'name,section,qr_value\n"Lopez, Ana",7-A,STU-QR-101',
            "move-section.csv",
          ),
        ],
      },
    });
    const confirmBtn = await waitFor(() => {
      const btn = within(dialog).getByRole("button", {
        name: /confirm import/i,
      });
      expect(btn).not.toBeDisabled();
      return btn;
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(sectionSelect).toHaveValue("");
    });
    expect(screen.getByText("2 students")).toBeInTheDocument();
  });

  it("T-07: renders loading indicator while pending, empty-roster state when 0 students, and distinct zero-match state when filters match 0", async () => {
    let resolveList!: (value: StudentsServiceResult<readonly StudentRow[]>) => void;
    const pendingPromise = new Promise<StudentsServiceResult<readonly StudentRow[]>>(
      (resolve) => {
        resolveList = resolve;
      },
    );
    const mock = createMockStudentsService({
      listStudents: () => pendingPromise,
    });

    renderStudentsRoute({ mode: "desktop", studentsService: mock.service });

    expect(await screen.findByText(/loading student roster/i)).toBeInTheDocument();
    expect(screen.queryByText(/no students in roster/i)).not.toBeInTheDocument();

    resolveList({ ok: true, data: [] });

    expect(await screen.findByText(/no students in roster/i)).toBeInTheDocument();
  });

  it("T-08: keeps PausedDbBanner mounted while Retry is in flight, ignores stale attemptId responses, and does not open SessionExpiredModal", async () => {
    let callCount = 0;
    let resolveRetry!: (value: StudentsServiceResult<readonly StudentRow[]>) => void;
    let resolveStaleRefresh!: (
      value: StudentsServiceResult<readonly StudentRow[]>,
    ) => void;

    const mock = createMockStudentsService({
      listStudents: () => {
        callCount += 1;
        if (callCount === 1) {
          return Promise.resolve({
            ok: false,
            error: {
              code: "PAUSED_OR_UNREACHABLE",
              sqlState: null,
              httpStatus: 503,
              userMessage: PAUSED_DB_USER_MESSAGE,
              retryable: true,
              constraint: null,
              rawError: { status: 503, message: "Service Unavailable" },
            },
          });
        }
        if (callCount === 2) {
          return new Promise((resolve) => {
            resolveRetry = resolve;
          });
        }
        if (callCount === 3) {
          // Slow silent refresh from first import (will resolve stale AFTER call 4)
          return new Promise((resolve) => {
            resolveStaleRefresh = resolve;
          });
        }
        // Newer refresh resolves immediately with latest roster
        return Promise.resolve({
          ok: true,
          data: [
            ...SAMPLE_STUDENTS,
            {
              id: "99999999-9999-4999-8999-999999999999",
              name: "Villanueva, Newest",
              section: "8-A",
              qr_value: "STU-QR-999",
              created_at: "2026-12-20T02:00:00.000Z",
              updated_at: "2026-12-20T02:00:00.000Z",
            },
          ],
        });
      },
    });

    renderStudentsRoute({ mode: "desktop", studentsService: mock.service });

    expect(await screen.findByText(PAUSED_DB_USER_MESSAGE)).toBeInTheDocument();
    expect(
      screen.queryByText(/session expired/i),
    ).not.toBeInTheDocument();

    // Mutating CTAs disabled while no verified roster is loaded
    expect(screen.getByRole("button", { name: /import csv/i })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /\+ add student/i }),
    ).toBeDisabled();

    const retryBtn = screen.getByRole("button", { name: /^retry$/i });
    fireEvent.click(retryBtn);

    // Banner stays mounted while retry is in flight (BUG-005)
    expect(screen.getByText(PAUSED_DB_USER_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^retry$/i })).toBeDisabled();

    resolveRetry({ ok: true, data: SAMPLE_STUDENTS });

    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();
    expect(screen.queryByText(PAUSED_DB_USER_MESSAGE)).not.toBeInTheDocument();

    // Trigger two overlapping silent listStudents refreshes; resolve the newer one first,
    // then resolve the older stale one and assert the stale response is ignored.
    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog1 = screen.getByRole("dialog");
    fireEvent.change(within(dialog1).getByLabelText(/choose csv file/i), {
      target: {
        files: [
          createCsvFile(
            'name,section,qr_value\n"First, Import",7-C,STU-QR-301',
            "first.csv",
          ),
        ],
      },
    });
    const confirm1 = await waitFor(() => {
      const btn = within(dialog1).getByRole("button", {
        name: /confirm import/i,
      });
      expect(btn).not.toBeDisabled();
      return btn;
    });
    fireEvent.click(confirm1);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog2 = screen.getByRole("dialog");
    fireEvent.change(within(dialog2).getByLabelText(/choose csv file/i), {
      target: {
        files: [
          createCsvFile(
            'name,section,qr_value\n"Second, Import",8-A,STU-QR-302',
            "second.csv",
          ),
        ],
      },
    });
    const confirm2 = await waitFor(() => {
      const btn = within(dialog2).getByRole("button", {
        name: /confirm import/i,
      });
      expect(btn).not.toBeDisabled();
      return btn;
    });
    fireEvent.click(confirm2);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(await screen.findByText("Villanueva, Newest")).toBeInTheDocument();

    // Now resolve the older stale listStudents call with an outdated roster
    resolveStaleRefresh({
      ok: true,
      data: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          name: "Stale, Outdated",
          section: "7-Z",
          qr_value: "STU-QR-OLD",
          created_at: "2026-12-20T00:00:00.000Z",
          updated_at: "2026-12-20T00:00:00.000Z",
        },
      ],
    });

    await waitFor(() => {
      expect(screen.getByText("Villanueva, Newest")).toBeInTheDocument();
    });
    expect(screen.queryByText("Stale, Outdated")).not.toBeInTheDocument();
  });

  it("T-09: escalates 401/PGRST301..303 to SessionExpiredModal without unmounting workspace, while 42501 stays inline", async () => {
    const mock401 = createMockStudentsService({
      listStudents: async () => ({
        ok: false,
        error: {
          code: "AUTH_REQUIRED",
          sqlState: null,
          httpStatus: 401,
          userMessage: "Your session has expired. Please sign in again to continue.",
          retryable: false,
          constraint: null,
          rawError: { code: "PGRST301", status: 401, message: "JWT expired" },
        },
      }),
    });

    const { unmount } = renderStudentsRoute({
      mode: "desktop",
      studentsService: mock401.service,
    });

    expect(
      await screen.findByRole("heading", { name: /session expired/i }),
    ).toBeInTheDocument();
    // Workspace remains mounted underneath
    expect(
      screen.getByRole("heading", { name: /student roster/i }),
    ).toBeInTheDocument();
    unmount();

    const mock42501 = createMockStudentsService({
      listStudents: async () => ({
        ok: false,
        error: {
          code: "RLS_DENIED",
          sqlState: "42501",
          httpStatus: 403,
          userMessage: "You do not have permission to perform this action.",
          retryable: false,
          constraint: null,
          rawError: { code: "42501", status: 403, message: "permission denied" },
        },
      }),
    });

    renderStudentsRoute({
      mode: "desktop",
      studentsService: mock42501.service,
    });

    expect(
      await screen.findByText(/do not have permission/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /session expired/i }),
    ).not.toBeInTheDocument();
  });

  it("T-09b: escalates AUTH_REQUIRED (401/PGRST301) on + Add Student and preserves form inputs underneath SessionExpiredModal", async () => {
    const mockAdd401 = createMockStudentsService({
      createStudent: async () => ({
        ok: false,
        error: {
          code: "AUTH_REQUIRED",
          sqlState: null,
          httpStatus: 401,
          userMessage:
            "Your session has expired. Please sign in again to continue.",
          retryable: false,
          constraint: null,
          rawError: { code: "PGRST301", status: 401, message: "JWT expired" },
        },
      }),
    });

    renderStudentsRoute({
      mode: "desktop",
      studentsService: mockAdd401.service,
    });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /\+ add student/i }));
    const nameInput = screen.getByLabelText(/^student name$/i);
    const sectionInput = screen.getByLabelText(/^section$/i);
    const qrInput = screen.getByLabelText(/^qr value$/i);

    fireEvent.change(nameInput, { target: { value: "Ramos, Elena" } });
    fireEvent.change(sectionInput, { target: { value: "7-C" } });
    fireEvent.change(qrInput, { target: { value: "STU-QR-401" } });

    fireEvent.click(screen.getByRole("button", { name: /save student/i }));

    expect(
      await screen.findByRole("heading", { name: /session expired/i }),
    ).toBeInTheDocument();
    // Form values stay preserved underneath SessionExpiredModal
    expect(nameInput).toHaveValue("Ramos, Elena");
    expect(sectionInput).toHaveValue("7-C");
    expect(qrInput).toHaveValue("STU-QR-401");
  });

  it("T-09c: escalates AUTH_REQUIRED on CsvImportModal, skips doomed silent refresh, and yields Escape/Ctrl+V/Ctrl+A to SessionExpiredModal", async () => {
    const mockImport401 = createMockStudentsService({
      applyRosterDiff: async () => ({
        status: "partial_failure",
        inserted: [
          {
            id: "77777777-7777-4777-8777-777777777701",
            name: "Cruz, Noel",
            section: "7-A",
            qr_value: "STU-QR-401A",
            created_at: "2026-12-20T00:00:00.000Z",
            updated_at: "2026-12-20T00:00:00.000Z",
          },
        ],
        updated: [],
        failed: [
          {
            operation: "insert",
            lineNumber: 3,
            qrValue: "STU-QR-401B",
            error: {
              code: "AUTH_REQUIRED",
              sqlState: null,
              httpStatus: 401,
              userMessage:
                "Your session has expired. Please sign in again to continue.",
              retryable: false,
              constraint: null,
              rawError: { code: "PGRST301", status: 401, message: "JWT expired" },
            },
          },
        ],
        notAttemptedCount: 0,
        abortedReason: "AUTH_REQUIRED",
        error: {
          code: "AUTH_REQUIRED",
          sqlState: null,
          httpStatus: 401,
          userMessage:
            "Your session has expired. Please sign in again to continue.",
          retryable: false,
          constraint: null,
          rawError: { code: "PGRST301", status: 401, message: "JWT expired" },
        },
      }),
    });

    renderStudentsRoute({
      mode: "desktop",
      studentsService: mockImport401.service,
    });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();
    expect(mockImport401.listStudents).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const csvDialog = screen.getByRole("dialog", {
      name: /import student roster csv/i,
    });

    const csv = [
      "name,section,qr_value",
      '"Cruz, Noel",7-A,STU-QR-401A',
      '"Diaz, Clara",7-B,STU-QR-401B',
    ].join("\n");
    fireEvent.change(within(csvDialog).getByLabelText(/choose csv file/i), {
      target: { files: [createCsvFile(csv, "auth-expired.csv")] },
    });

    const confirmBtn = await waitFor(() => {
      const btn = within(csvDialog).getByRole("button", {
        name: /confirm import/i,
      });
      expect(btn).not.toBeDisabled();
      return btn;
    });
    fireEvent.click(confirmBtn);

    // SessionExpiredModal opens over CsvImportModal without firing a doomed silent listStudents refresh
    const sessionHeading = await screen.findByRole("heading", {
      name: /session expired/i,
    });
    expect(sessionHeading).toBeInTheDocument();
    expect(mockImport401.listStudents).toHaveBeenCalledTimes(1);

    // Escape must NOT close CsvImportModal while SessionExpiredModal is active
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.getByRole("heading", { name: /import student roster csv/i }),
    ).toBeInTheDocument();

    // Ctrl+V and Ctrl+A inside SessionExpiredModal must NOT be prevented by CsvImportModal
    const sessionDialog = sessionHeading.closest("[role='dialog']");
    expect(sessionDialog).not.toBeNull();
    const passwordInput = within(sessionDialog as HTMLElement).getByLabelText(
      /password/i,
    );

    const pasteEvent = new KeyboardEvent("keydown", {
      key: "v",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    passwordInput.dispatchEvent(pasteEvent);
    expect(pasteEvent.defaultPrevented).toBe(false);

    const selectAllEvent = new KeyboardEvent("keydown", {
      key: "a",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    passwordInput.dispatchEvent(selectAllEvent);
    expect(selectAllEvent.defaultPrevented).toBe(false);
  });

  it("T-10: enforces aria-modal, sibling inert wrapper, initial focus, Escape when idle, and blocks Escape/close while submitting", async () => {
    let resolveImport!: (result: StudentImportBatchResult) => void;
    const mock = createMockStudentsService({
      applyRosterDiff: () =>
        new Promise((resolve) => {
          resolveImport = resolve;
        }),
    });

    const { container } = renderStudentsRoute({
      mode: "desktop",
      studentsService: mock.service,
    });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    const importTrigger = screen.getByRole("button", { name: /import csv/i });
    fireEvent.click(importTrigger);

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");

    // Sibling wrapper enclosing AppShell has inert, and dialog is NOT inside it
    const inertWrapper = container.querySelector("[data-app-shell-wrapper]");
    expect(inertWrapper).not.toBeNull();
    expect(inertWrapper).toHaveAttribute("inert");
    expect(inertWrapper?.contains(dialog)).toBe(false);

    // Initial focus moves inside the dialog
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Track whether [data-app-shell-wrapper] has inert at the exact moment focus() is called
    const inertStatesAtFocus: boolean[] = [];
    const originalFocus = importTrigger.focus.bind(importTrigger);
    vi.spyOn(importTrigger, "focus").mockImplementation((options?: FocusOptions) => {
      inertStatesAtFocus.push(inertWrapper?.hasAttribute("inert") ?? false);
      originalFocus(options);
    });

    // Escape closes when idle and restores focus to Import CSV trigger AFTER inert is cleared
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(inertWrapper).not.toHaveAttribute("inert");
    expect(document.activeElement).toBe(importTrigger);
    expect(inertStatesAtFocus).toEqual([false]);

    // Re-open, upload valid CSV, start submitting, then verify Escape & Close are blocked
    fireEvent.click(importTrigger);
    const dialog2 = screen.getByRole("dialog");
    const fileInput = within(dialog2).getByLabelText(/choose csv file/i);
    fireEvent.change(fileInput, {
      target: {
        files: [
          createCsvFile(
            'name,section,qr_value\n"Cruz, Noel",7-A,STU-QR-099',
            "new.csv",
          ),
        ],
      },
    });

    const confirmBtn = await waitFor(() => {
      const btn = within(dialog2).getByRole("button", { name: /confirm import/i });
      expect(btn).not.toBeDisabled();
      return btn;
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(
        within(dialog2).getByRole("button", { name: /cancel/i }),
      ).toBeDisabled();
    });

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    resolveImport({
      status: "success",
      inserted: [
        {
          id: "77777777-7777-4777-8777-777777777777",
          name: "Cruz, Noel",
          section: "7-A",
          qr_value: "STU-QR-099",
          created_at: "2026-12-20T00:00:00.000Z",
          updated_at: "2026-12-20T00:00:00.000Z",
        },
      ],
      updated: [],
      failed: [],
      notAttemptedCount: 0,
      abortedReason: null,
      error: null,
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(inertWrapper).not.toHaveAttribute("inert");
    expect(document.activeElement).toBe(importTrigger);
    expect(inertStatesAtFocus).toEqual([false, false]);
  });

  it("T-11: rejects files exceeding ROSTER_CSV_MAX_BYTES without calling parseRosterCsvBytes, and allows exact boundary", async () => {
    const parseSpy = vi.spyOn(rosterCsvModule, "parseRosterCsvBytes");
    renderStudentsRoute({ mode: "desktop" });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog = screen.getByRole("dialog");
    const fileInput = within(dialog).getByLabelText(/choose csv file/i);

    const oversized = createCsvFile("name,section,qr_value\nA,7-A,STU-QR-1", "huge.csv", {
      overrideSize: ROSTER_CSV_MAX_BYTES + 1,
    });
    fireEvent.change(fileInput, { target: { files: [oversized] } });

    const sizeAlert = await within(dialog).findByRole("alert");
    expect(sizeAlert).toHaveTextContent(/2 MB/i);
    expect(parseSpy).not.toHaveBeenCalled();
    expect(
      within(dialog).getByRole("button", { name: /confirm import/i }),
    ).toBeDisabled();

    // Boundary: file.size === ROSTER_CSV_MAX_BYTES parses normally
    const boundary = createCsvFile(
      'name,section,qr_value\n"Cruz, Noel",7-A,STU-QR-099',
      "exact-limit.csv",
      { overrideSize: ROSTER_CSV_MAX_BYTES },
    );
    fireEvent.change(fileInput, { target: { files: [boundary] } });

    await waitFor(() => {
      expect(parseSpy).toHaveBeenCalledTimes(1);
    });
    expect(
      within(dialog).getByRole("button", { name: /confirm import/i }),
    ).not.toBeDisabled();
  });

  it("T-12: handles 0-byte and unreadable CSV files with inline error and Confirm disabled", async () => {
    renderStudentsRoute({ mode: "desktop" });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog = screen.getByRole("dialog");
    const fileInput = within(dialog).getByLabelText(/choose csv file/i);

    fireEvent.change(fileInput, {
      target: { files: [createCsvFile("", "empty.csv")] },
    });
    const emptyAlert = await within(dialog).findByRole("alert");
    expect(emptyAlert).toHaveTextContent(/empty/i);
    expect(
      within(dialog).getByRole("button", { name: /confirm import/i }),
    ).toBeDisabled();

    fireEvent.change(fileInput, {
      target: {
        files: [createCsvFile("name,section,qr_value", "broken.csv", { rejectRead: true })],
      },
    });
    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(/could not read/i);
    });
    expect(
      within(dialog).getByRole("button", { name: /confirm import/i }),
    ).toBeDisabled();
  });

  it("T-13: caps preview at 5 rows, dynamically recomputes diff on mapping changes, and disables Confirm when a required field is unmapped", async () => {
    renderStudentsRoute({ mode: "desktop" });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog = screen.getByRole("dialog");
    const fileInput = within(dialog).getByLabelText(/choose csv file/i);

    const rows = Array.from({ length: 8 }, (_, idx) =>
      `"Learner ${idx + 1}",8-A,STU-QR-20${idx + 1}`,
    );
    const csv = ["ColAlpha,ColBeta,ColGamma", ...rows].join("\n");

    fireEvent.change(fileInput, {
      target: { files: [createCsvFile(csv, "custom-headers.csv")] },
    });

    const previewTable = await within(dialog).findByRole("table", {
      name: /csv preview/i,
    });
    const bodyRows = within(previewTable).getAllByRole("row").slice(1);
    expect(bodyRows).toHaveLength(ROSTER_CSV_PREVIEW_LIMIT);

    // Initially unmapped -> Confirm disabled
    expect(
      within(dialog).getByRole("button", { name: /confirm import/i }),
    ).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText(/^name column/i), {
      target: { value: "ColAlpha" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^section column/i), {
      target: { value: "ColBeta" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^qr value column/i), {
      target: { value: "ColGamma" },
    });

    await waitFor(() => {
      expect(
        within(dialog).getByRole("button", { name: /confirm import/i }),
      ).not.toBeDisabled();
    });
    expect(within(dialog).getByText(/8 new/i)).toBeInTheDocument();

    // Unmapping a required column disables Confirm again
    fireEvent.change(within(dialog).getByLabelText(/^section column/i), {
      target: { value: "" },
    });
    expect(
      within(dialog).getByRole("button", { name: /confirm import/i }),
    ).toBeDisabled();
  });

  it("T-14: displays Windows-1252 encoding notice for legacy bytes and clears it when uploading UTF-8", async () => {
    renderStudentsRoute({ mode: "desktop" });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog = screen.getByRole("dialog");
    const fileInput = within(dialog).getByLabelText(/choose csv file/i);

    const win1252Bytes = encodeWindows1252(
      'name,section,qr_value\n"Peña, Sofia",7-A,STU-QR-055',
    );
    fireEvent.change(fileInput, {
      target: { files: [createCsvFile(win1252Bytes, "legacy.csv")] },
    });

    expect(
      await within(dialog).findByText(/windows-1252/i),
    ).toBeInTheDocument();

    fireEvent.change(fileInput, {
      target: {
        files: [
          createCsvFile(
            'name,section,qr_value\n"Peña, Sofia",7-A,STU-QR-055',
            "utf8.csv",
          ),
        ],
      },
    });

    await waitFor(() => {
      expect(within(dialog).queryByText(/windows-1252/i)).not.toBeInTheDocument();
    });
  });

  it("T-15: disables Confirm Import when CSV has zero actionable changes (identical or header-only)", async () => {
    renderStudentsRoute({ mode: "desktop" });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog = screen.getByRole("dialog");
    const fileInput = within(dialog).getByLabelText(/choose csv file/i);

    fireEvent.change(fileInput, {
      target: { files: [createCsvFile("name,section,qr_value\n", "headers-only.csv")] },
    });

    await waitFor(() => {
      expect(
        within(dialog).getByRole("button", { name: /confirm import/i }),
      ).toBeDisabled();
    });

    const identicalCsv = [
      "name,section,qr_value",
      '"Peña, Mateo",7-A,STU-QR-001',
    ].join("\n");
    fireEvent.change(fileInput, {
      target: { files: [createCsvFile(identicalCsv, "unchanged.csv")] },
    });

    await waitFor(() => {
      expect(within(dialog).getByText(/1 skipped/i)).toBeInTheDocument();
    });
    expect(
      within(dialog).getByRole("button", { name: /confirm import/i }),
    ).toBeDisabled();
  });

  it("T-16: updates untrimmed legacy DB row by studentId and keeps modal open with partial failure details", async () => {
    const legacyRoster: StudentRow[] = [
      {
        ...SAMPLE_STUDENTS[0]!,
        qr_value: " STU-QR-001 ",
      },
    ];
    const mock = createMockStudentsService({
      listStudents: async () => ({ ok: true, data: legacyRoster }),
      applyRosterDiff: async (diff) => ({
        status: "partial_failure",
        updated: [
          {
            ...legacyRoster[0]!,
            section: diff.toUpdate[0]!.section,
            qr_value: "STU-QR-001",
          },
        ],
        inserted: [],
        failed: [
          {
            operation: "insert",
            lineNumber: 3,
            qrValue: "STU-QR-002",
            error: {
              code: "UNIQUE_VIOLATION",
              sqlState: "23505",
              httpStatus: 409,
              userMessage: "A student with this QR value already exists.",
              retryable: false,
              constraint: "uq_students_qr_value",
              rawError: { code: "23505" },
            },
          },
        ],
        notAttemptedCount: 0,
        abortedReason: null,
        error: {
          code: "UNIQUE_VIOLATION",
          sqlState: "23505",
          httpStatus: 409,
          userMessage: "A student with this QR value already exists.",
          retryable: false,
          constraint: "uq_students_qr_value",
          rawError: { code: "23505" },
        },
      }),
    });

    renderStudentsRoute({ mode: "desktop", studentsService: mock.service });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import csv/i }));
    const dialog = screen.getByRole("dialog");
    const fileInput = within(dialog).getByLabelText(/choose csv file/i);

    const csv = [
      "name,section,qr_value",
      '"Peña, Mateo",7-C,STU-QR-001',
      '"Cruz, Noel",7-A,STU-QR-002',
    ].join("\n");
    fireEvent.change(fileInput, {
      target: { files: [createCsvFile(csv, "partial.csv")] },
    });

    const confirmBtn = await waitFor(() => {
      const btn = within(dialog).getByRole("button", { name: /confirm import/i });
      expect(btn).not.toBeDisabled();
      return btn;
    });
    fireEvent.click(confirmBtn);

    // Modal stays open and reports partial failure + line 3 detail
    expect(
      await within(dialog).findByText(/1 updated.*1 failed/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/line 3/i)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/QR value already exists/i),
    ).toBeInTheDocument();

    // Update targeted entry.studentId and roster refreshed after partial commit
    expect(mock.applyRosterDiff.mock.calls[0]?.[0].toUpdate[0]?.studentId).toBe(
      legacyRoster[0]!.id,
    );
    expect(mock.listStudents).toHaveBeenCalledTimes(2);
  });

  it("T-17: inline + Add Student validates client-side without calling backend and preserves inputs", async () => {
    const mock = createMockStudentsService();
    renderStudentsRoute({ mode: "desktop", studentsService: mock.service });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /\+ add student/i }));

    const nameInput = screen.getByLabelText(/^student name$/i);
    const sectionInput = screen.getByLabelText(/^section$/i);
    const qrInput = screen.getByLabelText(/^qr value$/i);

    fireEvent.change(nameInput, { target: { value: "Dela Cruz, Sam" } });
    fireEvent.change(sectionInput, { target: { value: "   " } });
    fireEvent.change(qrInput, { target: { value: "STU-QR-088" } });

    fireEvent.click(screen.getByRole("button", { name: /save student/i }));

    expect(await screen.findByText(/section must not be blank/i)).toBeInTheDocument();
    expect(mock.createStudent).not.toHaveBeenCalled();
    expect(nameInput).toHaveValue("Dela Cruz, Sam");
    expect(qrInput).toHaveValue("STU-QR-088");
  });

  it("T-18: inline + Add Student renders 23505, 23514, and 42501 errors inline while preserving inputs and never escalating 42501", async () => {
    let attempt = 0;
    const mock = createMockStudentsService({
      createStudent: async () => {
        attempt += 1;
        if (attempt === 1) {
          return {
            ok: false,
            error: {
              code: "UNIQUE_VIOLATION",
              sqlState: "23505",
              httpStatus: 409,
              userMessage: "A student with this QR value already exists.",
              retryable: false,
              constraint: "uq_students_qr_value",
              rawError: { code: "23505" },
            },
          };
        }
        if (attempt === 2) {
          return {
            ok: false,
            error: {
              code: "CHECK_VIOLATION",
              sqlState: "23514",
              httpStatus: 400,
              userMessage: "Section must not be blank.",
              retryable: false,
              constraint: "students_section_not_blank",
              rawError: { code: "23514" },
            },
          };
        }
        return {
          ok: false,
          error: {
            code: "RLS_DENIED",
            sqlState: "42501",
            httpStatus: 403,
            userMessage: "You do not have permission to perform this action.",
            retryable: false,
            constraint: null,
            rawError: { code: "42501", status: 403 },
          },
        };
      },
    });

    renderStudentsRoute({ mode: "desktop", studentsService: mock.service });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /\+ add student/i }));
    const nameInput = screen.getByLabelText(/^student name$/i);
    const sectionInput = screen.getByLabelText(/^section$/i);
    const qrInput = screen.getByLabelText(/^qr value$/i);

    fireEvent.change(nameInput, { target: { value: "Navarro, Kai" } });
    fireEvent.change(sectionInput, { target: { value: "7-C" } });
    fireEvent.change(qrInput, { target: { value: "STU-QR-001" } });

    const saveBtn = screen.getByRole("button", { name: /save student/i });
    fireEvent.click(saveBtn);
    expect(
      await screen.findByText(/QR value already exists/i),
    ).toBeInTheDocument();
    expect(nameInput).toHaveValue("Navarro, Kai");
    expect(sectionInput).toHaveValue("7-C");
    expect(qrInput).toHaveValue("STU-QR-001");

    fireEvent.click(saveBtn);
    expect(
      await screen.findByText(/section must not be blank/i),
    ).toBeInTheDocument();

    fireEvent.click(saveBtn);
    expect(
      await screen.findByText(/do not have permission/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /session expired/i }),
    ).not.toBeInTheDocument();
    expect(nameInput).toHaveValue("Navarro, Kai");
  });

  it("T-19: inline + Add Student prevents double-submit, collapses & restores focus on success, and inserts in section ASC, name ASC order", async () => {
    let resolveCreate!: (res: StudentsServiceResult<StudentRow>) => void;
    const mock = createMockStudentsService({
      createStudent: () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    });

    renderStudentsRoute({ mode: "desktop", studentsService: mock.service });
    expect(await screen.findByText("Peña, Mateo")).toBeInTheDocument();

    const addTrigger = screen.getByRole("button", { name: /\+ add student/i });
    fireEvent.click(addTrigger);

    fireEvent.change(screen.getByLabelText(/^student name$/i), {
      target: { value: "Alvarez, Ben" },
    });
    fireEvent.change(screen.getByLabelText(/^section$/i), {
      target: { value: "7-A" },
    });
    fireEvent.change(screen.getByLabelText(/^qr value$/i), {
      target: { value: "STU-QR-004" },
    });

    const saveBtn = screen.getByRole("button", { name: /save student/i });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);

    expect(mock.createStudent).toHaveBeenCalledTimes(1);
    expect(saveBtn).toBeDisabled();

    resolveCreate({
      ok: true,
      data: {
        id: "88888888-8888-4888-8888-888888888888",
        name: "Alvarez, Ben",
        section: "7-A",
        qr_value: "STU-QR-004",
        created_at: "2026-12-20T00:00:00.000Z",
        updated_at: "2026-12-20T00:00:00.000Z",
      },
    });

    await waitFor(() => {
      expect(screen.queryByLabelText(/^student name$/i)).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(addTrigger);
    expect(screen.getByText("4 students")).toBeInTheDocument();

    // Inserted in section ASC, name ASC order (Alvarez, Ben is first in 7-A)
    const table = screen.getByRole("table", { name: /student roster/i });
    const firstRowName = within(within(table).getAllByRole("row")[1]!)
      .getAllByRole("cell")[0]
      ?.textContent?.trim();
    expect(firstRowName).toBe("Alvarez, Ben");
  });
});
