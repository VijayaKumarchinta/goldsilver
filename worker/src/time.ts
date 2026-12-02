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
