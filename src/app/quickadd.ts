import { makeRepeat, repeatLabel, type Priority, type Project, type Repeat, type RepeatUnit } from './model'
import { addDays, formatTimeRange, todayISO, toISODate, fromISODate } from './dates'

/**
 * Parses Todoist-style inline syntax out of a quick-add string:
 *
 *   "Pay rent tomorrow p1 #home"  →  content "Pay rent", due tomorrow, P1, project home
 *
 * Anything recognized is reported back as a chip so the UI can show what it took
 * before you commit — parsing should never be a surprise.
 */

export interface Chip {
  kind: 'due' | 'priority' | 'project' | 'repeat' | 'time'
  label: string
}

export interface ParsedQuickAdd {
  content: string
  due: string | null
  priority: Priority
  projectId: string | null
  /** "every monday", "every 3 days after done", "every 1st of the month"… */
  repeat: Repeat | null
  /** An appointment's time ("3pm", "at 9:30", "10-11am", "14:00-15:30"), HH:MM, and its end. */
  time: string | null
  end: string | null
  chips: Chip[]
}

/** The day the words are read from: the person's own (an agent passes it), or this device's. */
let base: string | null = null
const TODAY = () => base ?? todayISO()

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
}

const MONTH_ALT = Object.keys(MONTHS).join('|')
const WEEKDAY_ALT = Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join('|')

type DateRule = { re: RegExp; resolve: (m: RegExpExecArray) => string | null }

