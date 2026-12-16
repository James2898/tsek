const TIMESTAMPTZ_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|z|([+-])(\d{2})(?::?(\d{2}))?)$/;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseUtcTimestamp(input: string): Date {
  if (typeof input !== "string") {
    throw new RangeError("Timestamp must be a string with an explicit timezone offset.");
  }

  const trimmed = input.trim();
  const match = TIMESTAMPTZ_REGEX.exec(trimmed);
  if (!match) {
    throw new RangeError(
      `Invalid timestamptz string "${trimmed}": expected ISO-8601 date-time with explicit UTC or offset.`,
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fractionRaw = match[7] ?? "";
  const tzPart = match[8];
  const tzSign = match[9];
  const tzHoursStr = match[10];
  const tzMinutesStr = match[11];

  if (month < 1 || month > 12) {
    throw new RangeError(`Invalid month in timestamp: "${trimmed}".`);
  }
  if (day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError(`Invalid calendar date in timestamp: "${trimmed}".`);
  }
  if (hour > 23 || minute > 59 || second > 59) {
    throw new RangeError(`Invalid time component in timestamp: "${trimmed}".`);
  }

  let normalizedTz = "Z";
  if (tzPart !== "Z" && tzPart !== "z") {
    const tzHours = Number(tzHoursStr);
    const tzMinutes = tzMinutesStr ? Number(tzMinutesStr) : 0;
    if (tzHours > 23 || tzMinutes > 59) {
      throw new RangeError(`Invalid timezone offset in timestamp: "${trimmed}".`);
    }
    normalizedTz = `${tzSign}${pad2(tzHours)}:${pad2(tzMinutes)}`;
  }

  // Truncate Postgres microsecond precision cleanly to milliseconds for deterministic JS Date parsing.
  const msFraction = fractionRaw ? `.${fractionRaw.slice(0, 3).padEnd(3, "0")}` : "";
  const normalizedIso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${msFraction}${normalizedTz}`;

  const parsedMs = Date.parse(normalizedIso);
  if (Number.isNaN(parsedMs)) {
    throw new RangeError(`Unable to parse timestamp: "${trimmed}".`);
  }

  return new Date(parsedMs);
}

export function isValidUtcTimestamp(input: unknown): input is string {
  if (typeof input !== "string") {
    return false;
  }
  try {
    parseUtcTimestamp(input);
    return true;
  } catch {
    return false;
  }
}

export function toUtcEpochMs(input: string | Date): number {
  if (input instanceof Date) {
    const ms = input.getTime();
    if (Number.isNaN(ms)) {
      throw new RangeError("Invalid Date instance.");
    }
    return ms;
  }
  return parseUtcTimestamp(input).getTime();
}

export function toUtcIsoString(input: string | Date): string {
  return new Date(toUtcEpochMs(input)).toISOString();
}

export function toUtcDateKey(input: string | Date): string {
  const date = new Date(toUtcEpochMs(input));
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = pad2(date.getUTCMonth() + 1);
  const day = pad2(date.getUTCDate());
  return `${year}-${month}-${day}`;
}

export function compareUtcTimestamps(a: string | Date, b: string | Date): -1 | 0 | 1 {
  const aMs = toUtcEpochMs(a);
  const bMs = toUtcEpochMs(b);
  if (aMs < bMs) return -1;
  if (aMs > bMs) return 1;
  return 0;
}
