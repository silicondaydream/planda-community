import { PROJECT_COLORS, tidyColumns, type Block, type Db, type Project, type ProjectColor } from './model'

/**
 * Pages inside pages, like Notion, kept to three levels: Notes › page › page. A page is a
 * project (its `blocks`, its view, its icon); `parentId` says which page it's inside (none:
 * right under Notes). The page it's inside links to it with a `page` line, so it's opened
 * from there, wherever that line is on the page.
 *
 * Nothing is ever lost from view: a page with no line in the page it's inside (one made
 * elsewhere, a project from before pages nested, a page moved, a line deleted) is shown
 * at the end of that page, as tasks with no line are on a project's page (ops.ts).
 */

/** Whether a page is in the trash: itself, or the page it's inside. */
export function inTrash(db: Db, p: Project | undefined): boolean {
  if (!p) return false
  if (p.trashedAt) return true
  const parent = p.parentId ? db.projects.find((x) => x.id === p.parentId) : undefined
  return Boolean(parent?.trashedAt)
}

/** Pages a page holds; `null` is Notes. In your order. Not those in the trash. */
export function childPages(db: Db, parentId: string | null): Project[] {
  return db.projects
    .filter((p) => p.id !== 'inbox' && !p.system && !inTrash(db, p) && (parentId === null ? !p.parentId : p.parentId === parentId))
    .sort((a, b) => a.order - b.order)
}

/** How deep a page is: 0 for Notes, 1 right under it, 2 inside one of those. */
export const depthOf = (db: Db, id: string | null): number => {
  if (id === null) return 0
  const p = db.projects.find((x) => x.id === id)
  return p?.parentId ? 2 : 1
}

/**
 * Whether a page can hold pages: Notes, and pages right under it (not the third level). A
 * shared page can: what's made inside it is shared with it (shareDoc.ts).
 */
export const canHoldPages = (db: Db, id: string | null) => depthOf(db, id) < 2

/** The shared page a page belongs to: itself, if it's shared, or the shared page it's inside. */
export function sharedRoot(db: Db, id: string): Project | undefined {
  let p = db.projects.find((x) => x.id === id)
  for (let k = 0; p && k < 3; k++) {
    if (p.shareId) return p
    const up = p.parentId
    p = up ? db.projects.find((x) => x.id === up) : undefined
  }
  return undefined
}

/** A page's line in the page it's inside, made when it has none yet (a stable id). */
export const pageLine = (p: Pick<Project, 'id' | 'name'>): Block => ({ id: `pg_${p.id}`, type: 'page', text: p.name.slice(0, 80), pageId: p.id })

/** A page's lines, with a line at the end for each page inside it that has none. */
export function withChildPages(blocks: Block[], children: Project[]): Block[] {
  const linked = new Set(blocks.filter((b) => b.type === 'page' && b.pageId).map((b) => b.pageId))
  const missing = children.filter((c) => !linked.has(c.id))
  if (!missing.length) return blocks
  // An empty last line (a page's first) stays last, to type in.
  const last = blocks[blocks.length - 1]
  const keepLast = last && last.type === 'p' && !last.text.trim() && !last.group && blocks.length > 1
  const body = keepLast ? blocks.slice(0, -1) : blocks.length === 1 && last.type === 'p' && !last.text.trim() ? [] : blocks
  return tidyColumns([...body, ...missing.map(pageLine), ...(keepLast ? [last] : [])])
}

/**
 * Notes as it shows: its lines, and (with pages nesting) every page right under it that
 * isn't linked yet, after a Pages heading the first time there are any.
 */
export function notesBlocks(db: Db, nested: boolean): Block[] {
  const blocks = db.pages[0]?.blocks ?? []
  if (!nested) return blocks
  const children = childPages(db, null)
  const out = withChildPages(blocks, children)
  if (out === blocks) return blocks
  // The first time Notes takes in pages (projects from before), they go under a heading.
  if (blocks.some((b) => b.type === 'page')) return out
  const at = out.findIndex((b) => b.type === 'page')
  return [...out.slice(0, at), { id: 'pg-notes-pages', type: 'h2', text: 'Pages' }, ...out.slice(at)]
}

