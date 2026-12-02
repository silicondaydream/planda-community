/**
 * Planda's data: projects and tasks, one flat list so Today and Upcoming are just
 * filters, plus note pages (free-form, Notion-like) for jotting things down. It's one
 * JSON document (server/store.ts), and still reads older shapes, so old backups import
 * as they are.
 *
 * A task is open, crossed off (completedAt set, still in its list until the next
 * clean-up), or in the trash (trashedAt set, gone for good after the trash setting).
 */

import { text } from '../shared/read'
import { uid } from '../shared/format'
import { serialiseInline } from './notes/inline'
import { isEmoji } from './emoji'

/** Todoist's convention: 1 is urgent, 4 is no priority. */
export type Priority = 1 | 2 | 3 | 4

export interface Task {
  id: string
  content: string
  description: string
  projectId: string
  /** Local calendar date as YYYY-MM-DD, or null for someday. */
  due: string | null
  priority: Priority
  order: number
  createdAt: string
  completedAt: string | null
  /** Set when the task enters the trash. Drives auto-flush. */
  trashedAt: string | null
  /** Comes round again when finished. */
  repeat?: Repeat
  /** A small checklist inside the task. */
  subtasks?: Subtask[]
  /** Made from a line in a note: the two stay in step. */
  noteRef?: { pageId: string; blockId: string }
  /** A section of its project (Project.sections); none is the top of the project. */
  sectionId?: string
  /**
   * An appointment's time on its day (24-hour HH:MM, local), when it ends (HH:MM, the
   * same day) and where it is. Unset time: it's for the whole day.
   */
  time?: string
  end?: string
  place?: string
}

/** A time of day as stored: 24-hour HH:MM. */
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
export const isTime = (v: unknown): v is string => typeof v === 'string' && HHMM.test(v)

/** Days, weeks or months, for custom repeats. */
export type RepeatUnit = 'd' | 'w' | 'm'
/**
 * How a task comes round again. The presets count from its due date; custom ones are
 * `every:<n><unit>` (from the due date: "every 2 weeks") or `after:<n><unit>` (from the
 * day you finish it: "3 days after done").
 */
export type Repeat = 'daily' | 'weekdays' | 'weekly' | 'monthly' | `every:${number}${RepeatUnit}` | `after:${number}${RepeatUnit}`
export const REPEATS: { id: Repeat; label: string }[] = [
  { id: 'daily', label: 'Every day' },
  { id: 'weekdays', label: 'Every weekday' },
  { id: 'weekly', label: 'Every week' },
  { id: 'monthly', label: 'Every month' },
]
const CUSTOM = /^(every|after):([1-9]\d{0,2})([dwm])$/

export function isRepeat(v: unknown): v is Repeat {
  return typeof v === 'string' && (REPEATS.some((r) => r.id === v) || CUSTOM.test(v))
}

/** A repeat, taken apart: every `n` units, counted from the due date or from when it's done. */
export function repeatParts(r: Repeat): { n: number; unit: RepeatUnit | 'weekdays'; after: boolean } {
  if (r === 'daily') return { n: 1, unit: 'd', after: false }
  if (r === 'weekly') return { n: 1, unit: 'w', after: false }
  if (r === 'monthly') return { n: 1, unit: 'm', after: false }
  if (r === 'weekdays') return { n: 1, unit: 'weekdays', after: false }
  const m = CUSTOM.exec(r)!
  return { n: Number(m[2]), unit: m[3] as RepeatUnit, after: m[1] === 'after' }
}

/** Puts one together, as a preset where there is one. */
export function makeRepeat(n: number, unit: RepeatUnit, after: boolean): Repeat {
  const k = Math.min(999, Math.max(1, Math.round(n) || 1))
  if (!after && k === 1) return unit === 'd' ? 'daily' : unit === 'w' ? 'weekly' : 'monthly'
  return `${after ? 'after' : 'every'}:${k}${unit}` as Repeat
}

