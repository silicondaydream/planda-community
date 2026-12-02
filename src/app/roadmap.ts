import type { Block } from './model'
import { pasteToBlocks } from './notes/markdown'
import { plainText } from './notes/inline'
import { boardColumns, cardEnd, columnEnd, isDoneTitle } from './ops'
import { tidyColumns } from './model'

/**
 * A roadmap (markdown, as kept in a repo: ROADMAP.md, a plan, a TODO list) as a board
 * page: lines a project's board reads as columns and cards (ops.ts: boardColumns).
 *
 *  - A lone `# Title` at the top is the roadmap's name, not a column (`title`).
 *  - The top level of heading left (## Phase 1, ## Now / Next / Later…) are the columns.
 *  - Under them, every item is a card: `- [ ]` and `- [x]` to-dos, and plain `-` / `1.`
 *    items too. What's indented under an item goes inside its card: its notes and, as
 *    to-dos, its checklist.
 *  - A deeper heading (### A feature) is a card of its own, holding what follows it.
 *  - Paragraphs right under a column heading stay on the page (the board skips them).
 *
 * `by: 'status'` lays the same cards out by how far along they are instead: To do,
 * Doing (an item marked `[~]` or `[/]`) and Done (ticked), each card tagged with the
 * section it came from (#phase-1). Ids are handed in (made outside `mutate`); it uses
 * them in order and never more than `ids.length`.
 */
