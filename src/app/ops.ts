import { isCrossed } from './flush'
import { asLine, newId, tidyColumns, type Block, type Db, type Task } from './model'
import { plainText } from './notes/inline'
import { sortTasks } from './selectors'
import { childPages, withChildPages } from './pages'
import { nextDue } from './repeat'

/**
 * Changes to the list as plain functions on a draft, so the app, the keyboard and the
 * tests all do exactly the same thing.
 */

/** A task's note line, if it came from one. */
function noteBlock(d: Db, t: Task) {
  if (!t.noteRef) return undefined
  return d.pages.find((p) => p.id === t.noteRef!.pageId)?.blocks.find((b) => b.id === t.noteRef!.blockId)
}

/**
 * Checks a task. Open → crossed off (or straight to the trash, per Settings); crossed →
 * open again. A repeating task also adds its next one when it's finished. A task made
 * from a note keeps its line's checkbox in step. Returns the id of a new repeat, if any.
 */
export function toggleDone(d: Db, id: string, now = new Date(), today?: string): string | null {
  const t = d.tasks.find((x) => x.id === id)
  if (!t) return null
  const stamp = now.toISOString()
  if (t.completedAt && !t.trashedAt) {
    t.completedAt = null
    const b = noteBlock(d, t)
    if (b) b.checked = false
    return null
  }
  t.completedAt = stamp
  if (d.settings.onComplete === 'trash') t.trashedAt = stamp
  const b = noteBlock(d, t)
  if (b) b.checked = true
  if (!t.repeat) return null
  // The next one, with a fresh checklist.
  const next: Task = {
    ...structuredClone(t),
    id: newId(),
    due: nextDue(t.repeat, t.due, today),
    completedAt: null,
    trashedAt: null,
    createdAt: stamp,
    order: t.order + 0.5,
    ...(t.subtasks ? { subtasks: t.subtasks.map((s) => ({ ...s, done: false })) } : {}),
  }
  delete next.noteRef
  d.tasks.push(next)
  return next.id
}

/** Crossed-off tasks (these ids, or all of them) into the trash. Returns how many moved. */
export function cleanUp(d: Db, ids?: string[], now = new Date()): number {
  let n = 0
  for (const t of d.tasks) {
    if (!isCrossed(t) || (ids && !ids.includes(t.id))) continue
    t.trashedAt = now.toISOString()
    n++
  }
  return n
}

/** A note line's checkbox ticked: its task (if it has one) follows. */
export function setBlockChecked(d: Db, pageId: string, blockId: string, checked: boolean, now = new Date()) {
  const page = d.pages.find((p) => p.id === pageId)
  const b = page?.blocks.find((x) => x.id === blockId)
  if (!b) return
  b.checked = checked
  const t = b.taskId ? d.tasks.find((x) => x.id === b.taskId && !x.trashedAt) : undefined
  if (!t) return
  if (checked && !t.completedAt) t.completedAt = now.toISOString()
  if (!checked && t.completedAt) t.completedAt = null
}

/**
 * Drag-and-drop in a project: `id` moves to just before `beforeId` (or the end), and
 * the project's order is renumbered so it stays tidy. `section` (when given) is where it
 * lands: a section's id, or null for the top of the project.
 */
export function moveTask(d: Db, id: string, projectId: string, beforeId: string | null, section?: string | null) {
  const t = d.tasks.find((x) => x.id === id)
  if (!t) return
  if (t.projectId !== projectId) delete t.sectionId
  t.projectId = projectId
  if (section !== undefined) {
    if (section) t.sectionId = section
    else delete t.sectionId
  }
  const list = d.tasks
    .filter((x) => x.projectId === projectId && !x.trashedAt && !x.completedAt && x.id !== id)
    .sort((a, b) => a.order - b.order)
  const at = beforeId ? list.findIndex((x) => x.id === beforeId) : -1
  // Dropped at the end of a section: after that section's last task.
  const end = section !== undefined && !beforeId ? list.reduce((last, x, i) => ((x.sectionId ?? null) === (section ?? null) ? i + 1 : last), -1) : -1
  list.splice(at >= 0 ? at : end >= 0 ? end : list.length, 0, t)
  list.forEach((x, i) => (x.order = i + 1))
}

/* ---------- sections ---------- */