/** "Every day", "Every 3 days", "2 weeks after done". */
export function repeatLabel(r: Repeat): string {
  const preset = REPEATS.find((x) => x.id === r)
  if (preset) return preset.label
  const { n, unit, after } = repeatParts(r)
  const word = { d: 'day', w: 'week', m: 'month', weekdays: 'weekday' }[unit]
  const span = n === 1 ? `1 ${word}` : `${n} ${word}s`
  return after ? `${span} after done` : n === 1 ? `Every ${word}` : `Every ${span}`
}

export interface Subtask {
  id: string
  text: string
  done: boolean
}

/* ---------- notes ---------- */

export type BlockType = 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'todo' | 'bullet' | 'numbered' | 'quote' | 'callout' | 'code' | 'toggle' | 'divider' | 'table' | 'toc' | 'bookmark' | 'page'
export const BLOCK_TYPES: BlockType[] = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'todo', 'bullet', 'numbered', 'quote', 'callout', 'code', 'toggle', 'divider', 'table', 'toc', 'bookmark', 'page']
/**
 * Lines that aren't words you type in: a divider, a table (its `rows`), a table of
 * contents (drawn from the page's headings), a link card (`text` is its address) and a
 * link to a page inside this one (`pageId`; `text` keeps its name as it was, for copies).
 */
export const OBJECT_TYPES: BlockType[] = ['divider', 'table', 'toc', 'bookmark', 'page']
export const isObject = (t: BlockType) => OBJECT_TYPES.includes(t)

/** A callout's tint. */
export const CALLOUT_TONES = ['accent', 'gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple'] as const
export type CalloutTone = (typeof CALLOUT_TONES)[number]
/** A table's most rows and columns, and a cell's most characters. */
export const TABLE_MAX = { rows: 100, cols: 12, cell: 1000 }

/** The most characters a code block holds (other lines hold 4,000). */
export const CODE_MAX = 20_000

/** One line of a note page. */
export interface Block {
  id: string
  type: BlockType
  text: string
  /** Todo lines. */
  checked?: boolean
  /** 0–4 levels in. */
  indent?: number
  /** Made into a real task: the line and the task stay in step. */
  taskId?: string
  /** A table's cells, row by row (the first row is its header). */
  rows?: string[][]
  /** A page line: the project (page) it opens. */
  pageId?: string
  /** A code block's language (```ts), as written; its text is the code exactly, never inline markdown. */
  lang?: string
  /** A callout's icon (an emoji; 💡 when unset) and tint. */
  emoji?: string
  tone?: CalloutTone
  /**
   * Side by side (wide screens): lines sharing a `group` make one row of columns, and
   * `col` (0–2) is which column. See tidyColumns for the rules that keep it valid.
   */
  group?: string
  col?: number
  /**
   * Its column's width, as a share of the row (percent, MIN_COL_W–100); the same on every
   * line of that column. Unset: the row's columns are even.
   */
  w?: number
}

/** The narrowest a column can be dragged (percent of the row). */
export const MIN_COL_W = 15

/** A row's column widths, if they're all set and add up (else the row is even). */
function rowWidths(row: Block[], n: number): number[] | null {
  const ws: (number | undefined)[] = Array.from({ length: n }, (_, c) => row.find((x) => (x.col ?? 0) === c && typeof x.w === 'number')?.w)
  if (ws.some((w) => w === undefined)) return null
  const sum = ws.reduce((a, w) => a! + w!, 0)!
  if (sum < 95 || sum > 105 || ws.some((w) => w! < MIN_COL_W)) return null
  return ws.map((w) => Math.round((w! / sum) * 1000) / 10)
}

/** Most columns in a row. */
export const MAX_COLS = 3

/**
 * Keeps column rows valid after any change (or reading saved data):
 *  - a row's lines sit together, where the row first appears, column by column;
 *  - columns are numbered 0, 1, 2 with no gaps, and at most MAX_COLS;
 *  - a "row" of one column is just lines again.
 * Lines are never lost; the function returns a new list.
 */
