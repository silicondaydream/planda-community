import { CALLOUT_TONES, newId, tableRows, tidyColumns, type Block, type BlockType, type CalloutTone } from '../model'
import { blockToMarkdown, CODE_LANG } from './markdown'
import { parseInline, serialiseInline, type Mark } from './inline'

/**
 * The notes page as the editor (TipTap / ProseMirror) holds it, and back. What's stored
 * doesn't change: one flat list of lines (`Block[]`), so sync, merging and older notes
 * work as before. The editor's document is the same lines, with rows of columns as
 * `columns` › `column` › lines:
 *
 *   doc     (line | divider | object | columns)+
 *   columns column{2,3}            attrs: group
 *   column  (line | divider | object)+   attrs: width (percent, or null for even; stored as `w` on its lines)
 *   line    text*                  attrs: id, kind, indent, checked, taskId, emoji, tone, lang
 *                                  (text with marks: bold, italic, highlight, code, link; stored as markdown;
 *                                  a code line's text is the code exactly, no marks)
 *   divider                        attrs: id
 *   object                         attrs: id, kind (table, toc, bookmark, page), rows, url, page, title
 *
 * Pure functions on plain JSON, so the tests don't need a browser.
 */

export interface PMNode {
  type: string
  attrs?: Record<string, unknown>
  content?: PMNode[]
  text?: string
  marks?: { type: string; attrs?: Record<string, unknown> }[]
}

/** A line's stored words (a little markdown: inline.ts) as text nodes with marks. */
const textNodes = (text: string): PMNode[] =>
  parseInline(text).map((r) => ({ type: 'text', text: r.text, ...(r.marks.length ? { marks: r.marks.map((m) => (m.type === 'link' ? { type: 'link', attrs: { href: m.href } } : { type: m.type })) } : {}) }))

export const LINE_KINDS: BlockType[] = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'todo', 'bullet', 'numbered', 'quote', 'callout', 'code', 'toggle']
export const OBJECT_KINDS: BlockType[] = ['table', 'toc', 'bookmark', 'page']

function lineNode(b: Block): PMNode {
  if (b.type === 'divider') return { type: 'divider', attrs: { id: b.id } }
  if (OBJECT_KINDS.includes(b.type))
    return { type: 'object', attrs: { id: b.id, kind: b.type, rows: b.type === 'table' ? tableRows(b.rows) : null, url: b.type === 'bookmark' ? b.text : null, page: b.type === 'page' ? (b.pageId ?? null) : null, title: b.type === 'page' ? b.text : null } }
  return {
    type: 'line',
    attrs: { id: b.id, kind: b.type, indent: b.indent ?? 0, checked: Boolean(b.checked), taskId: b.taskId ?? null, emoji: b.emoji ?? null, tone: b.tone ?? null, ...(b.type === 'code' && b.lang ? { lang: b.lang } : {}) },
    // A code block's text is the code itself: no marks.
    ...(b.text ? { content: b.type === 'code' ? [{ type: 'text', text: b.text }] : textNodes(b.text) } : {}),
  }
}

/** Stored lines → the editor's document. */
export function blocksToDoc(blocks: Block[]): PMNode {
  const content: PMNode[] = []
  for (const b of tidyColumns(blocks.length ? blocks : [{ id: newId(), type: 'p', text: '' }])) {
    if (!b.group) {
      content.push(lineNode(b))
      continue
    }
    const last = content[content.length - 1]
    const row = last?.type === 'columns' && last.attrs?.group === b.group ? last : null
    const cols = row ?? { type: 'columns', attrs: { group: b.group }, content: [] }
    if (!row) content.push(cols)
    const c = b.col ?? 0
    while (cols.content!.length <= c) cols.content!.push({ type: 'column', attrs: { width: null }, content: [] })
    if (typeof b.w === 'number' && !cols.content![c].attrs?.width) cols.content![c].attrs = { width: b.w }
    cols.content![c].content!.push(lineNode(b))
  }
  // A row of columns always has its columns' lines, and at least two columns.
  for (const n of content) {
    if (n.type !== 'columns') continue
    for (const col of n.content!) if (!col.content!.length) col.content!.push(lineNode({ id: newId(), type: 'p', text: '' }))
    while (n.content!.length < 2) n.content!.push({ type: 'column', attrs: { width: null }, content: [lineNode({ id: newId(), type: 'p', text: '' })] })
  }
  return { type: 'doc', content }
}