/**
 * A new page inside another (or Notes, `null`). The id is made outside `mutate` (a shared
 * page's edit runs once per copy). Refuses past the third level. Returns the page.
 */
export function addPage(db: Db, parentId: string | null, id: string, name = 'Untitled'): Project | null {
  if (!canHoldPages(db, parentId)) return null
  const existing = db.projects.find((p) => p.id === id)
  if (existing) return existing
  const colors = Object.keys(PROJECT_COLORS) as ProjectColor[]
  const page: Project = {
    id,
    name: name.trim().slice(0, 80) || 'Untitled',
    color: colors[db.projects.length % colors.length],
    order: Math.max(0, ...db.projects.map((p) => p.order)) + 1,
    blocks: [{ id: `${id}-start`, type: 'p', text: '' }],
    // New pages wear their icon on nothing (clear), not on a colored tile; older ones keep theirs.
    clear: true,
    ...(parentId ? { parentId } : {}),
  }
  db.projects.push(page)
  return page
}

/** Where a page can go: Notes, or a page right under Notes (not itself; not if it holds pages). */
export function moveTargets(db: Db, id: string): { id: string | null; name: string }[] {
  const p = db.projects.find((x) => x.id === id)
  // A page shared with you (or inside one) lives in the share: where it sits isn't yours to keep.
  if (!p || p.id.startsWith('share-') || sharedRoot(db, id)?.id.startsWith('share-')) return []
  const holds = childPages(db, id).length > 0
  const out: { id: string | null; name: string }[] = []
  if (p.parentId) out.push({ id: null, name: 'Notes' })
  // A shared page never goes inside another (shares don't nest); anything else may go into one, and is shared with it.
  if (!holds) for (const c of childPages(db, null)) if (c.id !== id && c.id !== p.parentId && canHoldPages(db, c.id) && !(p.shareId && sharedRoot(db, c.id))) out.push({ id: c.id, name: c.name })
  return out
}

/** The lines of the page a page is inside: Notes, or that project. */
function parentBlocks(db: Db, parentId: string | null): { get: () => Block[]; set: (b: Block[]) => void } | null {
  if (parentId === null) {
    const notes = db.pages[0]
    return notes ? { get: () => notes.blocks, set: (b) => ((notes.blocks = b), (notes.updatedAt = new Date().toISOString())) } : null
  }
  const p = db.projects.find((x) => x.id === parentId)
  return p ? { get: () => p.blocks ?? [], set: (b) => (p.blocks = b) } : null
}

/** A page's line taken out of the page it was inside. */
function unlink(db: Db, parentId: string | null, id: string) {
  const at = parentBlocks(db, parentId)
  if (!at) return
  const before = at.get()
  const after = before.filter((b) => !(b.type === 'page' && b.pageId === id))
  if (after.length !== before.length) at.set(after.length ? tidyColumns(after) : [{ id: `${parentId ?? 'notes'}-start`, type: 'p', text: '' }])
}

/** A page moved inside another (or to Notes): its line goes from the old one to the end of the new. */
export function movePage(db: Db, id: string, to: string | null): boolean {
  const p = db.projects.find((x) => x.id === id)
  if (!p || !moveTargets(db, id).some((t) => t.id === to)) return false
  unlink(db, p.parentId ?? null, id)
  if (to) p.parentId = to
  else delete p.parentId
  const at = parentBlocks(db, to)
  if (at) at.set(withChildPages(at.get(), [p]))
  return true
}

/**
 * Before a page is deleted: the pages inside it move up into the page it was inside (so
 * deleting a page never deletes another), and its line goes from that page.
 */
export function releasePage(db: Db, id: string) {
  const p = db.projects.find((x) => x.id === id)
  if (!p) return
  const up = p.parentId ?? null
  unlink(db, up, id)
  const kids = childPages(db, id)
  for (const k of kids) {
    if (up) k.parentId = up
    else delete k.parentId
  }
  const at = parentBlocks(db, up)
  if (at && kids.length) at.set(withChildPages(at.get(), kids))
}