// Ordered longest-intent-first so "next week" wins over a bare weekday match.
const DATE_RULES: DateRule[] = [
  { re: /\btoday\b|\btod\b/i, resolve: () => TODAY() },
  { re: /\btomorrow\b|\btmrw?\b|\btom\b/i, resolve: () => addDays(TODAY(), 1) },
  { re: /\byesterday\b/i, resolve: () => addDays(TODAY(), -1) },
  { re: /\bnext week\b/i, resolve: () => addDays(TODAY(), 7) },
  { re: /\bnext month\b/i, resolve: () => addDays(TODAY(), 30) },
  { re: /\bin (\d{1,3}) ?(?:d|days?)\b/i, resolve: (m) => addDays(TODAY(), Number(m[1])) },
  { re: /\bin (\d{1,2}) ?(?:w|weeks?)\b/i, resolve: (m) => addDays(TODAY(), Number(m[1]) * 7) },
  { re: /\b(\d{4})-(\d{2})-(\d{2})\b/, resolve: (m) => `${m[1]}-${m[2]}-${m[3]}` },
  {
    // Day-then-month: "27 jul", "3 aug"
    re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (${MONTH_ALT})\\b`, 'i'),
    resolve: (m) => monthDay(MONTHS[m[2].toLowerCase()], Number(m[1])),
  },
  {
    // Month-then-day: "jul 27"
    re: new RegExp(`\\b(${MONTH_ALT}) (\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i'),
    resolve: (m) => monthDay(MONTHS[m[1].toLowerCase()], Number(m[2])),
  },
  {
    // Numeric month/day, US order to match the keyboard habit of the one user here.
    re: /\b(\d{1,2})\/(\d{1,2})\b/,
    resolve: (m) => monthDay(Number(m[1]) - 1, Number(m[2])),
  },
  {
    re: new RegExp(`\\b(next )?(${WEEKDAY_ALT})\\b`, 'i'),
    resolve: (m) => weekday(WEEKDAYS[m[2].toLowerCase()], Boolean(m[1])),
  },
]

/** Resolves a month/day pair to the next such date that has not already passed. */
function monthDay(month: number, day: number): string | null {
  if (Number.isNaN(month) || month < 0 || month > 11 || day < 1 || day > 31) return null
  const now = fromISODate(TODAY())
  let candidate = new Date(now.getFullYear(), month, day)
  if (candidate.getMonth() !== month) return null // e.g. 31 Feb
  if (toISODate(candidate) < TODAY()) {
    candidate = new Date(now.getFullYear() + 1, month, day)
  }
  return toISODate(candidate)
}

/** Bare "mon" resolves to today if today is Monday; "next mon" always skips ahead. */
function weekday(target: number, forceNext: boolean): string {
  const today = fromISODate(TODAY())
  let delta = (target - today.getDay() + 7) % 7
  if (forceNext && delta === 0) delta = 7
  return addDays(TODAY(), delta)
}

const UNIT: Record<string, RepeatUnit> = { day: 'd', days: 'd', week: 'w', weeks: 'w', month: 'm', months: 'm' }
const AFTER = '(?: after (?:it\'?s )?(?:done|finished|completion|completing|i finish))'

/**
 * Repeats, said the way you'd say them. Some also set the first due date ("every
 * monday" is due next Monday; "every 15th" on the next 15th).
 */
function parseRepeat(text: string): { repeat: Repeat; due: string | null; at: number; end: number } | null {
  const rules: { re: RegExp; make: (m: RegExpExecArray) => { repeat: Repeat; due: string | null } | null }[] = [
    { re: new RegExp(`\\bevery (\\d{1,3}) (days?|weeks?|months?)(${AFTER})?\\b`, 'i'), make: (m) => ({ repeat: makeRepeat(Number(m[1]), UNIT[m[2].toLowerCase()], Boolean(m[3])), due: null }) },
    { re: new RegExp(`\\b(\\d{1,3}) (days?|weeks?|months?)${AFTER}\\b`, 'i'), make: (m) => ({ repeat: makeRepeat(Number(m[1]), UNIT[m[2].toLowerCase()], true), due: null }) },
    { re: /\bevery other (day|week|month)\b/i, make: (m) => ({ repeat: makeRepeat(2, UNIT[m[1].toLowerCase()], false), due: null }) },
    { re: /\bevery ?(?:week ?day|weekday)s?\b/i, make: () => ({ repeat: 'weekdays', due: null }) },
    { re: new RegExp(`\\bevery (day|week|month)(${AFTER})?\\b`, 'i'), make: (m) => ({ repeat: makeRepeat(1, UNIT[m[1].toLowerCase()], Boolean(m[2])), due: null }) },
    { re: new RegExp(`\\bevery (${WEEKDAY_ALT})\\b`, 'i'), make: (m) => ({ repeat: 'weekly', due: weekday(WEEKDAYS[m[1].toLowerCase()], false) }) },
    {
      re: /\bevery (\d{1,2})(?:st|nd|rd|th)?(?: of (?:the|each|every) month)?\b/i,
      make: (m) => {
        const day = Number(m[1])
        if (day < 1 || day > 31) return null
        const now = fromISODate(TODAY())
        let d = new Date(now.getFullYear(), now.getMonth(), day)
        if (d.getMonth() !== now.getMonth() || toISODate(d) < TODAY()) d = new Date(now.getFullYear(), now.getMonth() + 1, Math.min(day, new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate()))
        return { repeat: 'monthly', due: toISODate(d) }
      },
    },
  ]
  for (const r of rules) {
    const m = r.re.exec(text)
    if (!m) continue
    const made = r.make(m)
    if (made) return { ...made, at: m.index, end: m.index + m[0].length }
  }
  return null
}

const pad = (n: number) => String(n).padStart(2, '0')
/** An hour, minutes and am/pm (if said) as HH:MM; null if it isn't a time. */
function clock(h: number, m: number, ap: string | undefined): string | null {
  if (m > 59) return null
  if (ap) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (/^p/i.test(ap) ? 12 : 0)
  } else if (h > 23) return null
  return `${pad(h)}:${pad(m)}`
}

/**
 * A time, the way you'd type it: "3pm", "at 9:30", "9:30am", "14:00", "noon", or a
 * range ("10-11am", "3pm-4:30pm", "14:00–15:30"). A bare number ("3") isn't a time:
 * it needs am/pm or minutes.
 */