/** Adds a section. Pass the id in: a shared project's edit runs once per copy, so it must be the same each time. */
export function addSection(d: Db, projectId: string, id: string, name = '') {
  const p = d.projects.find((x) => x.id === projectId)
  if (!p || p.sections?.some((x) => x.id === id)) return
  p.sections = [...(p.sections ?? []), { id, name }]
}

export function renameSection(d: Db, projectId: string, sectionId: string, name: string) {
  const sec = d.projects.find((x) => x.id === projectId)?.sections?.find((x) => x.id === sectionId)
  if (sec) sec.name = name.slice(0, 80)
}

/** Removes a section; its tasks go back to the top of the project. */
export function deleteSection(d: Db, projectId: string, sectionId: string) {
  const p = d.projects.find((x) => x.id === projectId)
  if (!p?.sections) return
  p.sections = p.sections.filter((x) => x.id !== sectionId)
  if (!p.sections.length) delete p.sections
  for (const t of d.tasks) if (t.projectId === projectId && t.sectionId === sectionId) delete t.sectionId
}

/** Moves a section up or down among its project's sections. */
export function moveSection(d: Db, projectId: string, sectionId: string, by: -1 | 1) {
  const list = d.projects.find((x) => x.id === projectId)?.sections
  const i = list?.findIndex((x) => x.id === sectionId) ?? -1
  if (!list || i < 0 || !list[i + by]) return
  ;[list[i], list[i + by]] = [list[i + by], list[i]]
}

/** A subtask in a task's checklist, checked or not, right from the list. */
export function toggleSubtask(d: Db, taskId: string, subId: string) {
  const s = d.tasks.find((x) => x.id === taskId)?.subtasks?.find((x) => x.id === subId)
  if (s) s.done = !s.done
}

/* ---------- a project as a page ---------- */

/**
 * A project's page as it shows: its stored lines, with its tasks in step. A task's line
 * takes the task's name (when it's been renamed elsewhere) and its tick; a line whose
 * task has gone (deleted, moved to another project) goes; and tasks with no line yet
 * (added from Today, or another device) join at the end. Lines get stable ids, so
 * drawing it twice gives the same page.
 */
export function projectBlocks(db: Db, projectId: string, showDone = true): Block[] {
  const p = db.projects.find((x) => x.id === projectId)
  const own = new Map(db.tasks.filter((t) => t.projectId === projectId && !t.trashedAt).map((t) => [t.id, t]))
  const out: Block[] = []
  const placed = new Set<string>()
  for (const b of p?.blocks ?? []) {
    if (!b.taskId) {
      out.push(b)
      continue
    }
    const t = own.get(b.taskId)
    if (!t || placed.has(t.id)) continue
    placed.add(t.id)
    if (!showDone && t.completedAt) continue
    const { checked: _c, ...rest } = b
    out.push({ ...rest, type: 'todo', text: plainText(b.text).trim() === t.content.trim() ? b.text : asLine(t.content), ...(t.completedAt ? { checked: true } : {}) })
  }
  for (const t of sortTasks([...own.values()].filter((x) => !placed.has(x.id) && (showDone || !x.completedAt)))) {
    out.push({ id: `tl_${t.id}`, type: 'todo', text: asLine(t.content), taskId: t.id, ...(t.completedAt ? { checked: true } : {}) })
  }
  if (!out.length) out.push({ id: `${projectId}-start`, type: 'todo', text: '' })
  // Pages inside this one with no line here yet show at its end (pages.ts).
  return withChildPages(tidyColumns(out), childPages(db, projectId))
}

/**
 * A project's page saved: its lines are kept, and its tasks follow them. A page never
 * makes a task (a to-do pointing at no task is a plain to-do); a to-do's words rename its task and its tick crosses it
 * off; a line turned into something else, or deleted (a task in `had` with no line now),
 * sends its task to the trash. Tasks take the page's order. Lines for tasks that left
 * the project meanwhile are dropped; a line brought back (undo) brings its task back.
 */
