import { formatISTDateTime, formatISTTime } from './time.js'

const enIN = new Intl.NumberFormat('en-IN');
const enIN2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const enIN0 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

// A missing or malformed value must read as "no value", never as ₹NaN or
// ₹0.00; valid zero is still formatted as ₹0.00.
export function money(amount, decimals = 2) {
  if (amount === null || amount === undefined || amount === '') return '–';
  const value = Number(amount);
  if (!Number.isFinite(value)) return '–';
  const formatter = decimals === 0 ? enIN0 : enIN2;
  return '₹' + formatter.format(value);
}
export function pct(value) {
  if (value === null || value === undefined || value === '') return '–';
  const number = Number(value);
  if (!Number.isFinite(number)) return '–';
  const sign = number >= 0 ? '▲' : '▼';
  return `${sign} ${Math.abs(number).toFixed(2)}%`;
}

// Date and time are always rendered in IST; see utils/time.js for parsing.
export function formatDateTime(utcIso) {
  return formatISTDateTime(utcIso)
}

export function formatTime(utcIso) {
  return formatISTTime(utcIso)
}
