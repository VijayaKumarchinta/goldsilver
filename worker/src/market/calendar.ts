// Trading calendar for international gold/silver spot.
//
// gold-api.com does not publish trading hours, so this is the standard CME
// weekly pattern expressed in America/New_York (daylight saving handled by the
// IANA zone): the week opens Sunday 18:00 ET, runs to Friday 17:00 ET, and
// halts for one hour at 17:00 ET Monday-Thursday. The holiday list is editable
// (`MARKET_HOLIDAYS`) because the assumption must be checked against the CME
// calendar before release.
//
// The calendar answers two separate questions that must never be conflated:
//   * market state  - OPEN / CLOSED / BREAK (schedule)
//   * feed state    - LIVE / STALE / UNAVAILABLE (data freshness, elsewhere)

const ET = "America/New_York";

export type MarketStatus = "OPEN" | "CLOSED" | "BREAK";
export type ClosedReason = "WEEKEND" | "BREAK" | "HOLIDAY" | null;
export type FeedStatus = "LIVE" | "STALE" | "UNAVAILABLE";

export interface MarketState {
  status: MarketStatus;
  closed_reason: ClosedReason;
  /** Next open in UTC, or null while the market is OPEN. */
  next_open_at: string | null;
  /**
   * Start of the current closure in UTC, used as the once-per-closure slot key.
   * Null while the market is OPEN.
   */
  closed_since: string | null;
}

interface EtParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 = Sunday ... 6 = Saturday. */
  weekday: number;
  /** YYYY-MM-DD on the New York calendar. */
  date: string;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const etFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: ET,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  weekday: "short",
  hour12: false,
});