export function tidyColumns(blocks: Block[]): Block[] {
  const rows = new Map<string, Block[]>()
  for (const b of blocks) if (b.group) (rows.get(b.group) ?? rows.set(b.group, []).get(b.group)!).push(b)
  const out: Block[] = []
  const done = new Set<string>()
  for (const b of blocks) {
    if (!b.group) {
      const { group: _g, col: _c, w: _w, ...plain } = b
      out.push(plain)
      continue
    }
    if (done.has(b.group)) continue
    done.add(b.group)
    const row = rows.get(b.group)!
    const cols = [...new Set(row.map((x) => x.col ?? 0))].sort((x, y) => x - y)
    if (cols.length < 2) {
      for (const x of row) {
        const { group: _g, col: _c, w: _w, ...plain } = x
        out.push(plain)
      }
      continue
    }
    // Columns past the limit fold into the last one.
    const renumber = new Map(cols.map((c, i) => [c, Math.min(i, MAX_COLS - 1)]))
    const sorted = row.map((x, i) => ({ x, i, c: renumber.get(x.col ?? 0)! })).sort((p, q) => p.c - q.c || p.i - q.i)
    // Widths stay only while they still describe these columns.
    const widths = cols.length <= MAX_COLS ? rowWidths(row.map((x) => ({ ...x, col: renumber.get(x.col ?? 0)! })), Math.min(cols.length, MAX_COLS)) : null
    for (const { x, c } of sorted) {
      const { w: _w, ...line } = x
      out.push({ ...line, group: b.group, col: c, ...(widths ? { w: widths[c] } : {}) })
    }
  }
  return out
}

export interface NotePage {
  id: string
  title: string
  emoji: string
  pinned: boolean
  blocks: Block[]
  updatedAt: string
}

export interface Project {
  id: string
  name: string
  color: ProjectColor
  order: number
  system?: boolean
  /** Left from sharing in the hosted version; kept so its backups load. Unused here. */
  shareId?: string
  /** Its icon: a Material Symbols name from PROJECT_ICONS, or an emoji; a # when unset. */
  icon?: string
  /** The icon without its colored tile: just the icon (in the project's color) or emoji. */
  clear?: boolean
  /**
   * Sections that split the project into lists, in order. Older: a project's page
   * (`blocks`) uses headings instead, and its first reading turns these into them.
   */
  sections?: Section[]
  /**
   * The project as a page, like Notes: headings, text and to-dos, every to-do a task
   * (`taskId`). Tasks without a line here (added from Today, say) show at its end;
   * see projectBlocks in ops.ts.
   */
  blocks?: Block[]
  /** How the project shows: its page (the default), or a board of its to-dos under its headings. */
  view?: ProjectView
  /**
   * The page it's inside (pages.ts): another project, at most one level down, so pages
   * go Notes › page › page. Unset: it's right under Notes.
   */
  parentId?: string
  /**
   * In the trash since then (pages.ts: trashPage): hidden everywhere, with the pages
   * inside it, until it's restored or the trash setting's time runs out.
   */
  trashedAt?: string
}

export type ProjectView = 'page' | 'board'

export interface Section {
  id: string
  name: string
}

/** Icons a project can wear. */
export const PROJECT_ICONS = [
  'tag', 'home', 'work', 'shopping_cart', 'restaurant', 'flight', 'fitness_center', 'favorite',
  'school', 'pets', 'savings', 'build', 'celebration', 'menu_book', 'directions_car', 'local_florist',
  'palette', 'code', 'music_note', 'child_care', 'medical_services', 'sports_soccer', 'park', 'lightbulb',
] as const

/** A project's icon tile: its color behind the icon, or (clear) the icon in its color on nothing. */
export const iconTile = (p: Pick<Project, 'color' | 'clear'>) => (p.clear ? { background: 'transparent', color: PROJECT_COLORS[p.color] } : { background: PROJECT_COLORS[p.color] })

/** A project's own sections, read carefully. */
export function sections(raw: unknown): Section[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: Section[] = []
  for (const x of raw.slice(0, 30)) {
    if (!x || typeof x !== 'object') continue
    const r = x as Record<string, unknown>
    const id = typeof r.id === 'string' ? r.id.slice(0, 64) : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({ id, name: typeof r.name === 'string' ? r.name.slice(0, 80) : '' })
  }
  return out
}

