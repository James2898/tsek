import type { StudentInsert, StudentRow, StudentUpdate } from "@/services/database.types";
import { validateStudentInput, type ValidationIssueCode } from "@/services/schemaValidators";

export const ROSTER_CSV_PREVIEW_LIMIT = 5 as const;
export const ROSTER_CSV_MAX_BYTES = 2_097_152 as const;

export type RosterCsvEncoding = "utf-8" | "windows-1252";
export type RosterTargetField = "name" | "section" | "qr_value";
export type RosterChangedField = "name" | "section";

export type RosterCsvErrorCode =
  | "EMPTY_CSV"
  | "UNCLOSED_QUOTE"
  | "UNEXPECTED_CHAR_AFTER_QUOTE"
  | "UNESCAPED_QUOTE"
  | "DUPLICATE_HEADER"
  | "MISSING_MAPPING"
  | "UNKNOWN_MAPPED_HEADER"
  | "DUPLICATE_MAPPING"
  | "EXTRA_COLUMNS"
  | Extract<ValidationIssueCode, "REQUIRED" | "BLANK" | "INVALID_TYPE">
  | "DUPLICATE_QR_VALUE";

export interface DecodedCsvResult {
  readonly text: string;
  readonly encoding: RosterCsvEncoding;
  readonly hadBom: boolean;
}

export interface ParsedCsvRow {
  readonly lineNumber: number;
  readonly cells: readonly string[];
}

export interface RosterCsvError {
  readonly code: RosterCsvErrorCode;
  readonly message: string;
  readonly lineNumber?: number;
  readonly field?: RosterTargetField;
  readonly header?: string;
  readonly qrValue?: string;
  readonly conflictingLineNumbers?: readonly number[];
}

export interface ParsedCsvResult {
  readonly headers: readonly string[];
  readonly rows: readonly ParsedCsvRow[];
  readonly previewRows: readonly ParsedCsvRow[];
  readonly errors: readonly RosterCsvError[];
  readonly encoding?: RosterCsvEncoding;
  readonly hadBom?: boolean;
}

export interface ParsedCsvBytesResult extends ParsedCsvResult {
  readonly encoding: RosterCsvEncoding;
  readonly hadBom: boolean;
}

export interface RosterColumnMapping {
  readonly name: string;
  readonly section: string;
  readonly qr_value: string;
}

export interface RosterCsvPreset {
  readonly id: string;
  readonly label: string;
  readonly locked: boolean;
  readonly mapping: Partial<RosterColumnMapping>;
  readonly preferredEncoding?: RosterCsvEncoding;
}

export interface RosterInsertEntry {
  readonly lineNumber: number;
  readonly student: StudentInsert;
}

export interface RosterUpdateEntry {
  readonly lineNumber: number;
  readonly studentId: StudentRow["id"];
  readonly qr_value: string;
  readonly name: string;
  readonly section: string;
  readonly previousName: string;
  readonly previousSection: string;
  readonly changedFields: readonly RosterChangedField[];
  readonly update: StudentUpdate;
}

export interface RosterUnchangedEntry {
  readonly lineNumber: number;
  readonly studentId: StudentRow["id"];
  readonly student: StudentInsert;
}

export interface RosterInvalidEntry {
  readonly lineNumber: number;
  readonly rawCells: readonly string[];
  readonly errors: readonly RosterCsvError[];
}

export interface RosterDiffSummary {
  readonly newCount: number;
  readonly updatedCount: number;
  readonly skipped: number;
}

export interface RosterDryRunDiff extends RosterDiffSummary {
  readonly headers: readonly string[];
  readonly previewRows: readonly ParsedCsvRow[];
  readonly encoding: RosterCsvEncoding;
  readonly hadBom: boolean;
  readonly totalNonBlankDataRows: number;
  readonly toInsert: readonly RosterInsertEntry[];
  readonly toUpdate: readonly RosterUpdateEntry[];
  readonly unchanged: readonly RosterUnchangedEntry[];
  readonly invalid: readonly RosterInvalidEntry[];
  readonly errors: readonly RosterCsvError[];
}

const TARGET_FIELDS: readonly RosterTargetField[] = ["name", "section", "qr_value"];