const textOf = (n: PMNode) =>
  serialiseInline(
    (n.content ?? []).map((c) => ({
      text: c.text ?? '',
      marks: (c.marks ?? []).map((m): Mark => (m.type === 'link' ? { type: 'link', href: String(m.attrs?.href ?? '') } : { type: m.type as Mark['type'] })),
    })),
  )

function toBlock(n: PMNode, place?: { group: string; col: number; w?: number }): Block | null {
  const a = n.attrs ?? {}
  const id = typeof a.id === 'string' && a.id ? a.id : newId()
  if (n.type === 'divider') return { id, type: 'divider', text: '', ...(place ?? {}) }
  if (n.type === 'object') {
    const kind = OBJECT_KINDS.includes(a.kind as BlockType) ? (a.kind as BlockType) : null
    if (!kind) return null
    if (kind === 'table') return { id, type: 'table', text: '', rows: tableRows(a.rows), ...(place ?? {}) }
    if (kind === 'bookmark') return { id, type: 'bookmark', text: typeof a.url === 'string' ? a.url : '', ...(place ?? {}) }
    if (kind === 'page') return { id, type: 'page', text: typeof a.title === 'string' ? a.title : '', ...(typeof a.page === 'string' && a.page ? { pageId: a.page } : {}), ...(place ?? {}) }
    return { id, type: kind, text: '', ...(place ?? {}) }
  }
  if (n.type !== 'line') return null
  const kind = LINE_KINDS.includes(a.kind as never) ? (a.kind as BlockType) : 'p'
  const indent = Math.max(0, Math.min(4, Number(a.indent) || 0))
  return {
    id,
    type: kind,
    text: kind === 'code' ? (n.content ?? []).map((c) => c.text ?? '').join('') : textOf(n),
    ...(kind === 'code' && typeof a.lang === 'string' && CODE_LANG.test(a.lang) ? { lang: a.lang } : {}),
    ...(kind === 'todo' && a.checked ? { checked: true } : {}),
    ...(indent ? { indent } : {}),
    ...(typeof a.taskId === 'string' && a.taskId ? { taskId: a.taskId } : {}),
    ...(kind === 'callout' && typeof a.emoji === 'string' && a.emoji ? { emoji: a.emoji } : {}),
    ...(kind === 'callout' && CALLOUT_TONES.includes(a.tone as CalloutTone) && a.tone !== 'accent' ? { tone: a.tone as CalloutTone } : {}),
    ...(place ?? {}),
  }
}

/** The editor's document → stored lines (tidied, so columns are always valid). */
export function docToBlocks(doc: PMNode): Block[] {
  const out: Block[] = []
  for (const n of doc.content ?? []) {
    if (n.type === 'columns') {
      const group = typeof n.attrs?.group === 'string' && n.attrs.group ? n.attrs.group : newId()
      ;(n.content ?? []).forEach((col, c) => {
        const w = Number(col.attrs?.width) || 0
        for (const x of col.content ?? []) {
          const b = toBlock(x, { group, col: c, ...(w ? { w } : {}) })
          if (b) out.push(b)
        }
      })
    } else {
      const b = toBlock(n)
      if (b) out.push(b)
    }
  }
  const tidy = tidyColumns(out)
  return tidy.length ? tidy : [{ id: newId(), type: 'p', text: '' }]
}

/** Lines copied out of the editor, as markdown (what ⌘C puts on the clipboard). */
export const linesToMarkdown = (blocks: Block[]) => blocks.map(blockToMarkdown).join('\n')