/** A project's icon, read carefully: one of PROJECT_ICONS, or an emoji. */
export const projectIcon = (raw: unknown) => (typeof raw === 'string' && ((PROJECT_ICONS as readonly string[]).includes(raw) || isEmoji(raw)) ? raw : undefined)

export type ViewId = 'today' | 'upcoming' | 'inbox' | 'notes' | 'trash' | `project:${string}`

export type CheckStyle = 'circle' | 'square'

export interface Settings {
  /** Hours a task survives in the trash. 0 means never auto-delete. */
  autoFlushHours: number
  startView: ViewId
  /** Round or square checkboxes. */
  checkStyle: CheckStyle
  /** Checking a task crosses it off (and the clean-up moves it), or sends it straight to the trash. */
  onComplete: 'cross' | 'trash'
  /** Move crossed-off tasks to the trash at 1 am each night. */
  autoCleanup: boolean
  /** When the last clean-up ran (automatic or by hand). */
  lastCleanup?: string
  /** Show crossed-off tasks at the bottom of each list. */
  showDone: boolean
  /** Pages (Notes, projects, the projects list) use the window's whole width. */
  fullWidth: boolean
  /** The table of contents (the headings) beside pages on wide screens. */
  outline: boolean
}

export interface Db {
  version: number
  updatedAt: string
  projects: Project[]
  tasks: Task[]
  pages: NotePage[]
  settings: Settings
  /** Set while the calendar feed is on: /cal/<calToken>.ics (server/calendar.ts). */
  calToken?: string
}

export const PROJECT_COLORS = {
  red: '#dc4c3e',
  orange: '#eb8909',
  amber: '#d4a12a',
  green: '#3d9f78',
  teal: '#0f9b9b',
  blue: '#246fe0',
  indigo: '#5b5bd6',
  violet: '#8567d0',
  pink: '#e05f97',
  slate: '#7d8794',
} as const

export type ProjectColor = keyof typeof PROJECT_COLORS

export const PRIORITY_META: Record<Priority, { label: string; color: string; short: string }> = {
  1: { label: 'Priority 1', color: '#d1453b', short: 'P1' },
  2: { label: 'Priority 2', color: '#eb8909', short: 'P2' },
  3: { label: 'Priority 3', color: '#246fe0', short: 'P3' },
  4: { label: 'No priority', color: 'var(--ink3)', short: 'P4' },
}

export const FLUSH_OPTIONS = [
  { id: 6, label: '6 hours' },
  { id: 12, label: '12 hours' },
  { id: 24, label: '24 hours' },
  { id: 48, label: '48 hours' },
  { id: 24 * 7, label: '7 days' },
  { id: 0, label: 'Never' },
]

const INBOX: Project = { id: 'inbox', name: 'Inbox', color: 'blue', order: 0, system: true }

export const newId = () => `t_${uid()}`

export const defaultSettings = (): Settings => ({ autoFlushHours: 48, startView: 'today', checkStyle: 'circle', onComplete: 'cross', autoCleanup: true, showDone: true, fullWidth: false, outline: true })

/** A new page: a heading line to start from, and somewhere to type. */
export const newPage = (title = '', emoji = '📝'): NotePage => ({
  id: newId(),
  title,
  emoji,
  pinned: false,
  updatedAt: new Date().toISOString(),
  blocks: [{ id: newId(), type: 'p', text: '' }],
})

/** Everyone starts with a scratchpad. */
export const scratchpad = (): NotePage => ({
  ...newPage('Scratchpad', '🗒️'),
  id: 'scratchpad',
  pinned: true,
  blocks: [
    { id: 'sp-1', type: 'todo', text: '' },
  ],
})

export const emptyDb = (): Db => ({
  version: 2,
  updatedAt: new Date().toISOString(),
  projects: [{ ...INBOX }],
  tasks: [],
  pages: [scratchpad()],
  settings: defaultSettings(),
})

