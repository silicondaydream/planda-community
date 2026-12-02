import { describe, expect, it } from 'vitest'
import { normalise, type Block } from '../model'
import { blocksToDoc, docToBlocks } from './doc'

const page: Block[] = [
  { id: 'a', type: 'h1', text: 'Week' },
  { id: 'b', type: 'todo', text: 'Call Sam', checked: true, taskId: 't1', indent: 1 },
  { id: 'c', type: 'divider', text: '' },
  { id: 'd', type: 'p', text: 'Left', group: 'g', col: 0 },
  { id: 'e', type: 'bullet', text: 'Left 2', group: 'g', col: 0 },
  { id: 'f', type: 'quote', text: 'Right\nsecond line', group: 'g', col: 1 },
  { id: 'h', type: 'p', text: '' },
]

describe('notes as an editor document', () => {
  it('goes there and back without losing anything', () => {
    const doc = blocksToDoc(page)
    expect(doc.content!.map((n) => n.type)).toEqual(['line', 'line', 'divider', 'columns', 'line'])
    const cols = doc.content![3]
    expect(cols.attrs).toEqual({ group: 'g' })
    expect(cols.content!.map((c) => c.content!.map((l) => l.attrs!.id))).toEqual([['d', 'e'], ['f']])
    expect(doc.content![1].attrs).toEqual({ id: 'b', kind: 'todo', indent: 1, checked: true, taskId: 't1', emoji: null, tone: null })
    expect(docToBlocks(doc)).toEqual(page)
  })

  it('keeps reading what older notes stored', () => {
    const old = normalise({ pages: [{ id: 'p', title: 'Notes', blocks: page }] }).pages[0].blocks
    expect(docToBlocks(blocksToDoc(old))).toEqual(old)
  })

  it('makes do with odd documents: no lines, an empty column, a lone column, unknown kinds', () => {
    expect(blocksToDoc([]).content).toHaveLength(1)
    const doc = {
      type: 'doc',
      content: [
        { type: 'columns', attrs: { group: 'g' }, content: [{ type: 'column', content: [{ type: 'line', attrs: { id: 'x', kind: 'nope' }, content: [{ type: 'text', text: 'Hi' }] }] }] },
        { type: 'line', attrs: { kind: 'todo', checked: true } },
      ],
    }
    const blocks = docToBlocks(doc)
    // A row of one column is just lines again; a line with no id gets one.
    expect(blocks[0]).toEqual({ id: 'x', type: 'p', text: 'Hi' })
    expect(blocks[1]).toMatchObject({ type: 'todo', checked: true, text: '' })
    expect(blocks[1].id).toBeTruthy()
    expect(docToBlocks({ type: 'doc', content: [] })).toHaveLength(1)
  })
})

describe('copy and paste', () => {
  it('copies whole lines as markdown, and pastes lines back from it', async () => {
    const { getSchema } = await import('@tiptap/core')
    const { Slice } = await import('@tiptap/pm/model')
    const { clipboardLines, clipboardText, notesExtensions } = await import('./schema')
    const s0 = await import('./schema')
    const schema = getSchema(notesExtensions(s0.noCtx))
    const doc = schema.nodeFromJSON(blocksToDoc(page))
    // The first two lines, whole.
    const end = doc.child(0).nodeSize + doc.child(1).nodeSize
    expect(clipboardText(doc.slice(0, end))).toBe('# Week\n  - [x] Call Sam')
    // Part of one line: just its words.
    expect(clipboardText(doc.slice(2, 4))).toBe('ee')
    const pasted = clipboardLines('- [ ] Milk\n## Shop\nplain\n---', schema)
    expect(pasted.content.childCount).toBe(4)
    expect(pasted.content.child(0).attrs).toMatchObject({ kind: 'todo', checked: false, taskId: null })
    expect(pasted.content.child(1).attrs.kind).toBe('h2')
    expect(pasted.content.child(3).type.name).toBe('divider')
    expect(pasted.openStart).toBe(1)
    expect(pasted.openEnd).toBe(0)
    // One line pastes as plain words, inside the line you're in.
    expect(clipboardLines('just words', schema)).toEqual(new Slice(clipboardLines('just words', schema).content, 0, 0))
    expect(clipboardLines('just words', schema).content.firstChild!.isText).toBe(true)
  })
})

