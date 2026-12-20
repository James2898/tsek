import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ROSTER_CSV_PREVIEW_LIMIT,
  computeRosterDryRunDiff,
  decodeRosterCsvBytes,
  dryRunRosterCsvImport,
  parseRosterCsvBytes,
  parseRosterCsvText,
  suggestRosterColumnMapping,
  type RosterColumnMapping,
  type RosterCsvPreset,
} from "@/domain/rosterCsv";
import type { StudentInsert, StudentRow, StudentUpdate } from "@/services/database.types";

const DEFAULT_MAPPING: RosterColumnMapping = {
  name: "name",
  section: "section",
  qr_value: "qr_value",
};

function makeExistingStudent(
  overrides: Partial<StudentRow> & Pick<StudentRow, "id" | "name" | "section" | "qr_value">,
): StudentRow {
  return {
    created_at: "2026-12-15T00:00:00Z",
    updated_at: "2026-12-15T00:00:00Z",
    ...overrides,
  };
}

/**
 * Encodes a string containing ASCII plus ñ (0xF1) and Ñ (0xD1) into Windows-1252 bytes.
 */
function encodeWindows1252(text: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(text.length));
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0xff) {
      bytes[i] = code;
    } else {
      throw new Error(`Unsupported test character code: ${code}`);
    }
  }
  return bytes;
}

