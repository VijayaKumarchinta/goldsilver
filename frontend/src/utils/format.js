const enIN = new Intl.NumberFormat('en-IN');
const enIN2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const enIN0 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

export function money(amount, decimals = 2) {
  const formatter = decimals === 0 ? enIN0 : enIN2;
  return '₹' + formatter.format(amount);
}
export function pct(value) {
  const sign = value >= 0 ? '▲' : '▼';
  return `${sign} ${Math.abs(value).toFixed(2)}%`;
}
export function formatDate(utcIso) {
  const d = new Date(utcIso);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

export function formatDateTime(utcIso) {
  const d = new Date(utcIso);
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
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
    hour12: false,
  });
}
