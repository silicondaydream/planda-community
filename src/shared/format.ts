/** Dates (local calendar days as YYYY-MM-DD) and money. */
import { LOCALE } from '../data/locale'

const pad = (n: number) => String(n).padStart(2, '0');

export const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => toISO(new Date());

export function parseISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** Whole days from a to b, immune to DST shifts. */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export function addDays(iso: string, days: number): string {
  const d = parseISO(iso);
  d.setDate(d.getDate() + days);
  return toISO(d);
}

export const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function shortDate(iso: string): string {
  return parseISO(iso).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric' });
}

export function relative(iso: string, today = todayISO()): string {
  const days = daysBetween(today, iso);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days < 0) return `${-days} days ago`;
  return `in ${days} days`;
}

export const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

const fmtCents = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtWhole = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });

/** $1,234 — or $1,234.56 when there are cents. `whole` always rounds. */
export function money(value: number, whole = false): string {
  const v = Number.isFinite(value) ? value : 0;
  const hasCents = Math.round(Math.abs(v) * 100) % 100 !== 0;
  const body = (whole || !hasCents ? fmtWhole : fmtCents).format(Math.abs(v));
  return `${v < 0 ? '−' : ''}$${body}`;
}

export const sum = (values: number[]) => values.reduce((total, v) => total + (Number.isFinite(v) ? v : 0), 0);
export const cents = (value: number) => Math.round(value * 100) / 100;
export const uid = () => crypto.randomUUID().slice(0, 8) + Date.now().toString(36);