const CANONICAL_HEADER_BY_FIELD: ReadonlyMap<RosterTargetField, string> = new Map([
  ["name", "name"],
  ["section", "section"],
  ["qr_value", "qrvalue"],
]);

const HEADER_ALIASES_BY_FIELD: ReadonlyMap<RosterTargetField, ReadonlySet<string>> = new Map([
  ["name", new Set(["name", "studentname", "fullname", "learnername", "student"])],
  [
    "section",
    new Set(["section", "class", "classsection", "homeroom", "group", "gradeandsection", "gradesection"]),
  ],
  [
    "qr_value",
    new Set(["qrvalue", "qr", "qrcode", "studentid", "id", "externalid", "badgecode"]),
  ],
]);

type CsvParserState =
  | "START_OF_FIELD"
  | "IN_UNQUOTED_FIELD"
  | "IN_QUOTED_FIELD"
  | "AFTER_CLOSING_QUOTE";

function normalizeHeaderKey(header: string): string {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function isBlankRecord(record: ParsedCsvRow): boolean {
  return record.cells.every((cell) => cell.trim().length === 0);
}

function makeEmptyDiff(
  parsed: ParsedCsvResult,
  errors: readonly RosterCsvError[],
): RosterDryRunDiff {
  return {
    headers: parsed.headers,
    previewRows: parsed.previewRows,
    encoding: parsed.encoding ?? "utf-8",
    hadBom: parsed.hadBom ?? false,
    totalNonBlankDataRows: 0,
    newCount: 0,
    updatedCount: 0,
    skipped: 0,
    toInsert: [],
    toUpdate: [],
    unchanged: [],
    invalid: [],
    errors,
  };
}

export function decodeRosterCsvBytes(input: Uint8Array | ArrayBuffer): DecodedCsvResult {
  const bytes = ArrayBuffer.isView(input)
    ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : new Uint8Array(input);
  const hadBom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  // Strip UTF-8 BOM before decoding so Windows-1252 fallback never prefixes ï»¿ onto header 1.
  const payload = hadBom ? bytes.subarray(3) : bytes;

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(payload);
    return { text, encoding: "utf-8", hadBom };
  } catch {
    const text = new TextDecoder("windows-1252").decode(payload);
    return { text, encoding: "windows-1252", hadBom };
  }
}

