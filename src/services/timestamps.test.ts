import { describe, expect, it } from "vitest";
import {
  compareUtcTimestamps,
  isValidUtcTimestamp,
  parseUtcTimestamp,
  toUtcDateKey,
  toUtcEpochMs,
  toUtcIsoString,
} from "@/services/timestamps";

describe("timestamps — strict UTC timestamptz utilities", () => {
  it("normalizes offset timestamps across midnight strictly in UTC", () => {
    expect(toUtcDateKey("2026-12-16T00:30:00+08:00")).toBe("2026-12-15");
    expect(toUtcDateKey("2026-12-15T23:30:00-05:00")).toBe("2026-12-16");
    expect(toUtcIsoString("2026-12-15 16:30:00+00")).toBe("2026-12-15T16:30:00.000Z");
    expect(toUtcIsoString("2026-12-15 16:30:00.123456+00")).toBe("2026-12-15T16:30:00.123Z");
    expect(toUtcIsoString("2026-12-16T00:30:00+0800")).toBe("2026-12-15T16:30:00.000Z");
  });

  it("compares UTC timestamps accurately across differing offsets", () => {
    expect(compareUtcTimestamps("2026-12-16T00:30:00+08:00", "2026-12-15T16:30:00Z")).toBe(0);
    expect(compareUtcTimestamps("2026-12-15T16:29:59Z", "2026-12-15T16:30:00Z")).toBe(-1);
    expect(compareUtcTimestamps("2026-12-15T16:30:01Z", "2026-12-15T16:30:00Z")).toBe(1);
    expect(toUtcEpochMs("2026-12-16T00:30:00+08:00")).toBe(toUtcEpochMs("2026-12-15T16:30:00Z"));
  });

  it("accepts Date instances and rejects invalid Date instances", () => {
    const d = new Date("2026-12-15T16:30:00.000Z");
    expect(toUtcDateKey(d)).toBe("2026-12-15");
    expect(toUtcIsoString(d)).toBe("2026-12-15T16:30:00.000Z");
    expect(() => toUtcEpochMs(new Date("invalid"))).toThrow(RangeError);
  });

  it("rejects timezone-naive strings and invalid calendar dates with RangeError", () => {
    const invalidInputs = [
      "",
      "   ",
      "2026-12-15T16:30:00",
      "2026-12-15 16:30:00",
      "2026-12-15",
      "2026-02-30T00:00:00Z",
      "2026-13-01T00:00:00Z",
      "2026-12-15T25:00:00Z",
      "2026-12-15T16:30:00+25:00",
      "not-a-timestamp",
    ];

    for (const input of invalidInputs) {
      expect(isValidUtcTimestamp(input)).toBe(false);
      expect(() => parseUtcTimestamp(input)).toThrow(RangeError);
    }

    expect(isValidUtcTimestamp(null)).toBe(false);
    expect(isValidUtcTimestamp(1234567890)).toBe(false);
  });
});