describe("rosterCsv — P2.1 Pure CSV Parser, Encoding Fallback & Dry-Run Diff Engine", () => {
  it("RED-01: falls back to Windows-1252 on non-UTF-8 bytes and preserves Peña / NUÑEZ without mojibake", () => {
    const csv = [
      "name,section,qr_value",
      '"Peña, Mateo",Grade 7 - Narra,QR-DEMO-001',
      '"NUÑEZ, CARLA",Grade 7 - Narra,QR-DEMO-002',
    ].join("\r\n");
    const win1252Bytes = encodeWindows1252(csv);

    const decoded = decodeRosterCsvBytes(win1252Bytes);
    expect(decoded.encoding).toBe("windows-1252");
    expect(decoded.hadBom).toBe(false);
    expect(decoded.text).toContain("Peña, Mateo");
    expect(decoded.text).toContain("NUÑEZ, CARLA");
    expect(decoded.text).not.toContain("PeÃ±a");
    expect(decoded.text).not.toContain("\uFFFD");

    const diff = dryRunRosterCsvImport(win1252Bytes.buffer, DEFAULT_MAPPING, []);
    expect(diff.encoding).toBe("windows-1252");
    expect(diff.errors).toEqual([]);
    expect(diff.newCount).toBe(2);
    expect(diff.toInsert.map((entry) => entry.student.name)).toEqual([
      "Peña, Mateo",
      "NUÑEZ, CARLA",
    ]);
  });

  it("RED-02: blocks all rows with duplicate qr_value on lines 3 and 7 while allowing valid rows", () => {
    const csv = [
      "name,section,qr_value", // line 1
      "Santos, Alex,Grade 7 - Narra,QR-DEMO-001".replace("Santos, Alex", '"Santos, Alex"'), // line 2
      '"Reyes, Bea",Grade 7 - Narra,QR-DEMO-DUP', // line 3 (dup)
      '"Cruz, Carlo",Grade 7 - Narra,QR-DEMO-002', // line 4
      '"Diaz, Dana",Grade 7 - Narra,QR-DEMO-003', // line 5
      '"Lim, Eli",Grade 7 - Narra,QR-DEMO-004', // line 6
      '"Tan, Faye",Grade 7 - Molave,QR-DEMO-DUP', // line 7 (dup)
    ].join("\n");

    const diff = dryRunRosterCsvImport(csv, DEFAULT_MAPPING, []);

    expect(diff.newCount).toBe(4);
    expect(diff.updatedCount).toBe(0);
    expect(diff.skipped).toBe(2);
    expect(diff.toInsert.map((e) => e.student.qr_value)).toEqual([
      "QR-DEMO-001",
      "QR-DEMO-002",
      "QR-DEMO-003",
      "QR-DEMO-004",
    ]);
    expect(diff.toUpdate).toEqual([]);
    expect(diff.invalid.map((e) => e.lineNumber)).toEqual([3, 7]);

    const dupErrors = diff.errors.filter((err) => err.code === "DUPLICATE_QR_VALUE");
    expect(dupErrors).toHaveLength(2);
    expect(dupErrors[0]?.lineNumber).toBe(3);
    expect(dupErrors[0]?.qrValue).toBe("QR-DEMO-DUP");
    expect(dupErrors[0]?.conflictingLineNumbers).toEqual([3, 7]);
    expect(dupErrors[0]?.message).toContain("3");
    expect(dupErrors[0]?.message).toContain("7");
    expect(dupErrors[1]?.lineNumber).toBe(7);
    expect(dupErrors[1]?.conflictingLineNumbers).toEqual([3, 7]);
  });

  it("RED-03: computes dry-run diff separating inserts vs section-transfer updates without deleting absent students", () => {
    const existing: StudentRow[] = [
      makeExistingStudent({
        id: "11111111-1111-4111-8111-111111111111",
        name: "Mateo Peña",
        section: "Section A",
        qr_value: "QR-DEMO-001",
      }),
      makeExistingStudent({
        id: "22222222-2222-4222-8222-222222222222",
        name: "Carla Nuñez",
        section: "Section A",
        qr_value: "QR-DEMO-002",
      }),
    ];

    const csv = [
      "name,section,qr_value",
      "Mateo Peña,Section B,QR-DEMO-001",
      "Alex Rivera,Section A,QR-DEMO-003",
    ].join("\n");

    const diff = dryRunRosterCsvImport(csv, DEFAULT_MAPPING, existing);

    expect(diff.errors).toEqual([]);
    expect(diff.newCount).toBe(1);
    expect(diff.updatedCount).toBe(1);
    expect(diff.skipped).toBe(0);

    expect(diff.toInsert).toHaveLength(1);
    expect(diff.toInsert[0]?.student).toEqual({
      name: "Alex Rivera",
      section: "Section A",
      qr_value: "QR-DEMO-003",
    });

    expect(diff.toUpdate).toHaveLength(1);
    expect(diff.toUpdate[0]).toMatchObject({
      lineNumber: 2,
      studentId: "11111111-1111-4111-8111-111111111111",
      qr_value: "QR-DEMO-001",
      name: "Mateo Peña",
      section: "Section B",
      previousName: "Mateo Peña",
      previousSection: "Section A",
      changedFields: ["section"],
    });

    // Absent student QR-DEMO-002 must not appear in any diff bucket
    const allQrs = [
      ...diff.toInsert.map((e) => e.student.qr_value),
      ...diff.toUpdate.map((e) => e.qr_value),
      ...diff.unchanged.map((e) => e.student.qr_value),
    ];
    expect(allQrs).not.toContain("QR-DEMO-002");

    // Type-level check matching StudentInsert / StudentUpdate reuse (AM-1)
    expectTypeOf(diff.toInsert[0]!.student).toEqualTypeOf<StudentInsert>();
    expectTypeOf(diff.toUpdate[0]!.update).toEqualTypeOf<StudentUpdate>();
  });

  it("RED-04: parses quoted fields containing commas without shifting subsequent columns", () => {
    const csv = [
      "name,section,qr_value",
      '"Santos, Alex Rivera",Grade 7 - Narra,QR-DEMO-004',
    ].join("\n");

    const diff = dryRunRosterCsvImport(csv, DEFAULT_MAPPING, []);
    expect(diff.errors).toEqual([]);
    expect(diff.newCount).toBe(1);
    expect(diff.toInsert[0]?.student).toEqual({
      name: "Santos, Alex Rivera",
      section: "Grade 7 - Narra",
      qr_value: "QR-DEMO-004",
    });
  });

  it("RED-05: handles UTF-8 BOM bytes, raw string leading BOM, and mixed BOM + Windows-1252 bytes", () => {
    // (a) UTF-8 bytes with 0xEF 0xBB 0xBF
    const utf8Text = 'name,section,qr_value\n"Peña, Mateo",Grade 7 - Narra,QR-DEMO-005';
    const utf8Body = new TextEncoder().encode(utf8Text);
    const utf8WithBom = new Uint8Array(3 + utf8Body.length);
    utf8WithBom.set([0xef, 0xbb, 0xbf], 0);
    utf8WithBom.set(utf8Body, 3);

    const decodedUtf8 = decodeRosterCsvBytes(utf8WithBom);
    expect(decodedUtf8.encoding).toBe("utf-8");
    expect(decodedUtf8.hadBom).toBe(true);
    expect(decodedUtf8.text.startsWith("\uFEFF")).toBe(false);

    const parsedBytes = parseRosterCsvBytes(utf8WithBom);
    expect(parsedBytes.encoding).toBe("utf-8");
    expect(parsedBytes.hadBom).toBe(true);
    expect(parsedBytes.headers[0]).toBe("name");

    // (b) Raw string with leading \uFEFF
    const parsedStr = parseRosterCsvText(`\uFEFF${utf8Text}`);
    expect(parsedStr.headers[0]).toBe("name");
    expect(parsedStr.rows).toHaveLength(1);
    expect(parsedStr.rows[0]?.cells[0]).toBe("Peña, Mateo");

    // (c) Mixed UTF-8 BOM + Windows-1252 bytes never leaks ï»¿ into first header
    const winBody = encodeWindows1252(utf8Text);
    const mixedBytes = new Uint8Array(3 + winBody.length);
    mixedBytes.set([0xef, 0xbb, 0xbf], 0);
    mixedBytes.set(winBody, 3);
    const parsedMixed = parseRosterCsvBytes(mixedBytes);
    expect(parsedMixed.encoding).toBe("windows-1252");
    expect(parsedMixed.hadBom).toBe(true);
    expect(parsedMixed.headers[0]).toBe("name");
    expect(parsedMixed.rows[0]?.cells[0]).toBe("Peña, Mateo");
  });

  it("RED-06: unescapes doubled quotes and tracks physical line numbers across multiline quoted fields", () => {
    const csv = [
      "name,section,qr_value", // line 1
      '"Dela Cruz, ""Lito"" Jr.",Grade 7 - Narra,QR-DEMO-006', // line 2
      '"Ramos, Ana\n(Transfer)",Grade 7 - Narra,QR-DEMO-007', // starts line 3, spans line 4
      ",Grade 7 - Narra,QR-DEMO-008", // line 5 (missing name)
    ].join("\n");

    const diff = dryRunRosterCsvImport(csv, DEFAULT_MAPPING, []);
    expect(diff.newCount).toBe(2);
    expect(diff.toInsert[0]?.student.name).toBe('Dela Cruz, "Lito" Jr.');
    expect(diff.toInsert[1]?.lineNumber).toBe(3);
    expect(diff.toInsert[1]?.student.name).toBe("Ramos, Ana\n(Transfer)");

    expect(diff.skipped).toBe(1);
    expect(diff.invalid).toHaveLength(1);
    expect(diff.invalid[0]?.lineNumber).toBe(5);
    expect(diff.errors.some((err) => err.lineNumber === 5 && err.field === "name")).toBe(true);
  });

  it("RED-07: normalizes CRLF, LF, and lone CR identically and ignores trailing EOF newline", () => {
    const lines = [
      "name,section,qr_value",
      "Mateo Peña,Grade 7 - Narra,QR-DEMO-001",
      "Carla Nuñez,Grade 7 - Molave,QR-DEMO-002",
    ];
    const lf = dryRunRosterCsvImport(lines.join("\n"), DEFAULT_MAPPING, []);
    const crlf = dryRunRosterCsvImport(lines.join("\r\n"), DEFAULT_MAPPING, []);
    const cr = dryRunRosterCsvImport(lines.join("\r"), DEFAULT_MAPPING, []);
    const crlfEof = dryRunRosterCsvImport(`${lines.join("\r\n")}\r\n`, DEFAULT_MAPPING, []);

    expect(lf.errors).toEqual([]);
    expect(lf.newCount).toBe(2);
    expect(crlf.toInsert).toEqual(lf.toInsert);
    expect(cr.toInsert).toEqual(lf.toInsert);
    expect(crlfEof.toInsert).toEqual(lf.toInsert);
    expect(crlfEof.errors).toEqual([]);
    expect(crlfEof.skipped).toBe(0);
  });

  it("RED-08: ignores blank/whitespace/comma-only rows while preserving exact physical line numbers", () => {
    const csv = [
      "name,section,qr_value", // line 1
      "Mateo Peña,Grade 7 - Narra,QR-DEMO-001", // line 2
      "   ", // line 3 (blank whitespace)
      ",,", // line 4 (all empty cells)
      "Carla Nuñez,Grade 7 - Narra,", // line 5 (missing qr_value)
    ].join("\n");

    const diff = dryRunRosterCsvImport(csv, DEFAULT_MAPPING, []);
    expect(diff.totalNonBlankDataRows).toBe(2);
    expect(diff.newCount).toBe(1);
    expect(diff.skipped).toBe(1);
    expect(diff.invalid).toHaveLength(1);
    expect(diff.invalid[0]?.lineNumber).toBe(5);
    expect(diff.errors).toHaveLength(1);
    expect(diff.errors[0]?.lineNumber).toBe(5);
    expect(diff.errors[0]?.field).toBe("qr_value");
  });

  it("RED-09: validates missing required fields and never flags blank qr_value rows as duplicates", () => {
    const csv = [
      "name,section,qr_value", // line 1
      "Mateo Peña,Grade 7 - Narra,", // line 2 (blank qr)
      "Carla Nuñez,Grade 7 - Narra,   ", // line 3 (blank qr)
      "   ,Grade 7 - Narra,QR-DEMO-009", // line 4 (blank name)
      "Alex Rivera,,QR-DEMO-010", // line 5 (blank section)
    ].join("\n");

    const diff = dryRunRosterCsvImport(csv, DEFAULT_MAPPING, []);
    expect(diff.newCount).toBe(0);
    expect(diff.updatedCount).toBe(0);
    expect(diff.skipped).toBe(4);
    expect(diff.invalid).toHaveLength(4);

    // Must NOT emit any DUPLICATE_QR_VALUE error for lines 2 and 3
    expect(diff.errors.filter((e) => e.code === "DUPLICATE_QR_VALUE")).toEqual([]);
    expect(diff.errors.filter((e) => e.field === "qr_value" && e.code === "BLANK")).toHaveLength(2);
    expect(diff.errors.some((e) => e.lineNumber === 4 && e.field === "name")).toBe(true);
    expect(diff.errors.some((e) => e.lineNumber === 5 && e.field === "section")).toBe(true);
  });

  it("RED-10: classifies rows matching existing students after trimming as unchanged and increments skipped", () => {
    const existing: StudentRow[] = [
      makeExistingStudent({
        id: "33333333-3333-4333-8333-333333333333",
        name: "Mateo Peña",
        section: "Grade 7 - Narra",
        qr_value: "QR-DEMO-010",
      }),
    ];
    const csv = [
      "name,section,qr_value",
      '"  Mateo Peña  ",  Grade 7 - Narra  ,  QR-DEMO-010  ',
    ].join("\n");

    const diff = dryRunRosterCsvImport(csv, DEFAULT_MAPPING, existing);
    expect(diff.errors).toEqual([]);
    expect(diff.newCount).toBe(0);
    expect(diff.updatedCount).toBe(0);
    expect(diff.skipped).toBe(1);
    expect(diff.unchanged).toHaveLength(1);
    expect(diff.unchanged[0]?.studentId).toBe("33333333-3333-4333-8333-333333333333");
  });

  it("RED-11: detects case-sensitive name changes as updates and treats qr_value case-sensitively", () => {
    const existing: StudentRow[] = [
      makeExistingStudent({
        id: "44444444-4444-4444-8444-444444444444",
        name: "juan cruz",
        section: "Grade 7 - Narra",
        qr_value: "QR-DEMO-abc",
      }),
    ];
    const csv = [
      "name,section,qr_value",
      "Juan Cruz,Grade 7 - Narra,QR-DEMO-abc",
      "Maria Clara,Grade 7 - Narra,QR-DEMO-ABC",
    ].join("\n");

    const diff = dryRunRosterCsvImport(csv, DEFAULT_MAPPING, existing);
    expect(diff.errors).toEqual([]);
    expect(diff.updatedCount).toBe(1);
    expect(diff.newCount).toBe(1);
    expect(diff.skipped).toBe(0);

    expect(diff.toUpdate[0]).toMatchObject({
      studentId: "44444444-4444-4444-8444-444444444444",
      changedFields: ["name"],
      previousName: "juan cruz",
      name: "Juan Cruz",
    });
    expect(diff.toInsert[0]?.student.qr_value).toBe("QR-DEMO-ABC");
  });

  it("RED-12: supports flexible column mapping, alias auto-suggestion, preset typing, and mapping errors", () => {
    // (a) Custom headers with explicit mapping
    const customCsv = [
      "Learner Name,Homeroom,Badge Code",
      "Mateo Peña,Grade 7 - Narra,QR-DEMO-012",
    ].join("\n");
    const customMapping: RosterColumnMapping = {
      name: "Learner Name",
      section: "Homeroom",
      qr_value: "Badge Code",
    };
    const customDiff = dryRunRosterCsvImport(customCsv, customMapping, []);
    expect(customDiff.errors).toEqual([]);
    expect(customDiff.newCount).toBe(1);
    expect(customDiff.toInsert[0]?.student).toEqual({
      name: "Mateo Peña",
      section: "Grade 7 - Narra",
      qr_value: "QR-DEMO-012",
    });

    // (b) suggestRosterColumnMapping: canonical wins, unique aliases match, ambiguous/unknown -> undefined
    expect(suggestRosterColumnMapping(["Learner Name", "Homeroom", "Badge Code"])).toEqual({
      name: "Learner Name",
      section: "Homeroom",
      qr_value: "Badge Code",
    });
    expect(suggestRosterColumnMapping(["Student Name", "Name", "Class", "Section", "ID", "QR_Value"])).toEqual({
      name: "Name",
      section: "Section",
      qr_value: "QR_Value",
    });
    // Ambiguous aliases (two non-canonical aliases for qr_value, unknown header for section)
    const ambiguous = suggestRosterColumnMapping(["Full Name", "Unrecognized", "ID", "QR Code"]);
    expect(ambiguous.name).toBe("Full Name");
    expect(ambiguous.section).toBeUndefined();
    expect(ambiguous.qr_value).toBeUndefined();

    // Preset interface exists for P6.1 locking
    const draftPreset: RosterCsvPreset = {
      id: "zipgrade-pending",
      label: "ZipGrade (Pending P2 Sample)",
      locked: false,
      mapping: ambiguous,
    };
    expect(draftPreset.locked).toBe(false);

    // (c) Mapping errors: unknown header + duplicate field mapping
    const parsed = parseRosterCsvText(customCsv);
    const badMappingDiff = computeRosterDryRunDiff(
      parsed,
      { name: "Nonexistent", section: "Homeroom", qr_value: "Homeroom" },
      [],
    );
    expect(badMappingDiff.newCount).toBe(0);
    expect(badMappingDiff.updatedCount).toBe(0);
    expect(badMappingDiff.skipped).toBe(0);
    expect(badMappingDiff.toInsert).toEqual([]);
    expect(badMappingDiff.errors.some((e) => e.code === "UNKNOWN_MAPPED_HEADER")).toBe(true);
    expect(badMappingDiff.errors.some((e) => e.code === "DUPLICATE_MAPPING")).toBe(true);

    // Missing/blank mapping
    const missingMapDiff = computeRosterDryRunDiff(
      parsed,
      { name: "  ", section: "Homeroom", qr_value: "Badge Code" },
      [],
    );
    expect(missingMapDiff.errors.some((e) => e.code === "MISSING_MAPPING" && e.field === "name")).toBe(
      true,
    );
  });

  it("RED-13: handles Object.prototype keys safely in headers and qr_value (SEED-008)", () => {
    const csv = [
      "__proto__,constructor,toString,hasOwnProperty",
      "Mateo Peña,Grade 7 - Narra,__proto__,ignored",
      "Carla Nuñez,Grade 7 - Narra,constructor,ignored",
      "Alex Rivera,Grade 7 - Narra,toString,ignored",
    ].join("\n");

    const protoMapping: RosterColumnMapping = {
      name: "__proto__",
      section: "constructor",
      qr_value: "toString",
    };

    const existing: StudentRow[] = [
      makeExistingStudent({
        id: "55555555-5555-4555-8555-555555555555",
        name: "Carla Nuñez",
        section: "Grade 7 - Molave",
        qr_value: "constructor",
      }),
    ];

    const diff = dryRunRosterCsvImport(csv, protoMapping, existing);
    expect(diff.errors).toEqual([]);
    expect(diff.newCount).toBe(2);
    expect(diff.updatedCount).toBe(1);
    expect(diff.skipped).toBe(0);
    expect(diff.toUpdate[0]?.qr_value).toBe("constructor");
    expect(diff.toInsert.map((e) => e.student.qr_value)).toEqual(["__proto__", "toString"]);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("RED-14: handles empty buffer, header-only CSV, duplicate headers, syntax errors, and column mismatches", () => {
    // Empty buffer
    const emptyDiff = dryRunRosterCsvImport(new Uint8Array(0), DEFAULT_MAPPING, []);
    expect(emptyDiff.encoding).toBe("utf-8");
    expect(emptyDiff.errors.some((e) => e.code === "EMPTY_CSV")).toBe(true);
    expect(emptyDiff.newCount).toBe(0);
    expect(emptyDiff.toInsert).toEqual([]);

    // Header-only CSV
    const headerOnly = dryRunRosterCsvImport("name,section,qr_value\n", DEFAULT_MAPPING, []);
    expect(headerOnly.errors).toEqual([]);
    expect(headerOnly.headers).toEqual(["name", "section", "qr_value"]);
    expect(headerOnly.previewRows).toEqual([]);
    expect(headerOnly.newCount).toBe(0);
    expect(headerOnly.updatedCount).toBe(0);
    expect(headerOnly.skipped).toBe(0);

    // Duplicate non-empty header blocks diff; empty trailing headers do not collide
    const dupHeader = dryRunRosterCsvImport(
      "name,section,name,qr_value\nA,B,C,QR-1",
      DEFAULT_MAPPING,
      [],
    );
    expect(dupHeader.errors.some((e) => e.code === "DUPLICATE_HEADER" && e.lineNumber === 1)).toBe(
      true,
    );
    expect(dupHeader.toInsert).toEqual([]);

    const trailingEmptyHeaders = dryRunRosterCsvImport(
      "name,section,qr_value,,\nMateo Peña,Grade 7 - Narra,QR-DEMO-14,,",
      DEFAULT_MAPPING,
      [],
    );
    expect(trailingEmptyHeaders.errors).toEqual([]);
    expect(trailingEmptyHeaders.newCount).toBe(1);

    // Unclosed quote
    const unclosed = dryRunRosterCsvImport(
      'name,section,qr_value\n"Mateo Peña,Grade 7 - Narra,QR-DEMO-14',
      DEFAULT_MAPPING,
      [],
    );
    expect(unclosed.errors.some((e) => e.code === "UNCLOSED_QUOTE" && e.lineNumber === 2)).toBe(
      true,
    );
    expect(unclosed.toInsert).toEqual([]);

    // Unexpected char after closing quote
    const charAfterQuote = dryRunRosterCsvImport(
      'name,section,qr_value\n"Mateo"x,Grade 7 - Narra,QR-DEMO-14',
      DEFAULT_MAPPING,
      [],
    );
    expect(
      charAfterQuote.errors.some(
        (e) => e.code === "UNEXPECTED_CHAR_AFTER_QUOTE" && e.lineNumber === 2,
      ),
    ).toBe(true);
    expect(charAfterQuote.toInsert).toEqual([]);

    // Bare quote in unquoted field
    const bareQuote = dryRunRosterCsvImport(
      'name,section,qr_value\nMateo"Peña,Grade 7 - Narra,QR-DEMO-14',
      DEFAULT_MAPPING,
      [],
    );
    expect(bareQuote.errors.some((e) => e.code === "UNESCAPED_QUOTE" && e.lineNumber === 2)).toBe(
      true,
    );
    expect(bareQuote.toInsert).toEqual([]);

    // Extra non-empty column -> row error; extra empty trailing cells -> valid; short row -> missing field
    const mismatchCsv = [
      "name,section,qr_value", // line 1
      "Mateo Peña,Grade 7 - Narra,QR-DEMO-14A,EXTRA_DATA", // line 2 (extra non-empty)
      "Carla Nuñez,Grade 7 - Narra,QR-DEMO-14B,  ", // line 3 (extra empty -> ok)
      "Alex Rivera,Grade 7 - Narra", // line 4 (short -> missing qr_value)
    ].join("\n");
    const mismatchDiff = dryRunRosterCsvImport(mismatchCsv, DEFAULT_MAPPING, []);
    expect(mismatchDiff.newCount).toBe(1);
    expect(mismatchDiff.toInsert[0]?.student.qr_value).toBe("QR-DEMO-14B");
    expect(mismatchDiff.skipped).toBe(2);
    expect(
      mismatchDiff.errors.some((e) => e.code === "EXTRA_COLUMNS" && e.lineNumber === 2),
    ).toBe(true);
    expect(
      mismatchDiff.errors.some((e) => e.field === "qr_value" && e.lineNumber === 4),
    ).toBe(true);
  });

  it("RED-15: enforces 5-row preview cap, 3-way duplicate blocking, single-count multi-error rows, immutability, and summary invariant", () => {
    // (a) 8 valid rows -> previewRows capped at 5
    const eightRowsCsv = [
      "name,section,qr_value",
      ...Array.from({ length: 8 }, (_, idx) => `Student ${idx + 1},Grade 7 - Narra,QR-DEMO-${idx + 1}`),
    ].join("\n");
    const parsedEight = parseRosterCsvText(eightRowsCsv);
    expect(ROSTER_CSV_PREVIEW_LIMIT).toBe(5);
    expect(parsedEight.rows).toHaveLength(8);
    expect(parsedEight.previewRows).toHaveLength(5);

    // (b) 3-way duplicate on lines 2, 4, 6 + (c) multi-error row on line 4 (missing name + dup qr)
    const complexCsv = [
      "name,section,qr_value", // line 1
      "Student A,Grade 7 - Narra,QR-DUP-3WAY", // line 2 (dup)
      "Student B,Grade 7 - Narra,QR-VALID-1", // line 3 (valid insert)
      ",Grade 7 - Narra,QR-DUP-3WAY", // line 4 (missing name + dup -> 2 errors, 1 skipped)
      "Student D,Grade 7 - Narra,QR-EXISTING", // line 5 (unchanged -> 1 skipped)
      "Student E,Grade 7 - Molave,QR-DUP-3WAY", // line 6 (dup)
    ].join("\n");

    const existing: StudentRow[] = [
      makeExistingStudent({
        id: "66666666-6666-4666-8666-666666666666",
        name: "Student D",
        section: "Grade 7 - Narra",
        qr_value: "QR-EXISTING",
      }),
    ];
    const existingSnapshot = structuredClone(existing);
    const mapping: RosterColumnMapping = { ...DEFAULT_MAPPING };
    const mappingSnapshot = structuredClone(mapping);
    const inputBytes = new TextEncoder().encode(complexCsv);
    const inputBytesSnapshot = new Uint8Array(inputBytes);

    const diff = dryRunRosterCsvImport(inputBytes, mapping, existing);

    // 3-way duplicate cites lines 2, 4, 6
    const dupErrors = diff.errors.filter((e) => e.code === "DUPLICATE_QR_VALUE");
    expect(dupErrors).toHaveLength(3);
    for (const err of dupErrors) {
      expect(err.conflictingLineNumbers).toEqual([2, 4, 6]);
    }

    // Multi-error row on line 4 has both BLANK(name) and DUPLICATE_QR_VALUE, counted ONCE in invalid/skipped
    const line4Invalid = diff.invalid.find((entry) => entry.lineNumber === 4);
    expect(line4Invalid?.errors.length).toBeGreaterThanOrEqual(2);
    expect(diff.invalid).toHaveLength(3);
    expect(diff.unchanged).toHaveLength(1);
    expect(diff.newCount).toBe(1);
    expect(diff.updatedCount).toBe(0);
    expect(diff.skipped).toBe(4);

    // Summary invariant (AC-17)
    expect(diff.newCount).toBe(diff.toInsert.length);
    expect(diff.updatedCount).toBe(diff.toUpdate.length);
    expect(diff.skipped).toBe(diff.unchanged.length + diff.invalid.length);
    expect(diff.newCount + diff.updatedCount + diff.skipped).toBe(diff.totalNonBlankDataRows);

    // Immutability check (AC-1)
    expect(existing).toEqual(existingSnapshot);
    expect(mapping).toEqual(mappingSnapshot);
    expect(Array.from(inputBytes)).toEqual(Array.from(inputBytesSnapshot));
  });
});