export function saveProjectPage(d: Db, projectId: string, blocks: Block[], had: string[], now = new Date()) {
  const p = d.projects.find((x) => x.id === projectId)
  if (!p) return
  const stamp = now.toISOString()
  const byId = new Map(d.tasks.map((t) => [t.id, t]))
  const kept: Block[] = []
  const present = new Set<string>()
  let order = 0
  for (const b of blocks) {
    if (!b.taskId) {
      kept.push(b)
      continue
    }
    const t = byId.get(b.taskId)
    const words = plainText(b.text).trim().slice(0, 500)
    if (b.type !== 'todo') {
      // No longer a to-do: no longer a task.
      if (t && t.projectId === projectId && !t.trashedAt) t.trashedAt = stamp
      const { taskId: _t, checked: _c, ...line } = b
      kept.push(line)
      continue
    }
    if (!t) {
      // A page never makes tasks (pages are pages): a line pointing at no task is a plain to-do.
      const { taskId: _t, ...line } = b
      kept.push(line)
      continue
    }
    if (t.projectId !== projectId || present.has(t.id)) continue
    if (t.trashedAt) {
      // Trashed elsewhere while it was here: it goes. Not here before (undo): it's back.
      if (had.includes(t.id)) continue
      t.trashedAt = null
    }
    if (words && words !== t.content) t.content = words
    if (b.checked && !t.completedAt) t.completedAt = stamp
    if (!b.checked && t.completedAt) t.completedAt = null
    t.order = ++order
    present.add(t.id)
    kept.push(b)
  }
  for (const id of had) {
    if (present.has(id)) continue
    const t = byId.get(id)
    if (t && t.projectId === projectId && !t.trashedAt) t.trashedAt = stamp
  }
  p.blocks = kept
}

/**
 * A project's tasks made plain to-dos on its page, as pages are meant to be: each task's
 * line stays where it is (tasks with no line yet join at the end), keeps its words and
 * its tick, and takes the task's checklist (as to-dos) and notes indented under it. The
 * tasks themselves go (not to the trash: they're the page's lines now). Returns how many.
 */
export function tasksToTodos(d: Db, projectId: string): number {
  const p = d.projects.find((x) => x.id === projectId)
  if (!p) return 0
  const live = d.tasks.filter((t) => t.projectId === projectId && !t.trashedAt)
  if (!live.length) return 0
  const byId = new Map(live.map((t) => [t.id, t]))
  const out: Block[] = []
  for (const b of projectBlocks(d, projectId, true)) {
    const t = b.taskId ? byId.get(b.taskId) : undefined
    const { taskId: _t, ...line } = b
    out.push(line)
    if (!t) continue
    const depth = (b.indent ?? 0) + 1
    const pad = depth > 4 ? {} : { indent: Math.min(4, depth) }
    for (const sub of t.subtasks ?? []) if (sub.text.trim()) out.push({ id: `${b.id}_s_${sub.id}`, type: 'todo', text: asLine(sub.text.trim()), ...(sub.done ? { checked: true } : {}), ...pad })
    t.description
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean)
      .forEach((text, i) => out.push({ id: `${b.id}_d${i}`, type: 'p', text: asLine(text), ...pad }))
  }
  p.blocks = tidyColumns(out)
  d.tasks = d.tasks.filter((t) => !byId.has(t.id))
  return live.length
}

/* ---------- a project as a board ---------- */

/** A heading that starts a board column. */
const isHeading = (b: Block) => b.type === 'h1' || b.type === 'h2' || b.type === 'h3'

export interface BoardColumn {
  /** The heading line's id, or '' for the to-dos above the first heading. */
  id: string
  title: string
  cards: Block[]
}

/**
 * The lines that belong to the card at `i`: those right after it, indented deeper than
 * it (its notes and its checklist), up to the next line that isn't. Returns where they
 * end (exclusive), so `blocks.slice(i + 1, cardEnd(blocks, i))` is what's inside it.
 */
export function cardEnd(blocks: Block[], i: number): number {
  const depth = blocks[i]?.indent ?? 0
  let j = i + 1
  while (j < blocks.length && !isHeading(blocks[j]) && (blocks[j].indent ?? 0) > depth) j++
  return j
}

/** What's inside a card: its lines, a level shallower (the card's own level is 0). */
export function cardInside(blocks: Block[], id: string): Block[] {
  const i = blocks.findIndex((b) => b.id === id)
  if (i < 0) return []
  const base = (blocks[i].indent ?? 0) + 1
  return blocks.slice(i + 1, cardEnd(blocks, i)).map((b) => shift(b, -base))
}

