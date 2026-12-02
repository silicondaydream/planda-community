/**
 * Inline formatting in a line: **bold**, *italic*, ==highlight==, `code` and [links](https://…). What's
 * stored is still each line's `text`, as this little markdown, so sync, merging, search
 * and older notes are unchanged; the editor shows it as marks (doc.ts converts).
 *
 * Text that only looks like markup ("5 * 3", a lone backtick) stays as it is; a
 * character is escaped with "\" only where it would otherwise read as formatting.
 * Pure functions, so the tests and the editor agree.
 */

export type MarkName = 'bold' | 'italic' | 'highlight' | 'code' | 'link'
export interface Mark {
  type: MarkName
  href?: string
}
export interface Run {
  text: string
  marks: Mark[]
}

/** Links go to the web or to email only. */
export function safeHref(raw: string): string | null {
  const href = raw.trim()
  if (/^mailto:[^\s]+$/i.test(href)) return href
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(href) ? href : `https://${href}`)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href.replace(/\(/g, '%28').replace(/\)/g, '%29').slice(0, 2000) : null
  } catch {
    return null
  }
}

const same = (a: Mark[], b: Mark[]) => a.length === b.length && a.every((m, i) => m.type === b[i].type && m.href === b[i].href)

function push(out: Run[], text: string, marks: Mark[]) {
  if (!text) return
  const last = out[out.length - 1]
  if (last && same(last.marks, marks)) last.text += text
  else out.push({ text, marks })
}

const ORDER: MarkName[] = ['link', 'highlight', 'bold', 'italic', 'code']
const withMark = (marks: Mark[], m: Mark) => [...marks.filter((x) => x.type !== m.type), m].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))

/** Stored text → runs of text with their marks. */
export function parseInline(src: string, marks: Mark[] = []): Run[] {
  const out: Run[] = []
  let plain = ''
  const flush = () => {
    push(out, plain, marks)
    plain = ''
  }
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\\' && i + 1 < src.length && /[\\`*_[\]()=]/.test(src[i + 1])) {
      plain += src[i + 1]
      i += 2
      continue
    }
    if (c === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        push(out, src.slice(i + 1, end), withMark(marks, { type: 'code' }))
        i = end + 1
        continue
      }
    }
    if (c === '=' && src[i + 1] === '=' && src[i + 2] && src[i + 2] !== ' ' && src[i + 2] !== '=') {
      const end = closing(src, i + 2, '==')
      if (end > 0) {
        flush()
        out.push(...parseInline(src.slice(i + 2, end), withMark(marks, { type: 'highlight' })))
        i = end + 2
        continue
      }
    }
    if (c === '*' && src[i + 1] === '*' && src[i + 2] && src[i + 2] !== ' ') {
      const end = closing(src, i + 2, '**')
      if (end > 0) {
        flush()
        out.push(...parseInline(src.slice(i + 2, end), withMark(marks, { type: 'bold' })))
        i = end + 2
        continue
      }
    }
    if ((c === '*' || c === '_') && src[i + 1] && src[i + 1] !== ' ' && src[i + 1] !== c && !(c === '_' && /\w/.test(src[i - 1] ?? ''))) {
      const end = closing(src, i + 1, c)
      if (end > 0 && !(c === '_' && /\w/.test(src[end + 1] ?? ''))) {
        flush()
        out.push(...parseInline(src.slice(i + 1, end), withMark(marks, { type: 'italic' })))
        i = end + 1
        continue
      }
    }
    if (c === '[') {
      const m = /^\[([^\]\n]+)\]\(([^()\s]+)\)/.exec(src.slice(i))
      const href = m ? safeHref(m[2]) : null
      if (m && href) {
        flush()
        out.push(...parseInline(m[1], withMark(marks, { type: 'link', href })))
        i += m[0].length
        continue
      }
    }
    plain += c
    i++
  }
  flush()
  // Neighbors with the same marks join (a nested parse can split them).
  const joined: Run[] = []
  for (const r of out) push(joined, r.text, r.marks)
  return joined
}

/** Where a run opened at `from` closes: the next `token` with no space before it. */
function closing(src: string, from: number, token: string): number {
  let i = from
  while (i < src.length) {
    if (src[i] === '\\') {
      i += 2
      continue
    }
    if (src[i] === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i + 1) {
        i = end + 1
        continue
      }
    }
    if (src.startsWith(token, i) && src[i - 1] !== ' ' && i > from) {
      // "***both***": bold closes on the last two stars, so the italic inside closes first.
      if (token === '**' && src[i + 2] === '*') {
        i++
        continue
      }
      // `**` inside an italic run is bold, not the end of it.
      if (token.length === 1 && src[i + 1] === token) {
        i += 2
        continue
      }
      return i
    }
    i++
  }
  return -1
}