export function parseRosterCsvText(rawText: string): ParsedCsvResult {
  const hadBom = rawText.startsWith("\uFEFF");
  const text = hadBom ? rawText.slice(1) : rawText;

  const records: ParsedCsvRow[] = [];
  let cells: string[] = [];
  let field = "";
  let state: CsvParserState = "START_OF_FIELD";
  let currentLine = 1;
  let recordStartLine = 1;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;

    if (state === "START_OF_FIELD") {
      if (ch === '"') {
        state = "IN_QUOTED_FIELD";
      } else if (ch === ",") {
        cells.push("");
      } else if (ch === "\r" || ch === "\n") {
        cells.push("");
        if (ch === "\r" && text[i + 1] === "\n") {
          i += 1;
        }
        records.push({ lineNumber: recordStartLine, cells });
        cells = [];
        currentLine += 1;
        recordStartLine = currentLine;
      } else {
        field = ch;
        state = "IN_UNQUOTED_FIELD";
      }
      continue;
    }

    if (state === "IN_UNQUOTED_FIELD") {
      if (ch === '"') {
        return {
          headers: [],
          rows: [],
          previewRows: [],
          hadBom,
          errors: [
            {
              code: "UNESCAPED_QUOTE",
              lineNumber: currentLine,
              message: `Line ${currentLine}: Unexpected quote character inside an unquoted field.`,
            },
          ],
        };
      }
      if (ch === ",") {
        cells.push(field);
        field = "";
        state = "START_OF_FIELD";
      } else if (ch === "\r" || ch === "\n") {
        cells.push(field);
        field = "";
        if (ch === "\r" && text[i + 1] === "\n") {
          i += 1;
        }
        records.push({ lineNumber: recordStartLine, cells });
        cells = [];
        currentLine += 1;
        recordStartLine = currentLine;
        state = "START_OF_FIELD";
      } else {
        field += ch;
      }
      continue;
    }

    if (state === "IN_QUOTED_FIELD") {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          state = "AFTER_CLOSING_QUOTE";
        }
      } else if (ch === "\r") {
        if (text[i + 1] === "\n") {
          field += "\r\n";
          i += 1;
        } else {
          field += "\r";
        }
        currentLine += 1;
      } else if (ch === "\n") {
        field += "\n";
        currentLine += 1;
      } else {
        field += ch;
      }
      continue;
    }

    // state === "AFTER_CLOSING_QUOTE"
    if (ch === ",") {
      cells.push(field);
      field = "";
      state = "START_OF_FIELD";
    } else if (ch === "\r" || ch === "\n") {
      cells.push(field);
      field = "";
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      records.push({ lineNumber: recordStartLine, cells });
      cells = [];
      currentLine += 1;
      recordStartLine = currentLine;
      state = "START_OF_FIELD";
    } else {
      return {
        headers: [],
        rows: [],
        previewRows: [],
        hadBom,
        errors: [
          {
            code: "UNEXPECTED_CHAR_AFTER_QUOTE",
            lineNumber: currentLine,
            message: `Line ${currentLine}: Unexpected character after closing quote.`,
          },
        ],
      };
    }
  }

  if (state === "IN_QUOTED_FIELD") {
    return {
      headers: [],
      rows: [],
      previewRows: [],
      hadBom,
      errors: [
        {
          code: "UNCLOSED_QUOTE",
          lineNumber: recordStartLine,
          message: `Line ${recordStartLine}: Unclosed quoted field reached end of file.`,
        },
      ],
    };
  }

  if (state === "IN_UNQUOTED_FIELD" || state === "AFTER_CLOSING_QUOTE") {
    cells.push(field);
    records.push({ lineNumber: recordStartLine, cells });
  } else if (cells.length > 0) {
    cells.push("");
    records.push({ lineNumber: recordStartLine, cells });
  }

  if (records.length === 0 || isBlankRecord(records[0]!)) {
    return {
      headers: [],
      rows: [],
      previewRows: [],
      hadBom,
      errors: [
        {
          code: "EMPTY_CSV",
          lineNumber: 1,
          message: "CSV file is empty or missing a header row on line 1.",
        },
      ],
    };
  }

  const headerRecord = records[0]!;
  const headers = headerRecord.cells.map((cell) => cell.trim());

  const seenHeaders = new Set<string>();
  const reportedDuplicates = new Set<string>();
  const headerErrors: RosterCsvError[] = [];

  for (const header of headers) {
    if (header.length === 0) {
      continue;
    }
    if (seenHeaders.has(header)) {
      if (!reportedDuplicates.has(header)) {
        reportedDuplicates.add(header);
        headerErrors.push({
          code: "DUPLICATE_HEADER",
          lineNumber: 1,
          header,
          message: `Line 1: Duplicate header "${header}".`,
        });
      }
    } else {
      seenHeaders.add(header);
    }
  }

  if (headerErrors.length > 0) {
    return {
      headers,
      rows: [],
      previewRows: [],
      hadBom,
      errors: headerErrors,
    };
  }

  const rows = records.slice(1).filter((record) => !isBlankRecord(record));
  const previewRows = rows.slice(0, ROSTER_CSV_PREVIEW_LIMIT);

  return {
    headers,
    rows,
    previewRows,
    errors: [],
    hadBom,
  };
}

export function parseRosterCsvBytes(input: Uint8Array | ArrayBuffer): ParsedCsvBytesResult {
  const decoded = decodeRosterCsvBytes(input);
  const parsed = parseRosterCsvText(decoded.text);
  return {
    ...parsed,
    encoding: decoded.encoding,
    hadBom: decoded.hadBom,
  };
}

export function suggestRosterColumnMapping(
  headers: readonly string[],
): Partial<RosterColumnMapping> {
  const trimmedHeaders = headers.map((header) => header.trim()).filter((h) => h.length > 0);
  const result: { name?: string; section?: string; qr_value?: string } = {};

  for (const field of TARGET_FIELDS) {
    const canonicalKey = CANONICAL_HEADER_BY_FIELD.get(field)!;
    const aliases = HEADER_ALIASES_BY_FIELD.get(field)!;

    const canonicalMatches = trimmedHeaders.filter(
      (header) => normalizeHeaderKey(header) === canonicalKey,
    );
    if (canonicalMatches.length === 1) {
      result[field] = canonicalMatches[0];
      continue;
    }
    if (canonicalMatches.length > 1) {
      continue;
    }

    const aliasMatches = trimmedHeaders.filter((header) => aliases.has(normalizeHeaderKey(header)));
    if (aliasMatches.length === 1) {
      result[field] = aliasMatches[0];
    }
  }

  return result;
}