/** The pages above one, from Notes down (for the trail over a page). */
export function trailOf(db: Db, id: string): { id: string | null; name: string }[] {
  const p = db.projects.find((x) => x.id === id)
  if (!p) return []
  const out: { id: string | null; name: string }[] = [{ id: null, name: 'Notes' }]
  const parent = p.parentId ? db.projects.find((x) => x.id === p.parentId) : undefined
  if (parent) out.push({ id: parent.id, name: parent.name })
  return out
}

/** Whether a page can go to the trash: not the Inbox, not a shared page (stop sharing first). */
export const canTrash = (p: Project | undefined) => Boolean(p && !p.system && p.id !== 'inbox' && !p.shareId && !p.id.startsWith('share-'))

/**
 * A page to the trash (the ⋯ menu's Delete, or its line deleted): its line leaves the
 * page it's in, the pages inside it go with it (hidden while it's there), and its older
 * open tasks go to the trash with the same time, so restoring brings them all back.
 * Returns whether it went.
 */
export function trashPage(db: Db, id: string, now: string): boolean {
  const p = db.projects.find((x) => x.id === id)
  if (!canTrash(p) || p!.trashedAt) return false
  unlink(db, p!.parentId ?? null, id)
  p!.trashedAt = now
  for (const t of db.tasks) if (t.projectId === id && !t.trashedAt) t.trashedAt = now
  return true
}
/** The ⋯ menu's Delete: the page goes to the trash. */
export const deleteProject = trashPage

/**
 * A page back from the trash, with what went with it (the pages inside it, its tasks).
 * Its line goes back where it was (`at`: its place in the page it's in), or at the end
 * of that page; if that page is gone or in the trash itself, it comes back under Notes.
 */
export function restorePage(db: Db, id: string, at?: number): boolean {
  const p = db.projects.find((x) => x.id === id)
  if (!p?.trashedAt) return false
  const when = p.trashedAt
  delete p.trashedAt
  for (const t of db.tasks) if (t.projectId === id && t.trashedAt === when) t.trashedAt = null
  const parent = p.parentId ? db.projects.find((x) => x.id === p.parentId) : undefined
  if (p.parentId && (!parent || inTrash(db, parent))) delete p.parentId
  const page = parentBlocks(db, p.parentId ?? null)
  if (page && at !== undefined) {
    const blocks = page.get()
    if (!blocks.some((b) => b.type === 'page' && b.pageId === id)) {
      const i = Math.max(0, Math.min(at, blocks.length))
      page.set(tidyColumns([...blocks.slice(0, i), pageLine(p), ...blocks.slice(i)]))
    }
  }
  return true
}

/** Pages in the trash (not those inside one that's there), newest first. */
export const trashedPages = (db: Db) => db.projects.filter((p) => p.trashedAt).sort((a, b) => b.trashedAt!.localeCompare(a.trashedAt!))

/** Pages whose time in the trash is up (`hours`: the trash setting; 0 keeps them). */
export function expiredPages(db: Db, hours: number, now = Date.now()): string[] {
  if (hours <= 0) return []
  return trashedPages(db).filter((p) => Date.parse(p.trashedAt!) + hours * 3_600_000 <= now).map((p) => p.id)
}

/** Pages gone for good (from the trash), with the pages inside them. */
export function purgePages(db: Db, ids: string[]) {
  const gone = new Set(ids)
  for (const p of db.projects) if (p.parentId && gone.has(p.parentId)) gone.add(p.id)
  db.projects = db.projects.filter((p) => !gone.has(p.id))
  for (const t of db.tasks) if (gone.has(t.projectId)) t.projectId = 'inbox'
}

/**
 * A page saved from its editor: page lines it no longer has send their pages to the
 * trash, and lines that came back (⌘Z, a paste) bring theirs back. `before` is what the
 * editor showed until now. Only pages that live in this page count (a line copied from
 * elsewhere is just a link). Returns the pages trashed, with where their lines were.
 */
