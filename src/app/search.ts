import type { Block, Db, Project, Task } from './model'
import { plainText } from './notes/inline'
import { inTrash } from './pages'

/**
 * Planda's search (the `/` sheet): pages by name, the words on every page (Notes and
 * each project), and appointments (their name, notes, place and checklist).
 *
 * Every word typed must be there (in any order), ignoring case and accents. Page names
 * also match by their letters in order ("grc" finds Groceries), so a page is quick to
 * jump to. Results are ranked: whole names first, then names that start with the words,
 * words that start with them, anywhere, and letters last.
 */

export type HitKind = 'page' | 'line' | 'task'

export interface SearchHit {
  kind: HitKind
  /** A stable key for the list. */
  key: string
  /** What's shown: the name, or the line's words around what matched. */
  text: string
  /** Where the words typed are in `text`, to mark them: [start, end) pairs. */
  marks: [number, number][]
  /** The page it's on (a project's id, or a Notes page's id), and its name. */
  pageId: string
  pageName: string
  /** The page is Notes (db.pages), not a project. */
  notes: boolean
  /** A line's id, to jump to it. */
  blockId?: string
  /** An appointment: its id, and whether it's done. */
  taskId?: string
  done?: boolean
  due?: string | null
  /** Higher is better. */
  score: number
}

/** Lowercase, no accents: "Café" → "cafe". Keeps the length of the plain text where it can. */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The words typed: quoted phrases stay together ("weekly plan"). */
export function terms(q: string): string[] {
  const out: string[] = []
  for (const m of fold(q).matchAll(/"([^"]+)"|(\S+)/g)) {
    const t = (m[1] ?? m[2]).trim()
    if (t) out.push(t)
  }
  return out
}

/**
 * Where each word is in `text` (folded the same way), or null when one is missing. The
 * map back to `text` is by character, so marks land on the right letters even with accents.
 */
function locate(text: string, words: string[]): [number, number][] | null {
  // Fold character by character, remembering where each folded character came from.
  let folded = ''
  const from: number[] = []
  let i = 0
  for (const ch of text) {
    const f = fold(ch)
    for (let k = 0; k < f.length; k++) from.push(i)
    folded += f
    i += ch.length
  }
  from.push(text.length)
  const marks: [number, number][] = []
  for (const w of words) {
    const at = folded.indexOf(w)
    if (at < 0) return null
    marks.push([from[at], from[at + w.length - 1] + 1])
  }
  return merge(marks)
}

function merge(marks: [number, number][]): [number, number][] {
  const sorted = [...marks].sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const m of sorted) {
    const last = out[out.length - 1]
    if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1])
    else out.push([...m])
  }
  return out
}

/** The letters of `q` in order in `name` (spaces ignored): their places, or null. */
export function letters(name: string, q: string): [number, number][] | null {
  const want = fold(q).replace(/\s+/g, '')
  if (want.length < 2) return null
  const chars = [...name]
  const marks: [number, number][] = []
  let pos = 0
  let k = 0
  for (const ch of chars) {
    if (k < want.length && fold(ch) === want[k]) {
      marks.push([pos, pos + ch.length])
      k++
    }
    pos += ch.length
  }
  return k === want.length ? merge(marks) : null
}