/** A line moved in or out by `by` levels (0–4). */
function shift(b: Block, by: number): Block {
  const { indent: _i, ...rest } = b
  const n = Math.max(0, Math.min(4, (b.indent ?? 0) + by))
  return n ? { ...rest, indent: n } : rest
}

/** A card's checklist (the to-dos inside it): how many are ticked, of how many. */
export function cardChecklist(blocks: Block[], id: string): { done: number; total: number } {
  const inside = cardInside(blocks, id).filter((b) => b.type === 'todo' && plainText(b.text).trim())
  return { done: inside.filter((b) => b.checked).length, total: inside.length }
}

/**
 * A card's inside replaced: `inside` are its lines at level 0 and up (cardInside's
 * shape); they go back under the card, a level deeper than it.
 */
export function setCardInside(blocks: Block[], id: string, inside: Block[]): Block[] {
  const i = blocks.findIndex((b) => b.id === id)
  if (i < 0) return blocks
  const base = (blocks[i].indent ?? 0) + 1
  const lines = inside.map((b) => {
    const { group: _g, col: _c, w: _w, ...plain } = shift(b, base)
    return plain
  })
  return tidyColumns([...blocks.slice(0, i + 1), ...lines, ...blocks.slice(cardEnd(blocks, i))])
}

/** A card deleted, with everything inside it. */
export function removeCard(blocks: Block[], id: string): Block[] {
  const i = blocks.findIndex((b) => b.id === id)
  if (i < 0) return blocks
  return tidyColumns([...blocks.slice(0, i), ...blocks.slice(cardEnd(blocks, i))])
}

/**
 * A project's page as a board: one column per heading (h1–h3), holding the to-dos under
 * it, and "No heading" for those above the first (shown only when it has some, or the
 * page has no headings). A to-do indented under a card is part of that card (its
 * checklist), not a card of its own. The page stays the one stored shape: the board only
 * reads it.
 */
export function boardColumns(blocks: Block[]): BoardColumn[] {
  const top: BoardColumn = { id: '', title: 'No heading', cards: [] }
  const cols: BoardColumn[] = []
  let at = top
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (isHeading(b)) {
      at = { id: b.id, title: plainText(b.text).trim() || 'Untitled', cards: [] }
      cols.push(at)
    } else if (b.type === 'todo') {
      at.cards.push(b)
      // Its inside belongs to it.
      i = cardEnd(blocks, i) - 1
    }
  }
  return top.cards.length || !cols.length ? [top, ...cols] : cols
}

/** Where a column's lines end: the next heading after it (or the page's end). */
export function columnEnd(blocks: Block[], column: string): number {
  const start = column ? blocks.findIndex((b) => b.id === column) : -1
  if (column && start < 0) return blocks.length
  const next = blocks.findIndex((b, i) => i > start && isHeading(b))
  return next < 0 ? blocks.length : next
}

/**
 * A card moved on the board: its line goes into the column `column`, just before the
 * card `before` (or after that column's last line). Out of any row of columns, as it
 * leaves its place. Returns a new list (the same one if nothing moved).
 */
export function moveCard(blocks: Block[], id: string, column: string, before: string | null): Block[] {
  const i = blocks.findIndex((b) => b.id === id)
  if (i < 0 || id === before) return blocks
  const end = cardEnd(blocks, i)
  // The card and what's inside it travel together; the card lands at the top level.
  const depth = blocks[i].indent ?? 0
  const span = blocks.slice(i, end).map((b) => {
    const { group: _g, col: _c, w: _w, ...plain } = shift(b, -depth)
    return plain
  })
  if (before && span.some((b) => b.id === before)) return blocks
  const rest = [...blocks.slice(0, i), ...blocks.slice(end)]
  let at = before ? rest.findIndex((b) => b.id === before) : -1
  if (at < 0) {
    at = columnEnd(rest, column)
    // Before any empty lines that end the column, so it lands with the other cards.
    while (at > 0 && rest[at - 1].type === 'p' && !rest[at - 1].text.trim() && !isHeading(rest[at - 1]) && rest[at - 1].id !== column) at--
  }
  const out = [...rest.slice(0, at), ...span, ...rest.slice(at)]
  return tidyColumns(out)
}

