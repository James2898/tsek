import { describe, expect, it } from "vitest";
import {
  formatPdfClearedTooltip,
  formatPdfHeaderBanner,
  sanitizeForWinAnsi,
} from "@/domain/pdfExportHelpers";

describe("pdfExportHelpers — WinAnsi sanitization & formatting", () => {
  it("RED-5a: sanitizeForWinAnsi preserves WinAnsi chars and normalizes/replaces non-WinAnsi chars", () => {
    // Preserve valid WinAnsi: Ñ, ñ, accented Latin, middle dot, euro, em-dash
    expect(sanitizeForWinAnsi("Peña, Niño · José — €10")).toBe(
      "Peña, Niño · José — €10",
    );
    // Normalize/replace non-WinAnsi
    expect(sanitizeForWinAnsi("Fee ₱500 · Ālex 田中 🎓")).toBe(
      "Fee PHP500 · Alex ?? ?",
    );
    // Strip control chars, normalize whitespace
    expect(sanitizeForWinAnsi("Line1\r\nLine2\tTab\u0000End")).toBe(
      "Line1 Line2 TabEnd",
    );

    const header = formatPdfHeaderBanner({
      studentName: "Peña, Niño",
      section: "10-A",
      set: "B",
      scoreRaw: 42,
      itemCount: 50,
      scorePct: 84,
    });
    expect(header).toBe("Peña, Niño · 10-A · Set B · 42/50 (84.0%)");

    expect(formatPdfClearedTooltip("2026-12-20T23:59:59Z")).toBe(
      "Sheet photos were cleared on 2026-12-20. CSV export is still available.",
    );
  });
});
