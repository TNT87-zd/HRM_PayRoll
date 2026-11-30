const vnd = new Intl.NumberFormat('vi-VN');

export function formatVND(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${vnd.format(Math.round(value))} ₫`;
}

export function formatMillions(value: number) {
  return `${(value / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`;
}

export function formatDate(iso: string | null | undefined) {
  if (!iso) return '—';
  const clean = iso.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatTimeVN(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(d);
}

export function formatDateTimeVN(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(d);
}

export function currentMonthVN(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '11';
  return `${y}-${m}`;
}

export function todayISOVN(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(now);
}

export function initials(name: string) {
  const withoutParens = name.replace(/\([^)]*\)/g, ' ');
  const tokens = withoutParens
    .split(/[\s._\-–—/]+/)
    .map((part) => part.replace(/[^a-zA-Z0-9À-ỹ]/g, ''))
    .filter(Boolean);
  if (tokens.length === 0) return '5T';
  if (tokens.length === 1) return tokens[0].slice(0, 2).toUpperCase();
  return ((tokens[tokens.length - 2]?.[0] ?? '') + (tokens[tokens.length - 1]?.[0] ?? '')).toUpperCase();
}