/** A new to-do at the end of a board column. Pass the id in (made outside `mutate`). */
export function addCard(blocks: Block[], column: string, id: string, text: string): Block[] {
  const at = columnEnd(blocks, column)
  // A page that's only its first empty line: the card takes its place.
  const only = blocks.length === 1 && !blocks[0].text.trim() && !blocks[0].taskId
  if (only && !column) return [{ id, type: 'todo', text }]
  return tidyColumns([...blocks.slice(0, at), { id, type: 'todo', text }, ...blocks.slice(at)])
}

/** A new column: a heading at the end of the page. */
export function addBoardColumn(blocks: Block[], id: string, title: string): Block[] {
  const only = blocks.length === 1 && !blocks[0].text.trim() && !blocks[0].taskId
  return [...(only ? [] : blocks), { id, type: 'h2', text: title }]
}

/** The statuses a board starts with, if you don't name your own. */
export const BOARD_STARTERS = ['To do', 'Doing', 'Done']

/** A column whose cards are finished: one named Done (or Complete, Finished, Shipped…). */
export const isDoneTitle = (title: string) => /^(done|complete[d]?|finished|shipped|closed)$/i.test(title.trim())

/** The board's Done column, if it has one (the last such, if several). */
export function doneColumn(columns: BoardColumn[]): BoardColumn | undefined {
  return [...columns].reverse().find((c) => c.id && isDoneTitle(c.title))
}

/**
 * Turns a page into a board with these columns: the first heading goes at the top, so
 * the to-dos already on the page start in it; the others go at the end. Ids made outside.
 */
export function setUpBoard(blocks: Block[], titles: string[], ids: string[]): Block[] {
  const names = titles.map((t) => t.trim()).filter(Boolean)
  if (!names.length) return blocks
  const only = blocks.length === 1 && !blocks[0].text.trim() && !blocks[0].taskId
  const body = only ? [] : blocks
  const heads = names.map((text, i): Block => ({ id: ids[i], type: 'h2', text }))
  let out: Block[] = [heads[0], ...body, ...heads.slice(1)]
  // With a Done column, what's already ticked starts there.
  const done = heads.slice(1).reverse().find((h) => isDoneTitle(h.text))
  if (done) for (const b of body) if (b.type === 'todo' && b.checked) out = moveCard(out, b.id, done.id, null)
  return out
}

/**
 * A card moved on the board, the kanban way: into the Done column it's ticked, out of it
 * unticked. Otherwise just `moveCard`.
 */
export function moveCardOnBoard(blocks: Block[], id: string, column: string, before: string | null): Block[] {
  const done = doneColumn(boardColumns(blocks))
  const from = boardColumns(blocks).find((c) => c.cards.some((x) => x.id === id))
  const moved = moveCard(blocks, id, column, before)
  if (!done || from?.id === column) return moved
  const into = column === done.id
  const out = from?.id === done.id
  if (!into && !out) return moved
  return moved.map((b) => (b.id === id ? { ...b, checked: into } : b))
}

/** A column renamed: its heading's words. */
export const renameColumn = (blocks: Block[], column: string, title: string): Block[] =>
  blocks.map((b) => (b.id === column && isHeading(b) ? { ...b, text: title } : b))

/**
 * A column moved one place left (-1) or right (+1): its heading and everything under it
 * swap with the neighboring column's. "No heading" (the page's top) never moves.
 */
export function moveColumn(blocks: Block[], column: string, by: -1 | 1): Block[] {
  const starts = blocks.flatMap((b, i) => (isHeading(b) ? [i] : []))
  const k = starts.findIndex((i) => blocks[i].id === column)
  const j = k + by
  if (k < 0 || j < 0 || j >= starts.length) return blocks
  const [a, b] = by < 0 ? [j, k] : [k, j]
  const range = (n: number) => [starts[n], n + 1 < starts.length ? starts[n + 1] : blocks.length] as const
  const [a0, a1] = range(a)
  const [b0, b1] = range(b)
  return [...blocks.slice(0, a0), ...blocks.slice(b0, b1), ...blocks.slice(a0, a1), ...blocks.slice(b1)]
}

/** A column removed: its heading goes, and its cards join the column before it. */
export const removeColumn = (blocks: Block[], column: string): Block[] => blocks.filter((b) => !(b.id === column && isHeading(b)))