export function syncPageLines(db: Db, parentId: string | null, before: Block[], after: Block[], now: string): { id: string; name: string; at: number }[] {
  const ids = (blocks: Block[]) => new Set(blocks.flatMap((b) => (b.type === 'page' && b.pageId ? [b.pageId] : [])))
  const had = ids(before)
  const has = ids(after)
  const here = (p: Project | undefined) => p && (p.parentId ?? null) === parentId
  const out: { id: string; name: string; at: number }[] = []
  for (const id of had) {
    if (has.has(id)) continue
    const p = db.projects.find((x) => x.id === id)
    if (!here(p) || !canTrash(p) || p!.trashedAt) continue
    const at = before.findIndex((b) => b.type === 'page' && b.pageId === id)
    p!.trashedAt = now
    for (const t of db.tasks) if (t.projectId === id && !t.trashedAt) t.trashedAt = now
    out.push({ id, name: p!.name, at })
  }
  // A line for a page in the trash (back by ⌘Z or a paste, whatever was shown before): the page comes back.
  for (const id of has) {
    const p = db.projects.find((x) => x.id === id)
    if (p?.trashedAt && here(p)) restorePage(db, id)
  }
  return out
}

/** Whether page `id` can be dropped onto page `into`'s line to go inside it. */
export const canNest = (db: Db, id: string, into: string) => id !== into && moveTargets(db, id).some((t) => t.id === into)

/** The pages a copy of page `id` is made of: it, then the pages inside it (ids to make outside `mutate`). */
export const pagesToCopy = (db: Db, id: string) => [id, ...childPages(db, id).map((c) => c.id)]

/**
 * A copy of a page (a duplicated page line), with the pages inside it copied too, so
 * changing one never changes the other: its own lines (new ids; to-dos that were tasks
 * are plain to-dos), its icon and view, named "… (copy)", beside it in the same page,
 * its line right after the original's. `ids` maps each page in pagesToCopy to its copy's
 * id (made outside `mutate`: a shared page's edit runs once per copy). Not shared.
 */
export function copyPage(db: Db, id: string, ids: Record<string, string>): Project | null {
  const src = db.projects.find((p) => p.id === id)
  const to = ids[id]
  if (!src || src.system || !to || db.projects.some((p) => p.id === to)) return null
  const up = src.parentId ?? null
  if (!canHoldPages(db, up)) return null
  const order = Math.max(0, ...db.projects.map((p) => p.order))
  const lines = (blocks: Block[], pageId: string): Block[] =>
    tidyColumns(
      blocks.map(({ taskId: _t, ...b }, i) => {
        const line: Block = { ...b, id: `${pageId}_${i}`, ...(b.rows ? { rows: b.rows.map((r) => [...r]) } : {}) }
        // A page inside it points at that page's copy.
        if (b.type === 'page' && b.pageId && ids[b.pageId]) Object.assign(line, { id: `pg_${ids[b.pageId]}`, pageId: ids[b.pageId] })
        return line
      }),
    )
  const made: Project[] = []
  for (const [k, from] of pagesToCopy(db, id).entries()) {
    const p = db.projects.find((x) => x.id === from)
    const pid = ids[from]
    if (!p || !pid) continue
    const { shareId: _s, sections: _x, ...rest } = p
    made.push({
      ...rest,
      id: pid,
      name: from === id ? `${p.name} (copy)`.slice(0, 80) : p.name,
      order: order + 1 + k,
      blocks: lines(p.blocks ?? [{ id: 'start', type: 'p', text: '' }], pid),
      ...(from === id ? (up ? { parentId: up } : {}) : { parentId: to }),
    })
    if (from === id && !up) delete made[made.length - 1].parentId
  }
  db.projects.push(...made)
  // Its line, right after the original's (or at the end of the page, if that had none).
  const at = parentBlocks(db, up)
  if (at) {
    const blocks = at.get()
    const i = blocks.findIndex((b) => b.type === 'page' && b.pageId === id)
    const line: Block = { ...pageLine(made[0]), ...(i >= 0 && blocks[i].group ? { group: blocks[i].group, col: blocks[i].col } : {}), ...(i >= 0 && blocks[i].indent ? { indent: blocks[i].indent } : {}) }
    at.set(i >= 0 ? tidyColumns([...blocks.slice(0, i + 1), line, ...blocks.slice(i + 1)]) : withChildPages(blocks, [made[0]]))
  }
  return made[0]
}