export function parseTime(text: string): { time: string; end: string | null; at: number; end_: number } | null {
  const range = /(?:^|\s)(?:at |from )?(\d{1,2})(?::(\d{2}))?\s*(am?|pm?)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am?|pm?)?(?=\s|$|[,.;!?])/i.exec(text)
  if (range && (range[3] || range[6] || range[2] || range[5])) {
    // "10-11am": the am/pm said once counts for both (unless that would end before it starts).
    const endAp = range[6] ?? range[3]
    let startAp = range[3] ?? range[6]
    const end = clock(Number(range[4]), Number(range[5] ?? 0), endAp)
    let start = clock(Number(range[1]), Number(range[2] ?? 0), startAp)
    if (start && end && start >= end && !range[3] && endAp && /^p/i.test(endAp)) {
      startAp = 'am'
      start = clock(Number(range[1]), Number(range[2] ?? 0), startAp)
    }
    if (start && end && end > start) {
      const lead = range[0].length - range[0].trimStart().length
      return { time: start, end, at: range.index + lead, end_: range.index + range[0].length }
    }
  }
  const words = /(?:^|\s)(?:at )?(noon|midday|midnight)(?=\s|$|[,.;!?])/i.exec(text)
  if (words) {
    const lead = words[0].length - words[0].trimStart().length
    return { time: /midnight/i.test(words[1]) ? '00:00' : '12:00', end: null, at: words.index + lead, end_: words.index + words[0].length }
  }
  const one = /(?:^|\s)(?:at )?(\d{1,2})(?::(\d{2}))?\s*(am?|pm?)?(?=\s|$|[,.;!?])/gi
  for (let m = one.exec(text); m; m = one.exec(text)) {
    // A bare number is a number ("buy 3 apples"), unless it's "at 3".
    if (!m[2] && !m[3] && !/^\s*at /i.test(m[0])) continue
    const time = clock(Number(m[1]), Number(m[2] ?? 0), m[3] ?? (m[2] ? undefined : Number(m[1]) < 8 ? 'pm' : Number(m[1]) <= 12 ? 'am' : undefined))
    if (!time) continue
    const lead = m[0].length - m[0].trimStart().length
    return { time, end: null, at: m.index + lead, end_: m.index + m[0].length }
  }
  return null
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function parseQuickAdd(input: string, projects: Project[], today?: string): ParsedQuickAdd {
  base = today ?? null
  try {
    return parse(input, projects)
  } finally {
    base = null
  }
}

function parse(input: string, projects: Project[]): ParsedQuickAdd {
  let text = input
  const chips: Chip[] = []
  let due: string | null = null
  let priority: Priority = 4
  let projectId: string | null = null

  // Each match is cut from the string as it is consumed, so a later rule can't
  // re-match text that has already been claimed.
  const cut = (start: number, end: number) => {
    text = (text.slice(0, start) + ' ' + text.slice(end)).replace(/\s{2,}/g, ' ')
  }

  const pri = /(?:^|\s)!?p([1-4])\b/i.exec(text)
  if (pri) {
    priority = Number(pri[1]) as Priority
    chips.push({ kind: 'priority', label: `P${priority}` })
    cut(pri.index, pri.index + pri[0].length)
  }

  const proj = /(?:^|\s)#([\p{L}\p{N}_-]+)/u.exec(text)
  if (proj) {
    const match = projects.find((p) => slug(p.name) === slug(proj[1]))
    if (match) {
      projectId = match.id
      chips.push({ kind: 'project', label: match.name })
      cut(proj.index, proj.index + proj[0].length)
    }
  }

  let repeat: Repeat | null = null
  const rep = parseRepeat(text)
  if (rep) {
    repeat = rep.repeat
    due = rep.due
    chips.push({ kind: 'repeat', label: repeatLabel(rep.repeat) })
    cut(rep.at, rep.end)
  }

  // The time first: "10-11am" isn't a date, and "9:30" isn't a day of the month.
  let time: string | null = null
  let end: string | null = null
  const at = parseTime(text)
  if (at) {
    time = at.time
    end = at.end
    chips.push({ kind: 'time', label: formatTimeRange(at.time, at.end ?? undefined) })
    cut(at.at, at.end_)
  }

  for (const rule of DATE_RULES) {
    const m = rule.re.exec(text)
    if (!m) continue
    const resolved = rule.resolve(m)
    if (!resolved) continue
    due = resolved
    cut(m.index, m.index + m[0].length)
    break
  }
  if (due) {
    chips.push({ kind: 'due', label: dueChipLabel(due) })
  }

  return { content: text.trim().replace(/\s{2,}/g, ' '), due, priority, projectId, repeat, time, end, chips }
}

function dueChipLabel(iso: string): string {
  const today = TODAY()
  if (iso === today) return 'Today'
  if (iso === addDays(today, 1)) return 'Tomorrow'
  const date = fromISODate(iso)
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  return `${months[date.getMonth()]} ${date.getDate()}`
}