/** How well `text` matches (0: not at all). */
function rank(text: string, words: string[], marks: [number, number][]): number {
  const f = fold(text).trim()
  const whole = words.join(' ')
  if (f === whole) return 100
  if (f.startsWith(whole)) return 80
  // Each word that starts a word scores more than one found inside a word.
  const starts = marks.filter(([a]) => a === 0 || /[\s\-_/.,:;(["'#]/.test(text[a - 1])).length
  return 40 + Math.min(20, starts * 6) - Math.min(10, Math.floor(f.length / 40))
}

/** A long line, cut to show what matched (with an ellipsis), its marks moved with it. */
export function snippet(text: string, marks: [number, number][], room = 90): { text: string; marks: [number, number][] } {
  if (text.length <= room || !marks.length) return { text: text.length > room ? `${text.slice(0, room - 1)}…` : text, marks: marks.filter(([, b]) => b <= room) }
  const start = Math.max(0, Math.min(marks[0][0] - 24, text.length - room))
  // Begin on a word.
  const cut = start > 0 ? Math.max(start, text.lastIndexOf(' ', start) + 1) : 0
  const end = Math.min(text.length, cut + room)
  const pre = cut > 0 ? '…' : ''
  const out = pre + text.slice(cut, end) + (end < text.length ? '…' : '')
  const shift = pre.length - cut
  return {
    text: out,
    marks: marks.filter(([a, b]) => a >= cut && b <= end).map(([a, b]) => [a + shift, b + shift]),
  }
}

/** A line's words, as they read: its text without markdown, a table's cells, a link card's address. */
export function lineText(b: Block): string {
  if (b.type === 'divider' || b.type === 'toc' || b.type === 'page') return ''
  if (b.type === 'table') return (b.rows ?? []).flat().filter((c) => c && c.trim()).map((c) => plainText(c)).join(' · ')
  if (b.type === 'code' || b.type === 'bookmark') return b.text
  return plainText(b.text)
}

const taskWords = (t: Task) => [t.content, t.description, t.place ?? '', ...(t.subtasks ?? []).map((s) => s.text)]

/** The pages search looks through: live projects (not the Inbox, not in the trash). */
const livePages = (db: Db): Project[] => db.projects.filter((p) => !p.system && p.id !== 'inbox' && !inTrash(db, p))

/**
 * Everything that matches `q`, best first. `limit` per kind keeps the sheet quick on a
 * big account; `done` includes finished appointments (they rank below open ones).
 */
export function searchPlanda(db: Db, q: string, { limit = 40, done = true }: { limit?: number; done?: boolean } = {}): SearchHit[] {
  const words = terms(q)
  if (!words.length) return []
  const pages: SearchHit[] = []
  const lines: SearchHit[] = []
  const tasks: SearchHit[] = []
  const projects = livePages(db)
  const names = new Map(db.projects.map((p) => [p.id, p.name]))

  // Pages by name: the words, or failing that their letters in order.
  for (const p of projects) {
    const name = p.name || 'Untitled'
    const found = locate(name, words)
    const loose = found ? null : letters(name, q)
    if (!found && !loose) continue
    pages.push({ kind: 'page', key: `p:${p.id}`, text: name, marks: found ?? loose!, pageId: p.id, pageName: name, notes: false, score: found ? rank(name, words, found) + 10 : 20 })
  }
  for (const n of db.pages) {
    const name = n.title || 'Notes'
    const found = locate(name, words)
    if (found) pages.push({ kind: 'page', key: `n:${n.id}`, text: name, marks: found, pageId: n.id, pageName: name, notes: true, score: rank(name, words, found) + 10 })
  }

  // The words on every page. Lines that are tasks are found as tasks.
  const onPage = (blocks: Block[] | undefined, pageId: string, pageName: string, notes: boolean) => {
    for (const b of blocks ?? []) {
      if (b.taskId) continue
      const text = lineText(b)
      if (!text) continue
      // A line matches with all the words in it, or with the rest in the page's name ("trip packing" finds "packing" on Trip).
      let found = locate(text, words)
      if (!found && words.length > 1) {
        const missing = words.filter((w) => !fold(text).includes(w))
        if (missing.length < words.length && locate(pageName, missing)) found = locate(text, words.filter((w) => !missing.includes(w)))
      }
      if (!found) continue
      const cut = snippet(text.replace(/\s+/g, ' '), locate(text.replace(/\s+/g, ' '), words.filter((w) => fold(text).includes(w))) ?? [])
      const heading = /^h[1-5]$/.test(b.type) ? 6 : 0
      lines.push({ kind: 'line', key: `l:${pageId}:${b.id}`, text: cut.text, marks: cut.marks, pageId, pageName, notes, blockId: b.id, done: b.type === 'todo' && !!b.checked, score: rank(text, words, found) - 15 + heading })
    }
  }
  for (const n of db.pages) onPage(n.blocks, n.id, n.title || 'Notes', true)
  for (const p of projects) onPage(p.blocks, p.id, p.name || 'Untitled', false)

  // Appointments: any of their words.
  for (const t of db.tasks) {
    if (t.trashedAt || (!done && t.completedAt)) continue
    const all = taskWords(t).join('\n')
    if (!locate(all, words)) continue
    const title = locate(t.content, words)
    // The name, marked where it matches; else the first of its other words that does.
    const other = title ? null : taskWords(t).slice(1).map((s) => s.replace(/\s+/g, ' ')).find((s) => words.some((w) => fold(s).includes(w)))
    const page = t.projectId === 'inbox' ? 'Inbox' : names.get(t.projectId) ?? 'Inbox'
    const parent = db.projects.find((p) => p.id === t.projectId)
    if (parent && inTrash(db, parent)) continue
    tasks.push({
      kind: 'task',
      key: `t:${t.id}`,
      text: t.content || 'Untitled',
      marks: title ?? locate(t.content, words.filter((w) => fold(t.content).includes(w))) ?? [],
      pageId: t.projectId,
      pageName: other ? `${page} · ${snippet(other, [], 60).text}` : page,
      notes: false,
      taskId: t.id,
      done: !!t.completedAt,
      due: t.due,
      score: (title ? rank(t.content, words, title) : 30) - (t.completedAt ? 25 : 0),
    })
  }

  const best = (a: SearchHit, b: SearchHit) => b.score - a.score || a.text.length - b.text.length
  return [...pages.sort(best).slice(0, limit), ...tasks.sort(best).slice(0, limit), ...lines.sort(best).slice(0, limit)]
}

/** `text` split into plain and marked parts, for drawing. */
export function marked(text: string, marks: [number, number][]): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = []
  let at = 0
  for (const [a, b] of marks) {
    if (a < at || b > text.length) continue
    if (a > at) out.push({ text: text.slice(at, a), hit: false })
    out.push({ text: text.slice(a, b), hit: true })
    at = b
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false })
  return out
}