interface ValidatedRowDraft {
  readonly row: ParsedCsvRow;
  readonly rowErrors: RosterCsvError[];
  readonly validatedStudent: StudentInsert | null;
  readonly trimmedQr: string;
}

export function computeRosterDryRunDiff(
  parsed: ParsedCsvResult,
  mapping: RosterColumnMapping,
  existingRoster: readonly StudentRow[],
): RosterDryRunDiff {
  if (parsed.errors.length > 0) {
    return makeEmptyDiff(parsed, [...parsed.errors]);
  }

  const headerIndexMap = new Map<string, number>();
  for (let index = 0; index < parsed.headers.length; index += 1) {
    const header = parsed.headers[index]!.trim();
    if (header.length > 0 && !headerIndexMap.has(header)) {
      headerIndexMap.set(header, index);
    }
  }

  const mappingErrors: RosterCsvError[] = [];
  const mappedIndices = new Map<RosterTargetField, number>();
  const fieldsByMappedHeader = new Map<string, RosterTargetField[]>();

  for (const field of TARGET_FIELDS) {
    const rawMapped: unknown = Object.hasOwn(mapping, field) ? mapping[field] : undefined;
    const mappedHeader = typeof rawMapped === "string" ? rawMapped.trim() : "";

    if (mappedHeader.length === 0) {
      mappingErrors.push({
        code: "MISSING_MAPPING",
        field,
        message: `Column mapping for "${field}" is required.`,
      });
      continue;
    }

    const headerIdx = headerIndexMap.get(mappedHeader);
    if (headerIdx === undefined) {
      mappingErrors.push({
        code: "UNKNOWN_MAPPED_HEADER",
        field,
        header: mappedHeader,
        message: `Mapped header "${mappedHeader}" for "${field}" was not found in CSV headers.`,
      });
      continue;
    }

    mappedIndices.set(field, headerIdx);
    const assigned = fieldsByMappedHeader.get(mappedHeader);
    if (assigned) {
      assigned.push(field);
    } else {
      fieldsByMappedHeader.set(mappedHeader, [field]);
    }
  }

  for (const [header, fields] of fieldsByMappedHeader.entries()) {
    if (fields.length > 1) {
      for (const field of fields) {
        mappingErrors.push({
          code: "DUPLICATE_MAPPING",
          field,
          header,
          message: `Header "${header}" cannot be mapped to multiple fields (${fields.join(", ")}).`,
        });
      }
    }
  }

  if (mappingErrors.length > 0) {
    return makeEmptyDiff(parsed, mappingErrors);
  }

  const nameIndex = mappedIndices.get("name")!;
  const sectionIndex = mappedIndices.get("section")!;
  const qrIndex = mappedIndices.get("qr_value")!;
  const headerCount = parsed.headers.length;

  const qrOccurrences = new Map<string, number[]>();
  const drafts: ValidatedRowDraft[] = [];

  for (const row of parsed.rows) {
    const rowErrors: RosterCsvError[] = [];

    if (row.cells.length > headerCount) {
      const hasNonEmptyExtra = row.cells
        .slice(headerCount)
        .some((cell) => cell.trim().length > 0);
      if (hasNonEmptyExtra) {
        rowErrors.push({
          code: "EXTRA_COLUMNS",
          lineNumber: row.lineNumber,
          message: `Line ${row.lineNumber}: Row has more non-empty columns (${row.cells.length}) than header columns (${headerCount}).`,
        });
      }
    }

    const rawName = nameIndex < row.cells.length ? row.cells[nameIndex]! : "";
    const rawSection = sectionIndex < row.cells.length ? row.cells[sectionIndex]! : "";
    const rawQr = qrIndex < row.cells.length ? row.cells[qrIndex]! : "";

    const validation = validateStudentInput({
      name: rawName,
      section: rawSection,
      qr_value: rawQr,
    });

    if (!validation.ok) {
      for (const issue of validation.issues) {
        const targetField =
          issue.field === "name" || issue.field === "section" || issue.field === "qr_value"
            ? issue.field
            : undefined;
        const issueCode =
          issue.code === "REQUIRED" || issue.code === "BLANK" || issue.code === "INVALID_TYPE"
            ? issue.code
            : "INVALID_TYPE";

        rowErrors.push({
          code: issueCode,
          lineNumber: row.lineNumber,
          ...(targetField ? { field: targetField } : {}),
          message: `Line ${row.lineNumber}: ${issue.message}`,
        });
      }
    }

    const trimmedQr = rawQr.trim();
    if (trimmedQr.length > 0) {
      const seenLines = qrOccurrences.get(trimmedQr);
      if (seenLines) {
        seenLines.push(row.lineNumber);
      } else {
        qrOccurrences.set(trimmedQr, [row.lineNumber]);
      }
    }

    drafts.push({
      row,
      rowErrors,
      validatedStudent: validation.ok ? validation.value : null,
      trimmedQr,
    });
  }

  const existingByQr = new Map<string, StudentRow>();
  for (const student of existingRoster) {
    existingByQr.set(student.qr_value.trim(), student);
  }

  const toInsert: RosterInsertEntry[] = [];
  const toUpdate: RosterUpdateEntry[] = [];
  const unchanged: RosterUnchangedEntry[] = [];
  const invalid: RosterInvalidEntry[] = [];
  const allErrors: RosterCsvError[] = [];

  for (const draft of drafts) {
    const rowErrors = [...draft.rowErrors];

    if (draft.trimmedQr.length > 0) {
      const conflictingLines = qrOccurrences.get(draft.trimmedQr);
      if (conflictingLines && conflictingLines.length >= 2) {
        rowErrors.push({
          code: "DUPLICATE_QR_VALUE",
          lineNumber: draft.row.lineNumber,
          field: "qr_value",
          qrValue: draft.trimmedQr,
          conflictingLineNumbers: [...conflictingLines],
          message: `Line ${draft.row.lineNumber}: Duplicate qr_value "${draft.trimmedQr}" conflicts with lines ${conflictingLines.join(", ")}.`,
        });
      }
    }

    if (rowErrors.length > 0 || draft.validatedStudent === null) {
      allErrors.push(...rowErrors);
      invalid.push({
        lineNumber: draft.row.lineNumber,
        rawCells: [...draft.row.cells],
        errors: rowErrors,
      });
      continue;
    }

    const student = draft.validatedStudent;
    const existing = existingByQr.get(student.qr_value);

    if (!existing) {
      toInsert.push({
        lineNumber: draft.row.lineNumber,
        student,
      });
      continue;
    }

    const existingName = existing.name.trim();
    const existingSection = existing.section.trim();
    const changedFields: RosterChangedField[] = [];

    if (student.name !== existingName) {
      changedFields.push("name");
    }
    if (student.section !== existingSection) {
      changedFields.push("section");
    }

    if (changedFields.length === 0) {
      unchanged.push({
        lineNumber: draft.row.lineNumber,
        studentId: existing.id,
        student,
      });
    } else {
      toUpdate.push({
        lineNumber: draft.row.lineNumber,
        studentId: existing.id,
        qr_value: student.qr_value,
        name: student.name,
        section: student.section,
        previousName: existingName,
        previousSection: existingSection,
        changedFields,
        update: {
          name: student.name,
          section: student.section,
          qr_value: student.qr_value,
        },
      });
    }
  }

  return {
    headers: parsed.headers,
    previewRows: parsed.previewRows,
    encoding: parsed.encoding ?? "utf-8",
    hadBom: parsed.hadBom ?? false,
    totalNonBlankDataRows: parsed.rows.length,
    newCount: toInsert.length,
    updatedCount: toUpdate.length,
    skipped: unchanged.length + invalid.length,
    toInsert,
    toUpdate,
    unchanged,
    invalid,
    errors: allErrors,
  };
}

export function dryRunRosterCsvImport(
  input: Uint8Array | ArrayBuffer | string,
  mapping: RosterColumnMapping,
  existingRoster: readonly StudentRow[],
): RosterDryRunDiff {
  const parsed: ParsedCsvResult =
    typeof input === "string" ? parseRosterCsvText(input) : parseRosterCsvBytes(input);
  return computeRosterDryRunDiff(parsed, mapping, existingRoster);
}
