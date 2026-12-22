import {
  decodeRosterCsvBytes,
  type DecodedCsvResult,
} from "@/domain/rosterCsv";
import {
  MAX_ITEM_COUNT,
  MIN_ITEM_COUNT,
  type AnswerChoice,
} from "@/services/database.types";

export const ANSWER_KEY_IMPORT_MAX_BYTES = 131_072 as const;

export type AnswerKeyImportErrorCode =
  | "EMPTY_INPUT"
  | "INVALID_FORMAT"
  | "OUT_OF_RANGE"
  | "DUPLICATE_QUESTION";

export interface AnswerKeyImportError {
  readonly code: AnswerKeyImportErrorCode;
  readonly message: string;
  readonly lineNumber?: number;
  readonly questionNumber?: number;
  readonly conflictingLineNumbers?: readonly number[];
}

export interface ParsedAnswerKeyEntry {
  readonly itemNumber: number;
  readonly choice: AnswerChoice;
  readonly lineNumber: number;
}

export interface AnswerKeyImportResult {
  readonly ok: boolean;
  readonly entries: readonly ParsedAnswerKeyEntry[];
  readonly ignoredAboveItemCount: readonly ParsedAnswerKeyEntry[];
  readonly errors: readonly AnswerKeyImportError[];
}

const STRICT_LINE_REGEX = /^(\d+)\.\s*([A-Da-d])$/;

export function decodeAnswerKeyBytes(
  input: Uint8Array | ArrayBuffer,
): DecodedCsvResult {
  return decodeRosterCsvBytes(input);
}

export function generateAnswerKeyTemplate(itemCount: number): string {
  if (
    !Number.isInteger(itemCount) ||
    itemCount < MIN_ITEM_COUNT ||
    itemCount > MAX_ITEM_COUNT
  ) {
    throw new RangeError(
      `Item count must be an integer between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
    );
  }

  const lines: string[] = [];
  for (let i = 1; i <= itemCount; i += 1) {
    lines.push(`${i}. `);
  }
  return `${lines.join("\n")}\n`;
}

export function parseAnswerKeyImport(
  rawText: string,
  itemCount: number,
): AnswerKeyImportResult {
  const effectiveItemCount =
    Number.isInteger(itemCount) &&
    itemCount >= MIN_ITEM_COUNT &&
    itemCount <= MAX_ITEM_COUNT
      ? itemCount
      : MAX_ITEM_COUNT;

  const text = rawText.startsWith("\uFEFF") ? rawText.slice(1) : rawText;
  const lines = text.split(/\r\n|\n|\r/);

  const errors: AnswerKeyImportError[] = [];
  const seenLineByQuestion = new Map<number, number>();
  const collected: ParsedAnswerKeyEntry[] = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNumber = idx + 1;
    const trimmed = lines[idx]!.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const match = STRICT_LINE_REGEX.exec(trimmed);
    if (!match) {
      errors.push({
        code: "INVALID_FORMAT",
        lineNumber,
        message: `Line ${lineNumber}: Invalid format "${trimmed}". Expected "N. A" (choices A–D).`,
      });
      continue;
    }

    const questionNumber = Number(match[1]!);
    const choice = match[2]!.toUpperCase() as AnswerChoice;

    if (
      !Number.isInteger(questionNumber) ||
      questionNumber < MIN_ITEM_COUNT ||
      questionNumber > MAX_ITEM_COUNT
    ) {
      errors.push({
        code: "OUT_OF_RANGE",
        lineNumber,
        questionNumber,
        message: `Line ${lineNumber}: Question number ${questionNumber} must be between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
      });
      continue;
    }

    const firstLine = seenLineByQuestion.get(questionNumber);
    if (firstLine !== undefined) {
      errors.push({
        code: "DUPLICATE_QUESTION",
        lineNumber,
        questionNumber,
        conflictingLineNumbers: [firstLine, lineNumber],
        message: `Line ${lineNumber}: Duplicate question ${questionNumber} (already defined on line ${firstLine}).`,
      });
      continue;
    }

    seenLineByQuestion.set(questionNumber, lineNumber);
    collected.push({
      itemNumber: questionNumber,
      choice,
      lineNumber,
    });
  }

  if (errors.length === 0 && collected.length === 0) {
    return {
      ok: false,
      entries: [],
      ignoredAboveItemCount: [],
      errors: [
        {
          code: "EMPTY_INPUT",
          message:
            'No answers found. Enter or upload lines using the strict "1. A" format.',
        },
      ],
    };
  }

  if (errors.length > 0) {
    return {
      ok: false,
      entries: [],
      ignoredAboveItemCount: [],
      errors,
    };
  }

  const sorted = [...collected].sort((a, b) => a.itemNumber - b.itemNumber);
  const entries: ParsedAnswerKeyEntry[] = [];
  const ignoredAboveItemCount: ParsedAnswerKeyEntry[] = [];

  for (const entry of sorted) {
    if (entry.itemNumber <= effectiveItemCount) {
      entries.push(entry);
    } else {
      ignoredAboveItemCount.push(entry);
    }
  }

  return {
    ok: true,
    entries,
    ignoredAboveItemCount,
    errors: [],
  };
}
