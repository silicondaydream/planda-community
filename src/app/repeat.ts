import { repeatParts, type Repeat } from './model'
import { addDays, fromISODate, toISODate, todayISO } from './dates'

/** The same day `n` months on (the 31st becomes the month's last day). */
function addMonths(iso: string, n: number): string {
  const d = fromISODate(iso)
  const want = d.getDate()
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1)
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(want, last))
  return toISODate(target)
}

/**
 * The next date a repeating task comes due, after it's finished. Counted from its due
 * date when it has one (so a missed day doesn't stack up), never earlier than tomorrow;
 * an "after done" repeat counts from today, the day it was finished.
 */
export function nextDue(repeat: Repeat, due: string | null, today = todayISO()): string {
  const { n, unit, after } = repeatParts(repeat)
  const step = (iso: string): string => {
    if (unit === 'd') return addDays(iso, n)
    if (unit === 'w') return addDays(iso, 7 * n)
    if (unit === 'm') return addMonths(iso, n)
    let next = addDays(iso, 1)
    while ([0, 6].includes(fromISODate(next).getDay())) next = addDays(next, 1)
    return next
  }
  if (after) return step(today)
  const from = due && due >= today ? due : today
  let next = step(from)
  while (next <= today) next = step(next)
  return next
}