/**
 * Notes are a single page. A list from when there could be several keeps them all: the
 * scratchpad (or the first page) stays, and each other page follows it under its own
 * heading. Tasks made from their lines are re-pointed, so their checkboxes stay in step.
 */
export function onePage(pages: NotePage[], tasks: Task[]): NotePage[] {
  if (pages.length === 0) return [scratchpad()]
  if (pages.length === 1) return pages
  const main = pages.find((p) => p.id === 'scratchpad') ?? pages[0]
  const merged: NotePage = { ...main, blocks: [...main.blocks], updatedAt: pages.reduce((a, p) => (p.updatedAt > a ? p.updatedAt : a), main.updatedAt) }
  const used = new Set(merged.blocks.map((b) => b.id))
  for (const p of pages) {
    if (p === main) continue
    merged.blocks.push({ id: newId(), type: 'h2', text: `${p.emoji ? `${p.emoji} ` : ''}${p.title || 'Untitled'}`.trim() })
    for (const b of p.blocks) {
      const id = used.has(b.id) ? newId() : b.id
      used.add(id)
      merged.blocks.push({ ...b, id })
      for (const t of tasks) if (t.noteRef?.pageId === p.id && t.noteRef.blockId === b.id) t.noteRef = { pageId: merged.id, blockId: id }
    }
  }
  return [merged]
}

/* ---------- reading stored or imported data safely ---------- */

const str = text
const isoDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
const stamp = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null)
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])

/**
 * Anything (stored, imported, or an old standalone Planda backup) into a valid list.
 * The old app's theme setting is dropped: Light/Dark is per device now.
 */