export function roadmapBlocks(markdown: string, ids: string[], by: 'headings' | 'status' = 'headings'): { title?: string; blocks: Block[] } {
  let k = 0
  const id = () => ids[k++] ?? `${ids[ids.length - 1] ?? 'rm'}_${k}`
  // [~] and [/] (in progress) read as to-dos, remembered as doing.
  const doing = new Set<number>()
  const src = markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((raw, n) => {
      const m = raw.match(/^(\s*)(?:[-*+] )?\[(~|\/|-)\] (.*)$/)
      if (!m) return raw.replace(/^(\s*)\+ /, '$1- ')
      doing.add(n)
      return `${m[1]}- [ ] ${m[3]}`
    })
  // Fenced code and HTML comments aren't roadmap items.
  const kept: { raw: string; n: number }[] = []
  let fence = false
  for (let n = 0; n < src.length; n++) {
    const raw = src[n]
    if (/^\s*```/.test(raw)) {
      fence = !fence
      continue
    }
    if (fence || /^\s*<!--.*-->\s*$/.test(raw)) continue
    kept.push({ raw, n })
  }
  const lines = pasteToBlocks(kept.map((x) => x.raw).join('\n'), { linewise: true }).map((b, i) => ({ b, doing: doing.has(kept[i]?.n ?? -1) }))

  const heads = (t: Block['type']) => /^h[1-5]$/.test(t)
  const level = (t: Block['type']) => Number(t.slice(1))
  let title: string | undefined
  // A lone h1 first: the title.
  const firstReal = lines.findIndex((x) => x.b.type === 'divider' || x.b.text.trim())
  if (firstReal >= 0 && lines[firstReal].b.type === 'h1' && lines.filter((x) => x.b.type === 'h1').length === 1) {
    title = plainText(lines[firstReal].b.text).trim() || undefined
    lines.splice(firstReal, 1)
  }
  const levels = lines.filter((x) => heads(x.b.type)).map((x) => level(x.b.type))
  const top = levels.length ? Math.min(...levels) : 0

  type Card = { line: Block; inside: Block[]; section: string; doing: boolean }
  const columns: { title: string; lead: Block[]; cards: Card[] }[] = []
  let col: (typeof columns)[number] = { title: '', lead: [], cards: [] }
  columns.push(col)
  let card: Card | null = null
  // The indent of the item that made the current card (its inside is deeper).
  let cardDepth = 0
  let fromHeading = false

  const text = (b: Block) => b.text.trim()
  for (const { b, doing: isDoing } of lines) {
    // Blank lines, empty items and rules carry nothing over to the board.
    if (b.type === 'divider' || !text(b)) continue
    if (heads(b.type)) {
      if (level(b.type) <= top) {
        col = { title: text(b), lead: [], cards: [] }
        columns.push(col)
        card = null
        continue
      }
      // A deeper heading: a card holding what follows.
      card = { line: { id: id(), type: 'todo', text: text(b) }, inside: [], section: col.title, doing: false }
      col.cards.push(card)
      cardDepth = -1
      fromHeading = true
      continue
    }
    const depth = b.indent ?? 0
    const item = b.type === 'todo' || b.type === 'bullet' || b.type === 'numbered'
    if (card && depth > cardDepth) {
      // Inside the card: items become its checklist, the rest its notes.
      const rel = Math.max(0, depth - cardDepth - 1)
      const type = b.type === 'bullet' || b.type === 'numbered' ? (fromHeading && rel === 0 ? 'todo' : b.type) : b.type
      card.inside.push({ ...b, id: id(), type, ...(rel ? { indent: rel } : { indent: undefined }) })
      continue
    }
    if (item) {
      card = { line: { id: id(), type: 'todo', text: text(b), ...(b.checked ? { checked: true } : {}) }, inside: [], section: col.title, doing: isDoing }
      col.cards.push(card)
      cardDepth = depth
      fromHeading = false
      continue
    }
    // Words not in any card: they stay on the page, under their heading.
    card = null
    col.lead.push({ ...b, id: id(), indent: undefined })
  }

  const clean = (b: Block): Block => {
    const out: Block = { id: b.id, type: b.type, text: b.text }
    if (b.checked) out.checked = true
    if (b.indent) out.indent = b.indent
    return out
  }
  const cardLines = (c: Card, tag?: string): Block[] => {
    const words = tag && !c.line.text.includes(tag) ? `${c.line.text} ${tag}` : c.line.text
    return [clean({ ...c.line, text: words }), ...c.inside.map((x) => clean({ ...x, indent: (x.indent ?? 0) + 1 }))]
  }

  const named = columns.filter((c) => c.title || c.cards.length || c.lead.length)
  if (by === 'status') {
    // Under a section called Done, everything's done.
    const all = named.flatMap((c) => (isDoneTitle(c.title) ? c.cards.map((x) => ({ ...x, line: { ...x.line, checked: true } })) : c.cards))
    const tag = (s: string) => (s ? `#${s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30)}` : undefined)
    const lead = named.flatMap((c): Block[] => (c.lead.length ? [...(c.title ? [{ id: id(), type: 'h4' as const, text: c.title }] : []), ...c.lead] : []))
    const out: Block[] = []
    const groups: [string, Card[]][] = [
      ['To do', all.filter((c) => !c.line.checked && !c.doing)],
      ['Doing', all.filter((c) => !c.line.checked && c.doing)],
      ['Done', all.filter((c) => c.line.checked)],
    ]
    for (const [name, cards] of groups) {
      out.push({ id: id(), type: 'h2', text: name })
      for (const c of cards) out.push(...cardLines(c, tag(c.section)))
    }
    // Notes that sat under the sections go under the board, out of its way.
    if (lead.length) out.push({ id: id(), type: 'divider', text: '' }, ...lead)
    return { title, blocks: out.map(clean) }
  }

  const out: Block[] = []
  for (const c of named) {
    if (c.title) out.push({ id: id(), type: 'h2', text: c.title })
    out.push(...c.lead.map(clean))
    // In a Done column, every card is done.
    const done = isDoneTitle(c.title)
    for (const card of c.cards) out.push(...cardLines(done ? { ...card, line: { ...card.line, checked: true } } : card))
  }
  return { title, blocks: out }
}

/** How many ids roadmapBlocks may need for this markdown. */
export const roadmapIds = (markdown: string) => markdown.split('\n').length + 8

const isColumnHead = (b: Block) => b.type === 'h1' || b.type === 'h2' || b.type === 'h3'
const key = (text: string) => plainText(text).trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * A roadmap's lines (roadmapBlocks) added to a board that's already there: each of its
 * columns joins the column of the same name (or comes in as a new one, at the end), and
 * a card that column already has (the same words) is left out, with what's inside it. So
 * bringing in an updated roadmap again only adds what's new. Returns how many cards came.
 */
export function mergeRoadmap(blocks: Block[], incoming: Block[]): { blocks: Block[]; added: number } {
  const only = blocks.length === 1 && !blocks[0].text.trim() && !blocks[0].taskId
  let out = only ? [] : [...blocks]
  let added = 0
  // The roadmap in pieces: a heading (or none, for what's above its first) and its lines.
  const pieces: { head: Block | null; lines: Block[] }[] = [{ head: null, lines: [] }]
  for (const b of incoming) {
    if (isColumnHead(b)) pieces.push({ head: b, lines: [] })
    else pieces[pieces.length - 1].lines.push(b)
  }
  for (const { head, lines } of pieces) {
    if (!head && !lines.length) continue
    const col = head ? boardColumns(out).find((c) => c.id && key(c.title) === key(head.text)) : boardColumns(out).find((c) => !c.id)
    const have = new Set((col?.cards ?? []).map((c) => key(c.text)))
    // Its cards, less those already there (each with its inside).
    const keep: Block[] = []
    for (let i = 0; i < lines.length; i++) {
      const b = lines[i]
      if (b.type !== 'todo') {
        if (!col) keep.push(b)
        continue
      }
      const end = cardEnd(lines, i)
      if (!have.has(key(b.text))) {
        keep.push(...lines.slice(i, end))
        have.add(key(b.text))
        added++
      }
      i = end - 1
    }
    if (col && (col.id || head === null)) {
      const at = columnEnd(out, col.id)
      out = [...out.slice(0, at), ...keep, ...out.slice(at)]
    } else if (head) out = [...out, head, ...keep]
    else out = [...keep, ...out]
  }
  return { blocks: tidyColumns(out), added }
}
