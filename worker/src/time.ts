// Time helpers. Everything is stored and compared in UTC; India Standard Time
// is only used for display, the same split the Python service had.

const IST = "Asia/Kolkata";

const partsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export interface IstParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** YYYY-MM-DD in IST, the key used for the day's opening reading. */
  date: string;
}

export function istParts(now: Date): IstParts {
  const parts = Object.fromEntries(
    partsFormatter.formatToParts(now).map((p) => [p.type, p.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  return {
    year,
    month,
    day,
    // "24" appears at midnight in some locales; normalise it.
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/** "02 Dec 2026, 09:40 AM IST" — the format the Telegram messages use. */
export function formatIst(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const p = istParts(at);
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const hour12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const suffix = p.hour < 12 ? "AM" : "PM";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(p.day)} ${months[p.month - 1]} ${p.year}, ${pad(hour12)}:${pad(p.minute)} ${suffix} IST`;
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function time12(hour: number, minute: number): string {
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  const suffix = hour < 12 ? "AM" : "PM";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hour12)}:${pad(minute)} ${suffix}`;
}

/** "03 Dec 2026" - the Telegram date line. */
export function formatIstDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const p = istParts(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(p.day)} ${MONTHS[p.month - 1]} ${p.year}`;
}

/** "03 Dec, 05:30 AM IST" - the Telegram header timestamp. */
export function formatIstCompact(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const p = istParts(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(p.day)} ${MONTHS[p.month - 1]}, ${time12(p.hour, p.minute)} IST`;
}

/** "05:40 AM IST" - short labels for next update and last price. */
export function formatIstTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const p = istParts(at);
  return `${time12(p.hour, p.minute)} IST`;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** "15:00 IST" - 24-hour clock label for the next-update line. */
export function formatIstClock(at: Date): string {
  const p = istParts(at);
  return `${pad2(p.hour)}:${pad2(p.minute)} IST`;
}

/** "Tue" - short IST weekday, used when the next send is not today. */
export function formatIstDayShort(at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: IST, weekday: "short" }).format(at);
}

/** "9 Dec" - the message header date, without the year. */
export function formatIstShortDate(iso: string | Date): string {
  const at = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(at.getTime())) return "";
  const p = istParts(at);
  return `${p.day} ${MONTHS[p.month - 1]}`;
}

/** UTC instant of the start of the IST day containing `now`, for a daily cap. */
export function istDayStartIso(now: Date): string {
  const p = istParts(now);
  return new Date(Date.UTC(p.year, p.month - 1, p.day) - 5.5 * 3600_000).toISOString();
}

/** "Mon 07 Dec, 04:30 AM IST" - next open. */
export function formatIstWeekday(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const p = istParts(at);
  const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: IST, weekday: "short" }).format(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${weekday} ${pad(p.day)} ${MONTHS[p.month - 1]}, ${time12(p.hour, p.minute)} IST`;
}

/**
 * Start of the delivery slot `now` falls into, aligned to the IST clock.
 * The IST offset is 30 minutes, a multiple of the 10-minute cadence, so UTC
 * minute alignment and IST minute alignment agree for every step we use.
 */
export function slotStart(now: Date, stepMinutes: number): Date {
  const step = stepMinutes * 60_000;
  return new Date(Math.floor(now.getTime() / step) * step);
}

/** Next delivery slot, rounding up so a message never advertises a past time. */
export function nextSlotDate(now: Date, stepMinutes: number): Date {
  const step = stepMinutes * 60_000;
  return new Date(Math.ceil(now.getTime() / step) * step);
}

export function nextSlotLabel(now: Date, stepMinutes: number): string {
  return formatIst(nextSlotDate(now, stepMinutes).toISOString());
}

/** ISO instant for an IST wall-clock hour on the IST calendar day of `now`. */
export function istHourInstant(now: Date, hour: number): Date {
  const p = istParts(now);
  // IST is a fixed +05:30 with no daylight saving, so the offset is constant.
  const utcMs = Date.UTC(p.year, p.month - 1, p.day, hour, 0, 0) - 5.5 * 3600_000;
  return new Date(utcMs);
}

/**
 * Global spot week: Sunday 22:00 UTC through Friday 21:00 UTC, with a daily
 * settlement break from 21:00 to 22:00 UTC. Same rule as the Python service,
 * so the dashboard, the message and the boundary slots agree.
 */
export function marketOpen(now: Date): boolean {
  const weekday = now.getUTCDay(); // 0 = Sunday
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (weekday === 6) return false; // Saturday
  if (weekday === 0) return minutes >= 22 * 60; // Sunday reopens 22:00 UTC
  if (weekday === 5) return minutes < 21 * 60; // Friday closes 21:00 UTC
  return minutes < 21 * 60 || minutes >= 22 * 60;
}

/** True when `now` is exactly the minute a market boundary opens or closes. */
export function marketBoundary(now: Date): "open" | "close" | null {
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (minutes === 22 * 60) return "open";
  if (minutes === 21 * 60) return "close";
  return null;
}