const escapeAll = (text: string) => text.replace(/[\\`*_[\]()=]/g, (c) => `\\${c}`)

/** How far from `i` runs keep this mark. */
const extent = (runs: Run[], i: number, type: MarkName) => {
  let j = i
  while (j < runs.length && runs[j].marks.some((m) => m.type === type)) j++
  return j
}

/**
 * Runs as markdown. Neighbors sharing a mark are written inside one pair of markers
 * (`*a **b***`), as markdown nests them. `strict` escapes every special character, not
 * just the ones that need it.
 */
function write(runs: Run[], strict: boolean): string {
  const esc = strict ? escapeAll : (t: string) => t
  let out = ''
  for (let i = 0; i < runs.length; ) {
    const r = runs[i]
    const link = r.marks.find((m) => m.type === 'link')
    if (link) {
      // A link spans every neighbor with the same link.
      let j = i
      while (j < runs.length && runs[j].marks.some((m) => m.type === 'link' && m.href === link.href)) j++
      const inner = runs.slice(i, j).map((x) => ({ text: x.text, marks: x.marks.filter((m) => m.type !== 'link') }))
      out += `[${write(inner, true)}](${link.href})`
      i = j
      continue
    }
    if (r.marks.some((m) => m.type === 'code')) {
      // Code can't hold a backtick; one that does is kept as plain text.
      out += r.text.includes('`') ? escapeAll(r.text) : `\`${r.text}\``
      i++
      continue
    }
    // Highlight, bold and italic wrap their words; the one that runs furthest goes outside.
    const wraps = (['highlight', 'bold', 'italic'] as MarkName[]).map((t) => ({ t, end: r.marks.some((m) => m.type === t) ? extent(runs, i, t) : i }))
    const outer = wraps.reduce((a, b) => (b.end > a.end ? b : a))
    if (outer.end > i) {
      const type = outer.t
      const j = outer.end
      const inner = runs.slice(i, j).map((x) => ({ text: x.text, marks: x.marks.filter((m) => m.type !== type) }))
      // Spaces at either end stay outside the markers ("**word** "), as markdown needs.
      const lead = /^\s*/.exec(inner[0].text)![0]
      inner[0] = { ...inner[0], text: inner[0].text.slice(lead.length) }
      const last = inner[inner.length - 1]
      const trail = /\s*$/.exec(last.text)![0]
      inner[inner.length - 1] = { ...last, text: last.text.slice(0, last.text.length - trail.length) }
      const body = write(inner.filter((x) => x.text), true)
      const mark = type === 'bold' ? '**' : type === 'highlight' ? '==' : '*'
      out += body ? `${lead}${mark}${body}${mark}${trail}` : `${esc(lead)}${esc(trail)}`
      i = j
      continue
    }
    out += esc(r.text)
    i++
  }
  return out
}

const sameRuns = (a: Run[], b: Run[]) => a.length === b.length && a.every((r, i) => r.text === b[i].text && same(r.marks, b[i].marks))

/**
 * Runs → stored text. Plain text is written as it is when that reads back the same
 * ("5 * 3" stays "5 * 3"); otherwise every special character is escaped.
 */
export function serialiseInline(runs: Run[]): string {
  const want: Run[] = []
  for (const r of runs) {
    const marks = [...r.marks].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))
    // Bold or italic spaces at either end are just spaces (markdown can't say otherwise).
    const loose = marks.filter((m) => m.type !== 'bold' && m.type !== 'italic' && m.type !== 'highlight')
    const lead = loose.length < marks.length ? /^\s*/.exec(r.text)![0] : ''
    const rest = r.text.slice(lead.length)
    const trail = loose.length < marks.length && rest ? /\s*$/.exec(rest)![0] : ''
    push(want, lead, loose)
    push(want, rest.slice(0, rest.length - trail.length), marks)
    push(want, trail, loose)
  }
  const loose = write(want, false)
  if (sameRuns(parseInline(loose), want)) return loose
  const strict = write(want, true)
  if (sameRuns(parseInline(strict), want)) return strict
  // Formatting markdown can't say unambiguously (rare: markers against markers): the
  // words are kept, every one, and that bit of formatting goes.
  return escapeAll(want.map((r) => r.text).join(''))
}

/** The words alone, for a task's name, search and anything else that isn't the editor. */
export const plainText = (text: string) => parseInline(text).map((r) => r.text).join('')
