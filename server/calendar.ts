/**
 * Planda in your phone's calendar: every open appointment with a date, at its time
 * (floating: your calendar's own time zone; an hour long unless it says when it ends)
 * or all day, with its place.
 *
 *   GET /cal/<token>.ics   (public, by secret link)
 *
 * Works only while your data holds that token (`calToken`, set in Settings › Calendar).
 */

import { normalise, type Db } from '../src/app/model'

export const TOKEN = /^[A-Za-z0-9_-]{22}$/

/** Reads the feed's data, or null when the token doesn't match. */
export function calendarData(stored: unknown, token: string): Db | null {
  if (!TOKEN.test(token) || !stored) return null
  const db = normalise(stored)
  return db.calToken && db.calToken === token ? db : null
}

/** iCalendar text: commas, semicolons, backslashes and new lines escaped. */
const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')

/** Lines longer than 75 octets are folded: a CRLF and a space. */
function fold(line: string): string {
  const bytes = new TextEncoder()
  if (bytes.encode(line).length <= 75) return line
  const out: string[] = []
  let cur = ''
  for (const ch of line) {
    if (bytes.encode(cur + ch).length > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ch
    } else cur += ch
  }
  out.push(cur)
  return out.join('\r\n ')
}

const ymd = (iso: string) => iso.replace(/-/g, '')
const nextDay = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
/** "14:30" on a day → 20261124T143000 (floating). */
const at = (iso: string, hhmm: string) => `${ymd(iso)}T${hhmm.replace(':', '')}00`
/** An hour after HH:MM, kept on the same day (23:59 at the latest). */
const hourAfter = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h >= 23 ? '23:59' : `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
const PRIORITY = { 1: 1, 2: 3, 3: 5, 4: 0 } as const

export function buildCalendar(db: Db, origin: string, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const host = new URL(origin).hostname
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Planda//Planda//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Planda',
    'X-WR-CALDESC:Your Planda appointments',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ]
  const projects = new Map(db.projects.map((p) => [p.id, p.name]))
  for (const t of db.tasks) {
    if (!t.due || t.completedAt || t.trashedAt || !t.content.trim()) continue
    const where = projects.get(t.projectId) ?? 'Inbox'
    const link = `${origin}/?open=task:${encodeURIComponent(t.id)}`
    lines.push(
      'BEGIN:VEVENT',
      `UID:${t.id}@${host}`,
      `DTSTAMP:${stamp}`,
      ...(t.time
        ? [`DTSTART:${at(t.due, t.time)}`, `DTEND:${at(t.due, t.end ?? hourAfter(t.time))}`]
        : [`DTSTART;VALUE=DATE:${ymd(t.due)}`, `DTEND;VALUE=DATE:${ymd(nextDay(t.due))}`]),
      `SUMMARY:${text(t.time ? t.content : `☐ ${t.content}`)}`,
      ...(t.place ? [`LOCATION:${text(t.place)}`] : []),
      `DESCRIPTION:${text([where, t.description, link].filter(Boolean).join('\n'))}`,
      `URL:${link}`,
      ...(PRIORITY[t.priority] ? [`PRIORITY:${PRIORITY[t.priority]}`] : []),
      t.time ? 'TRANSP:OPAQUE' : 'TRANSP:TRANSPARENT',
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