export function normalise(raw: unknown): Db {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const projects: Project[] = list(r.projects).map((p, i) => ({
    id: str(p.id, 64) || newId(),
    name: str(p.name, 80, 'Project') || 'Project',
    color: (p.color as string) in PROJECT_COLORS ? (p.color as ProjectColor) : 'slate',
    order: typeof p.order === 'number' ? p.order : i,
    ...(p.system ? { system: true } : {}),
    ...(typeof p.shareId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(p.shareId) ? { shareId: p.shareId } : {}),
    ...(projectIcon(p.icon) ? { icon: projectIcon(p.icon) } : {}),
    ...(p.clear === true ? { clear: true } : {}),
    ...(sections(p.sections).length ? { sections: sections(p.sections) } : {}),
    ...(Array.isArray(p.blocks) ? { blocks: tidyColumns(list(p.blocks).slice(0, 2000).map(block)) } : {}),
    ...(p.view === 'board' ? { view: 'board' as const } : {}),
    ...(typeof p.parentId === 'string' && p.parentId ? { parentId: p.parentId.slice(0, 64) } : {}),
    ...(stamp(p.trashedAt) && !p.system ? { trashedAt: stamp(p.trashedAt)! } : {}),
  }))
  if (!projects.some((p) => p.id === 'inbox')) projects.unshift({ ...INBOX })
  // Pages nest Notes › page › page: a parent that's gone, itself inside another, the Inbox,
  // or the page itself puts the page back right under Notes.
  const byId = new Map(projects.map((p) => [p.id, p]))
  for (const p of projects) {
    const parent = p.parentId ? byId.get(p.parentId) : undefined
    if (p.parentId && (!parent || parent.id === p.id || parent.system || parent.id === 'inbox' || p.system)) delete p.parentId
  }
  // Then the depth: a page inside one that's itself inside another goes up under Notes.
  const deep = projects.filter((p) => p.parentId && byId.get(p.parentId)?.parentId)
  for (const p of deep) delete p.parentId
  const known = new Set(projects.map((p) => p.id))
  const now = new Date().toISOString()
  const tasks: Task[] = list(r.tasks).map((t, i) => ({
    id: str(t.id, 64) || newId(),
    content: str(t.content, 500),
    description: str(t.description, 5000),
    projectId: known.has(t.projectId as string) ? (t.projectId as string) : 'inbox',
    due: isoDate(t.due),
    priority: ([1, 2, 3, 4] as const).includes(t.priority as Priority) ? (t.priority as Priority) : 4,
    order: typeof t.order === 'number' ? t.order : i,
    createdAt: stamp(t.createdAt) ?? now,
    completedAt: stamp(t.completedAt),
    trashedAt: stamp(t.trashedAt),
    ...(isRepeat(t.repeat) ? { repeat: t.repeat } : {}),
    ...(subtasks(t.subtasks).length ? { subtasks: subtasks(t.subtasks) } : {}),
    ...(noteRef(t.noteRef) ? { noteRef: noteRef(t.noteRef)! } : {}),
    ...(typeof t.sectionId === 'string' && t.sectionId ? { sectionId: t.sectionId.slice(0, 64) } : {}),
    ...(isTime(t.time) ? { time: t.time } : {}),
    // An end needs a start, and comes after it.
    ...(isTime(t.time) && isTime(t.end) && t.end > t.time ? { end: t.end } : {}),
    ...(typeof t.place === 'string' && t.place.trim() ? { place: t.place.trim().slice(0, 200) } : {}),
  }))
  // A task in a section its project no longer has goes back to the top of the project.
  for (const t of tasks) {
    if (t.sectionId && !projects.find((p) => p.id === t.projectId)?.sections?.some((x) => x.id === t.sectionId)) delete t.sectionId
  }
  // A project with sections and no page yet: its page starts as its lists, each section
  // under its own heading (the sections stay, for the older list view).
  for (const p of projects) {
    if (p.blocks || !p.sections?.length) continue
    p.blocks = sectionsToBlocks(p, tasks)
  }
  const s = (r.settings ?? {}) as Record<string, unknown>
  const view = typeof s.startView === 'string' ? (s.startView as ViewId) : 'today'
  const d = defaultSettings()
  const pages = list(r.pages).slice(0, 200).map(page)
  return {
    version: 2,
    updatedAt: stamp(r.updatedAt) ?? now,
    projects,
    tasks,
    // A new list (or one from before notes) starts with the scratchpad. Notes are one page.
    pages: onePage(Array.isArray(r.pages) ? pages : [scratchpad()], tasks),
    settings: {
      autoFlushHours: FLUSH_OPTIONS.some((o) => o.id === s.autoFlushHours) ? (s.autoFlushHours as number) : 48,
      startView: ['today', 'upcoming', 'inbox', 'notes'].includes(view) ? view : 'today',
      checkStyle: s.checkStyle === 'square' ? 'square' : 'circle',
      onComplete: s.onComplete === 'trash' ? 'trash' : 'cross',
      autoCleanup: typeof s.autoCleanup === 'boolean' ? s.autoCleanup : d.autoCleanup,
      ...(stamp(s.lastCleanup) ? { lastCleanup: stamp(s.lastCleanup)! } : {}),
      showDone: typeof s.showDone === 'boolean' ? s.showDone : d.showDone,
      fullWidth: typeof s.fullWidth === 'boolean' ? s.fullWidth : d.fullWidth,
      outline: typeof s.outline === 'boolean' ? s.outline : d.outline,
    },
    ...(typeof r.calToken === 'string' && /^[A-Za-z0-9_-]{22}$/.test(r.calToken) ? { calToken: r.calToken } : {}),
  }
}

/** A task's name as a line's words (its stars and backticks kept as they are, not read as formatting). */
export const asLine = (content: string) => serialiseInline([{ text: content, marks: [] }])

/** A project's sections as a page: its loose tasks, then each section's heading and tasks. */
export function sectionsToBlocks(p: Project, tasks: Task[]): Block[] {
  const mine = tasks.filter((t) => t.projectId === p.id && !t.trashedAt).sort((a, b) => a.order - b.order || a.priority - b.priority)
  const line = (t: Task): Block => ({ id: `tl_${t.id}`, type: 'todo', text: asLine(t.content), taskId: t.id, ...(t.completedAt ? { checked: true } : {}) })
  const known = new Set((p.sections ?? []).map((x) => x.id))
  const out: Block[] = mine.filter((t) => !t.sectionId || !known.has(t.sectionId)).map(line)
  for (const sec of p.sections ?? []) {
    out.push({ id: `sh_${sec.id}`, type: 'h2', text: sec.name || 'Untitled section' })
    out.push(...mine.filter((t) => t.sectionId === sec.id).map(line))
  }
  return out
}

