/**
 * Dates are stored as local calendar strings (YYYY-MM-DD), never as timestamps.
 * "Due today" means today where the user is sitting, so every conversion here goes
 * through local getFullYear/getMonth/getDate rather than toISOString(), which would
 * shift the date across the UTC boundary each evening.
 */

import { LOCALE } from '../data/locale'

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

export function toISODate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function todayISO(): string {
  return toISODate(new Date())
}

/** Parses YYYY-MM-DD into a Date at local midnight. */
export function fromISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(iso: string, days: number): string {
  const date = fromISODate(iso)
  date.setDate(date.getDate() + days)
  return toISODate(date)
}

/** Whole days from today to `iso`. Negative means overdue. */
export function daysFromToday(iso: string): number {
  const a = fromISODate(todayISO()).getTime()
  const b = fromISODate(iso).getTime()
  return Math.round((b - a) / 86_400_000)
}

export function isOverdue(iso: string | null): boolean {
  return iso !== null && daysFromToday(iso) < 0
}

export function isDueBy(iso: string | null, throughISO: string): boolean {
  return iso !== null && iso <= throughISO
}

export type DueTone = 'overdue' | 'today' | 'soon' | 'later'

export function formatDue(iso: string): { label: string; tone: DueTone } {
  const delta = daysFromToday(iso)
  const date = fromISODate(iso)

  if (delta < 0) {
    const label =
      delta === -1
        ? 'Yesterday'
        : delta > -7
          ? `${DAY_NAMES[date.getDay()].slice(0, 3)} ${Math.abs(delta)}d ago`
          : shortDate(date)
    return { label, tone: 'overdue' }
  }
  if (delta === 0) return { label: 'Today', tone: 'today' }
  if (delta === 1) return { label: 'Tomorrow', tone: 'soon' }
  if (delta < 7) return { label: DAY_NAMES[date.getDay()], tone: 'soon' }
  return { label: shortDate(date), tone: 'later' }
}

function shortDate(date: Date): string {
  const sameYear = date.getFullYear() === new Date().getFullYear()
  const base = `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}`
  return sameYear ? base : `${base}, ${date.getFullYear()}`
}

/** Header for a day group in Upcoming: "Today · Mon, Jul 28". */
export function formatDayHeader(iso: string): string {
  const delta = daysFromToday(iso)
  const date = fromISODate(iso)
  const stamp = `${DAY_NAMES[date.getDay()].slice(0, 3)}, ${MONTH_NAMES[date.getMonth()]} ${date.getDate()}`
  if (delta === 0) return `Today · ${stamp}`
  if (delta === 1) return `Tomorrow · ${stamp}`
  return stamp
}

export function longDate(iso: string): string {
  const date = fromISODate(iso)
  return `${DAY_NAMES[date.getDay()]}, ${MONTH_NAMES[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`
}

/** "in 31h" / "in 12m" — used for the trash auto-delete countdown. */
export function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return 'any moment'
  const mins = Math.round(msRemaining / 60_000)
  if (mins < 60) return `in ${mins}m`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `in ${hours}h`
  return `in ${Math.round(hours / 24)}d`
}

/** "2 hours ago" — used for trashed-at stamps. */
export function timeAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days}d ago`
}

/** "14:30" → "2:30 PM" (US English, LOCALE). */
export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' })
}

/** An appointment's time: "2:30 PM", or "2:30 – 3:30 PM" with an end. */
export function formatTimeRange(time: string, end?: string): string {
  if (!end) return formatTime(time)
  const a = formatTime(time)
  const b = formatTime(end)
  // The same half of the day: say AM/PM once.
  const ap = (x: string) => x.slice(-2)
  return ap(a) === ap(b) ? `${a.slice(0, -3)} – ${b}` : `${a} – ${b}`
}
