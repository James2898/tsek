import { describe, expect, it } from "vitest";
import {
  decodeAnswerKeyBytes,
  generateAnswerKeyTemplate,
  parseAnswerKeyImport,
} from "@/domain/answerKeyImport";

describe("AC-24 / RED #9: Strict-Template Answer Key Import domain parser & template generator", () => {
  it("generates a 40-item template with numbered lines 1. through 40.", () => {
    const template = generateAnswerKeyTemplate(40);
    const lines = template.split("\n");
    // Trailing newline produces 41 segments, last empty
    expect(lines).toHaveLength(41);
    expect(lines[0]).toBe("1. ");
    expect(lines[1]).toBe("2. ");
    expect(lines[39]).toBe("40. ");
    expect(lines[40]).toBe("");
  });

  it("throws RangeError when generateAnswerKeyTemplate receives itemCount outside 1..60", () => {
    expect(() => generateAnswerKeyTemplate(0)).toThrow(RangeError);
    expect(() => generateAnswerKeyTemplate(61)).toThrow(RangeError);
    expect(() => generateAnswerKeyTemplate(10.5)).toThrow(RangeError);
  });

  it("parses valid strict-template lines, normalizes lowercase choices, ignores blank lines, and allows partial fills", () => {
    const raw = "\uFEFF\n1. A\n2. b\n\n  5.   c  \r\n10. d\r\n";
    const result = parseAnswerKeyImport(raw, 40);

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.ignoredAboveItemCount).toEqual([]);
    expect(result.entries).toEqual([
      { itemNumber: 1, choice: "A", lineNumber: 2 },
      { itemNumber: 2, choice: "B", lineNumber: 3 },
      { itemNumber: 5, choice: "C", lineNumber: 5 },
      { itemNumber: 10, choice: "D", lineNumber: 6 },
    ]);
  });

  it("rejects invalid format, choices outside A-D, CSV commas, missing dot, and extra trailing text with 1-based line numbers", () => {
    const raw = [
      "1. A",
      "2. E",
      "3, B",
      "4 C",
      "5. D extra",
    ].join("\n");

    const result = parseAnswerKeyImport(raw, 60);

    expect(result.ok).toBe(false);
    expect(result.entries).toEqual([]);
    expect(result.errors).toHaveLength(4);
    expect(result.errors.map((e) => e.lineNumber)).toEqual([2, 3, 4, 5]);
    expect(result.errors.every((e) => e.code === "INVALID_FORMAT")).toBe(true);
    expect(result.errors[0]?.message).toMatch(/line 2/i);
    expect(result.errors[1]?.message).toMatch(/line 3/i);
  });

  it("rejects duplicate question numbers citing both 1-based line numbers", () => {
    const raw = ["1. A", "2. B", "1. C"].join("\n");
    const result = parseAnswerKeyImport(raw, 60);

    expect(result.ok).toBe(false);
    expect(result.entries).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.code).toBe("DUPLICATE_QUESTION");
    expect(result.errors[0]?.questionNumber).toBe(1);
    expect(result.errors[0]?.conflictingLineNumbers).toEqual([1, 3]);
    expect(result.errors[0]?.message).toMatch(/line 1/i);
    expect(result.errors[0]?.message).toMatch(/line 3/i);
  });

  it("rejects question numbers < 1 or > 60 with 1-based line numbers", () => {
    const raw = ["0. A", "1. B", "61. C"].join("\n");
    const result = parseAnswerKeyImport(raw, 60);

    expect(result.ok).toBe(false);
    expect(result.entries).toEqual([]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]?.code).toBe("OUT_OF_RANGE");
    expect(result.errors[0]?.lineNumber).toBe(1);
    expect(result.errors[1]?.code).toBe("OUT_OF_RANGE");
    expect(result.errors[1]?.lineNumber).toBe(3);
  });

  it("returns EMPTY_INPUT error on blank or whitespace-only input", () => {
    const result = parseAnswerKeyImport("   \n\r\n  ", 60);

    expect(result.ok).toBe(false);
    expect(result.entries).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.code).toBe("EMPTY_INPUT");
  });

  it("slices valid entries > itemCount (<= 60) into ignoredAboveItemCount without failing", () => {
    const raw = ["1. A", "40. B", "41. C", "60. D"].join("\n");
    const result = parseAnswerKeyImport(raw, 40);

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.entries).toEqual([
      { itemNumber: 1, choice: "A", lineNumber: 1 },
      { itemNumber: 40, choice: "B", lineNumber: 2 },
    ]);
    expect(result.ignoredAboveItemCount).toEqual([
      { itemNumber: 41, choice: "C", lineNumber: 3 },
      { itemNumber: 60, choice: "D", lineNumber: 4 },
    ]);
  });

  it("decodes UTF-8 BOM and ArrayBuffer bytes cleanly via decodeAnswerKeyBytes", () => {
    const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x31, 0x2e, 0x20, 0x41]);
    const decoded = decodeAnswerKeyBytes(utf8Bom);
    expect(decoded.text).toBe("1. A");
    expect(decoded.encoding).toBe("utf-8");
    expect(decoded.hadBom).toBe(true);

    const decodedBuf = decodeAnswerKeyBytes(utf8Bom.buffer);
    expect(decodedBuf.text).toBe("1. A");
  });
});