function subtasks(v: unknown): Subtask[] {
  return list(v)
    .slice(0, 50)
    .map((x) => ({ id: str(x.id, 64) || newId(), text: str(x.text, 300), done: x.done === true }))
}

function noteRef(v: unknown): Task['noteRef'] | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const pageId = str(r.pageId, 64)
  const blockId = str(r.blockId, 64)
  return pageId && blockId ? { pageId, blockId } : null
}

/** A table's rows, read carefully: strings only, rectangular, within TABLE_MAX, never empty. */
export function tableRows(raw: unknown): string[][] {
  const rows = (Array.isArray(raw) ? raw : []).slice(0, TABLE_MAX.rows).map((r) => (Array.isArray(r) ? r : []).slice(0, TABLE_MAX.cols).map((c) => (typeof c === 'string' ? c.slice(0, TABLE_MAX.cell) : '')))
  const cols = Math.max(1, ...rows.map((r) => r.length))
  const out = rows.map((r) => [...r, ...Array.from({ length: cols - r.length }, () => '')])
  return out.length ? out : [['', ''], ['', '']]
}

export function block(x: Record<string, unknown>): Block {
  const type = BLOCK_TYPES.includes(x.type as BlockType) ? (x.type as BlockType) : 'p'
  const indent = typeof x.indent === 'number' && Number.isInteger(x.indent) ? Math.min(4, Math.max(0, x.indent)) : 0
  return {
    id: str(x.id, 64) || newId(),
    type,
    text: type === 'divider' || type === 'table' || type === 'toc' ? '' : str(x.text, type === 'page' ? 80 : type === 'code' ? CODE_MAX : 4000),
    ...(type === 'code' && typeof x.lang === 'string' && /^[A-Za-z0-9_+#.-]{1,30}$/.test(x.lang) ? { lang: x.lang } : {}),
    ...(type === 'table' ? { rows: tableRows(x.rows) } : {}),
    ...(type === 'page' && typeof x.pageId === 'string' && x.pageId ? { pageId: x.pageId.slice(0, 64) } : {}),
    ...(type === 'callout' && typeof x.emoji === 'string' && isEmoji(x.emoji) ? { emoji: x.emoji } : {}),
    ...(type === 'callout' && CALLOUT_TONES.includes(x.tone as CalloutTone) && x.tone !== 'accent' ? { tone: x.tone as CalloutTone } : {}),
    ...(type === 'todo' && x.checked === true ? { checked: true } : {}),
    ...(indent ? { indent } : {}),
    ...(typeof x.taskId === 'string' && x.taskId ? { taskId: x.taskId.slice(0, 64) } : {}),
    ...(typeof x.group === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x.group) ? { group: x.group } : {}),
    ...(typeof x.group === 'string' && typeof x.col === 'number' && Number.isInteger(x.col) ? { col: Math.min(MAX_COLS - 1, Math.max(0, x.col)) } : {}),
    ...(typeof x.group === 'string' && typeof x.w === 'number' && x.w >= MIN_COL_W && x.w <= 100 ? { w: Math.round(x.w * 10) / 10 } : {}),
  }
}

function page(x: Record<string, unknown>): NotePage {
  const blocks = tidyColumns(list(x.blocks).slice(0, 2000).map(block))
  return {
    id: str(x.id, 64) || newId(),
    title: str(x.title, 120),
    // Empty is allowed: the notes icon can be taken away.
    emoji: typeof x.emoji === 'string' ? str(x.emoji, 16) : '📝',
    pinned: x.pinned === true,
    blocks: blocks.length ? blocks : [{ id: newId(), type: 'p', text: '' }],
    updatedAt: stamp(x.updatedAt) ?? new Date().toISOString(),
  }
}
