import { describe, expect, it } from "vitest";
import { isForeignKeyDeleteRestricted, toDomainDbError } from "@/services/postgresErrors";

describe("postgresErrors — SQLSTATE mapping", () => {
  it("maps 23505 to UNIQUE_VIOLATION (409)", () => {
    const err = toDomainDbError({
      code: "23505",
      message: 'duplicate key value violates unique constraint "uq_students_qr_value"',
      details: "Key (qr_value)=(QR-001) already exists.",
    });

    expect(err.code).toBe("UNIQUE_VIOLATION");
    expect(err.sqlState).toBe("23505");
    expect(err.httpStatus).toBe(409);
    expect(err.retryable).toBe(false);
    expect(err.constraint).toBe("uq_students_qr_value");
    expect(err.userMessage).not.toContain("violates unique constraint");
    expect(err.userMessage).not.toContain("QR-001");
  });

  it("maps 23503 to FOREIGN_KEY_VIOLATION (409) and satisfies isForeignKeyDeleteRestricted", () => {
    const raw = {
      code: "23503",
      message:
        'update or delete on table "students" violates foreign key constraint "fk_submissions_student" on table "submissions"',
    };

    const err = toDomainDbError(raw);
    expect(err.code).toBe("FOREIGN_KEY_VIOLATION");
    expect(err.sqlState).toBe("23503");
    expect(err.httpStatus).toBe(409);
    expect(err.retryable).toBe(false);
    expect(err.constraint).toBe("fk_submissions_student");
    expect(isForeignKeyDeleteRestricted(raw)).toBe(true);
    expect(err.userMessage).not.toContain("violates foreign key");
  });

  it("maps 23514 to CHECK_VIOLATION (400)", () => {
    const err = toDomainDbError({
      code: "23514",
      message: 'new row for relation "exams" violates check constraint "exams_item_count_range"',
    });

    expect(err.code).toBe("CHECK_VIOLATION");
    expect(err.sqlState).toBe("23514");
    expect(err.httpStatus).toBe(400);
    expect(err.retryable).toBe(false);
    expect(err.constraint).toBe("exams_item_count_range");
    expect(err.userMessage).not.toContain("violates check constraint");
  });

  it("maps 42501 to RLS_DENIED (403)", () => {
    const err = toDomainDbError({
      code: "42501",
      message: "permission denied for table students",
    });

    expect(err.code).toBe("RLS_DENIED");
    expect(err.sqlState).toBe("42501");
    expect(err.httpStatus).toBe(403);
    expect(err.retryable).toBe(false);
    expect(err.userMessage).not.toContain("permission denied for table");
  });
});

describe("postgresErrors — PostgREST & Storage auth mapping", () => {
  it("maps PGRST301..303 to AUTH_REQUIRED (401)", () => {
    for (const code of ["PGRST301", "PGRST302", "PGRST303"]) {
      const err = toDomainDbError({ code, message: "JWT expired" });
      expect(err.code).toBe("AUTH_REQUIRED");
      expect(err.httpStatus).toBe(401);
      expect(err.sqlState).toBeNull();
    }
  });

  it("maps Storage 401/403 and Storage RLS 400 errors appropriately", () => {
    const unauth = toDomainDbError({
      name: "StorageApiError",
      statusCode: "401",
      message: "Invalid JWT",
    });
    expect(unauth.code).toBe("AUTH_REQUIRED");
    expect(unauth.httpStatus).toBe(401);

    const forbidden = toDomainDbError({
      name: "StorageApiError",
      status: 403,
      message: "Forbidden",
    });
    expect(forbidden.code).toBe("STORAGE_FORBIDDEN");
    expect(forbidden.httpStatus).toBe(403);

    const rls400 = toDomainDbError({
      name: "StorageApiError",
      statusCode: "400",
      message: "new row violates row-level security policy",
    });
    expect(rls400.code).toBe("STORAGE_FORBIDDEN");
    expect(rls400.httpStatus).toBe(403);

    const masked403 = toDomainDbError({
      name: "StorageApiError",
      status: 400,
      statusCode: "403",
      message: "Unauthorized",
    });
    expect(masked403.code).toBe("STORAGE_FORBIDDEN");
    expect(masked403.httpStatus).toBe(403);

    const masked401 = toDomainDbError({
      name: "StorageApiError",
      status: 400,
      statusCode: "401",
      message: "Unauthorized",
    });
    expect(masked401.code).toBe("AUTH_REQUIRED");
    expect(masked401.httpStatus).toBe(401);
  });

  it("falls back to AUTH_REQUIRED / RLS_DENIED for generic HTTP 401 / 403", () => {
    expect(toDomainDbError({ status: 401, message: "Unauthorized" }).code).toBe("AUTH_REQUIRED");
    expect(toDomainDbError({ status: 403, message: "Forbidden" }).code).toBe("RLS_DENIED");
  });
});

describe("postgresErrors — prototype-key safety & no SQL leakage", () => {
  it("maps prototype keys and unknown errors safely to UNKNOWN_DB_ERROR without leaking SQL", () => {
    for (const protoCode of ["constructor", "__proto__", "toString", "valueOf"]) {
      const err = toDomainDbError({
        code: protoCode,
        message: "SELECT * FROM students WHERE id = 1; INSERT INTO exams VALUES ('x')",
      });

      expect(err.code).toBe("UNKNOWN_DB_ERROR");
      expect(err.sqlState).toBeNull();
      expect(err.constraint).toBeNull();
      expect(err.userMessage).not.toContain("SELECT");
      expect(err.userMessage).not.toContain("INSERT");
      expect(isForeignKeyDeleteRestricted({ code: protoCode })).toBe(false);
    }

    const unknown = toDomainDbError("raw error string with SELECT * FROM users");
    expect(unknown.code).toBe("UNKNOWN_DB_ERROR");
    expect(unknown.userMessage).not.toContain("SELECT");
  });
});
