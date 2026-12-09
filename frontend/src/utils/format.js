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
export function formatDate(utcIso) {
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

export function formatDateTime(utcIso) {
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
    hour12: false,
  });
}

export function formatTime(utcIso) {
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
    hour12: false,
  });
}