export function etParts(now: Date): EtParts {
  const parts = Object.fromEntries(
    etFormatter.formatToParts(now).map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/** UTC instant for a New York wall-clock time. New York highs are never in a
 *  DST transition, so a two-step offset correction is exact here. */
function etInstant(year: number, month: number, day: number, hour: number, minute = 0): Date {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  for (let i = 0; i < 3; i += 1) {
    const p = etParts(new Date(guess));
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const delta = target - asUtc;
    if (delta === 0) break;
    guess += delta;
  }
  return new Date(guess);
}

function addDays(date: { year: number; month: number; day: number }, days: number) {
  const at = new Date(Date.UTC(date.year, date.month - 1, date.day));
  at.setUTCDate(at.getUTCDate() + days);
  return {
    year: at.getUTCFullYear(),
    month: at.getUTCMonth() + 1,
    day: at.getUTCDate(),
    weekday: at.getUTCDay(),
  };
}

function dateKey(date: { year: number; month: number; day: number }): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.year}-${pad(date.month)}-${pad(date.day)}`;
}

/**
 * Editable holiday list, New York calendar dates (YYYY-MM-DD). A listed day is
 * treated as fully closed. Replace or extend it with `MARKET_HOLIDAYS`.
 */
export const DEFAULT_HOLIDAYS: readonly string[] = [
  // 2026
  "2026-01-01", // New Year's Day
  "2026-01-19", // Martin Luther King Jr. Day
  "2026-02-16", // Presidents' Day
  "2026-04-03", // Good Friday
  "2026-05-25", // Memorial Day
  "2026-06-19", // Juneteenth
  "2026-07-03", // Independence Day (observed)
  "2026-09-07", // Labor Day
  "2026-11-26", // Thanksgiving
  "2026-12-25", // Christmas Day
  // 2027
  "2027-01-01",
  "2027-01-18",
  "2027-02-15",
  "2027-03-26",
  "2027-05-31",
  "2027-06-18",
  "2027-07-05",
  "2027-09-06",
  "2027-11-25",
  "2027-12-24",
];

export function parseHolidays(value: string | undefined | null): string[] {
  if (value === undefined || value === null || value.trim() === "") return [...DEFAULT_HOLIDAYS];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item));
}

function holidaySet(holidays: readonly string[]): Set<string> {
  return new Set(holidays);
}

function stateAt(now: Date, holidays: Set<string>): { status: MarketStatus; reason: ClosedReason } {
  const p = etParts(now);
  if (holidays.has(p.date)) return { status: "CLOSED", reason: "HOLIDAY" };

  const minutes = p.hour * 60 + p.minute;
  if (p.weekday === 6) return { status: "CLOSED", reason: "WEEKEND" };
  if (p.weekday === 0) {
    return minutes >= 18 * 60
      ? { status: "OPEN", reason: null }
      : { status: "CLOSED", reason: "WEEKEND" };
  }
  if (p.weekday === 5) {
    return minutes < 17 * 60
      ? { status: "OPEN", reason: null }
      : { status: "CLOSED", reason: "WEEKEND" };
  }
  // Monday-Thursday: one-hour daily settlement break at 17:00 ET.
  return minutes >= 17 * 60 && minutes < 18 * 60
    ? { status: "BREAK", reason: "BREAK" }
    : { status: "OPEN", reason: null };
}

/**
 * Next Sunday 18:00 ET week open, or the next 18:00 ET Monday-Thursday reopen
 * after a break or holiday. Scanning wall-clock opens is simpler and safer than
 * adding durations across a DST change.
 */
function nextOpenAt(now: Date, holidays: Set<string>): Date | null {
  const today = etParts(now);
  for (let offset = 0; offset <= 14; offset += 1) {
    const day = addDays(today, offset);
    if (holidays.has(dateKey(day))) continue;
    // Sunday opens the week; Monday-Thursday reopen after the daily break.
    if (day.weekday !== 0 && !(day.weekday >= 1 && day.weekday <= 4)) continue;
    const candidate = etInstant(day.year, day.month, day.day, 18, 0);
    if (candidate.getTime() > now.getTime()) return candidate;
  }
  return null;
}

/** Walk back to the last instant the market was closed; 15-minute granularity
 *  is enough because every boundary in the calendar is on the hour. */
function openedSince(now: Date, holidays: Set<string>): Date {
  const stepMs = 15 * 60_000;
  let cursor = now.getTime();
  for (let i = 0; i < (14 * 24 * 4); i += 1) {
    cursor -= stepMs;
    if (stateAt(new Date(cursor), holidays).status !== "OPEN") {
      // `cursor` is the last closed sample; the session began at the next step.
      return new Date(Math.ceil((cursor + stepMs) / 60_000) * 60_000);
    }
  }
  return new Date(now.getTime() - 14 * 24 * 3600_000);
}

/** Walk back to the last instant the market was open; 15-minute granularity is
 *  enough because every boundary in the calendar is on the hour. */
function closedSince(now: Date, holidays: Set<string>): Date {
  const stepMs = 15 * 60_000;
  let cursor = now.getTime();
  for (let i = 0; i < (14 * 24 * 4); i += 1) {
    cursor -= stepMs;
    if (stateAt(new Date(cursor), holidays).status === "OPEN") {
      // `cursor` is the last open sample; the closure began at the next step.
      return new Date(Math.ceil((cursor + stepMs) / 60_000) * 60_000);
    }
  }
  return new Date(now.getTime() - 14 * 24 * 3600_000);
}

export function marketState(
  now: Date = new Date(),
  holidays: readonly string[] = DEFAULT_HOLIDAYS,
): MarketState {
  const set = holidaySet(holidays);
  const { status, reason } = stateAt(now, set);
  if (status === "OPEN") {
    return { status, closed_reason: null, next_open_at: null, closed_since: null };
  }
  const next = nextOpenAt(now, set);
  return {
    status,
    closed_reason: reason,
    next_open_at: next ? next.toISOString() : null,
    closed_since: closedSince(now, set).toISOString(),
  };
}

/** True while the schedule says the market can trade. */
export function marketOpen(now: Date, holidays: readonly string[] = DEFAULT_HOLIDAYS): boolean {
  return marketState(now, holidays).status === "OPEN";
}

/**
 * Start of the current open session in UTC, or null while the market is not
 * OPEN. Used as the once-per-session slot key for the open notice, so that
 * notice depends on the calendar rather than on a tick observing the
transition. Kept out of MarketState so the public snapshot payload is unchanged.
 */
export function openSessionStart(
  now: Date = new Date(),
  holidays: readonly string[] = DEFAULT_HOLIDAYS,
): string | null {
  const set = holidaySet(holidays);
  if (stateAt(now, set).status !== "OPEN") return null;
  return openedSince(now, set).toISOString();
}

/**
 * Next scheduled check: the next interval boundary while open, otherwise the
 * first boundary at or after the next open. This is a check, not a promise to
 * send - delivery still requires a price change.
 */
export function nextUpdateAt(
  now: Date,
  intervalMinutes: number,
  state: MarketState,
): string {
  const step = Math.max(1, intervalMinutes) * 60_000;
  const nextBoundary = Math.ceil(now.getTime() / step) * step;
  if (state.status === "OPEN") return new Date(nextBoundary).toISOString();
  const openMs = state.next_open_at ? Date.parse(state.next_open_at) : nextBoundary;
  const base = Math.max(nextBoundary, Number.isFinite(openMs) ? openMs : nextBoundary);
  return new Date(Math.ceil(base / step) * step).toISOString();
}