describe('pasting and deleting across lines', () => {
  const setup = async () => {
    const { getSchema } = await import('@tiptap/core')
    const { EditorState, TextSelection } = await import('@tiptap/pm/state')
    const s = await import('./schema')
    const s0 = s
    const schema = getSchema(s.notesExtensions(s0.noCtx))
    const line = (id: string, kind: string, text = '', taskId: string | null = null) => schema.nodes.line.create({ id, kind, taskId }, text ? schema.text(text) : null)
    const at = (lines: ReturnType<typeof line>[], from: number, to = from) => {
      const st = EditorState.create({ doc: schema.nodes.doc.create(null, lines), schema })
      return st.apply(st.tr.setSelection(TextSelection.create(st.doc, from, to)))
    }
    const show = (st: { doc: { forEach: (f: (n: { attrs: Record<string, unknown>; textContent: string }) => void) => void } }) => {
      const out: string[] = []
      st.doc.forEach((n) => out.push(`${n.attrs.id}:${n.attrs.kind}:${n.textContent}`))
      return out
    }
    return { schema, line, at, show, ...s }
  }

  it('pastes into an empty to-do as that to-do', async () => {
    const { schema, line, at, show, clipboardLines, fitPasted } = await setup()
    // "Hi" is 4 long: the empty to-do's inside is at 5.
    for (const text of ['Milk', 'Milk\n', 'Milk\nEggs']) {
      const st = at([line('a', 'p', 'Hi'), line('b', 'todo'), line('c', 'p', 'end')], 5)
      const next = st.apply(st.tr.replaceSelection(fitPasted(clipboardLines(text, schema), st)))
      expect(show(next)[1]).toMatch(/:todo:Milk$/)
      expect(show(next).at(-1)).toMatch(/:p:end$/)
    }
    // A line with a kind of its own keeps it.
    const st = at([line('a', 'p', 'Hi'), line('b', 'todo')], 5)
    const next = st.apply(st.tr.replaceSelection(fitPasted(clipboardLines('## Shop\nMilk', schema), st)))
    expect(show(next)[1]).toMatch(/:h2:Shop$/)
  })

  it('deletes whole lines, the first one too', async () => {
    const { line, at, show, deleteAcross } = await setup()
    const lines = () => [line('a', 'todo', 'One', 't1'), line('b', 'todo', 'Two', 't2'), line('c', 'p', 'Three')]
    // From the start of One to the end of Two: both go, task links and all.
    let st = at(lines(), 1, 9)
    deleteAcross(st, (tr) => (st = st.apply(tr)))
    expect(show(st)).toEqual(['c:p:Three'])
    // Part-way into Two: what's left of it stays, as Two.
    st = at(lines(), 1, 7)
    deleteAcross(st, (tr) => (st = st.apply(tr)))
    expect(show(st)).toEqual(['b:todo:wo', 'c:p:Three'])
    expect(st.doc.child(0).attrs.taskId).toBe('t2')
    // Everything: one empty line is left.
    st = at(lines(), 1, 16)
    deleteAcross(st, (tr) => (st = st.apply(tr)))
    expect(st.doc.childCount).toBe(1)
    expect(st.doc.textContent).toBe('')
    // Starting part-way into a line is the browser's to do.
    expect(deleteAcross(at(lines(), 2, 9))).toBe(false)
  })

  it('takes a page line between lines along, and leaves out lines only touched at their edge', async () => {
    const { schema, line, at, show, deleteAcross, selectedLines } = await setup()
    const page = () => schema.nodes.object.create({ id: 'pg', kind: 'page', page: 'p1', title: 'Plans' })
    // "Hi" (0–4), the page line (4–5), "End" (5–10).
    const lines = () => [line('a', 'p', 'Hi'), page(), line('c', 'p', 'End')]
    const ids = (st: Parameters<typeof selectedLines>[0]) => selectedLines(st).map((f) => f.node.attrs.id)
    // From Hi's end to End's start (⇧↓ over the page line): just the page line.
    let st = at(lines(), 3, 6)
    expect(ids(st)).toEqual(['pg'])
    deleteAcross(st, (tr) => (st = st.apply(tr)))
    expect(show(st)).toEqual(['a:p:Hi', 'c:p:End'])
    // From Hi's start to End's start: Hi and the page line go, End stays.
    st = at(lines(), 1, 6)
    expect(ids(st)).toEqual(['a', 'pg'])
    deleteAcross(st, (tr) => (st = st.apply(tr)))
    expect(show(st)).toEqual(['c:p:End'])
    // All three, start to end: one empty line is left.
    st = at(lines(), 1, 9)
    expect(ids(st)).toEqual(['a', 'pg', 'c'])
    deleteAcross(st, (tr) => (st = st.apply(tr)))
    expect(st.doc.childCount).toBe(1)
    expect(st.doc.child(0).type.name).toBe('line')
  })
})
