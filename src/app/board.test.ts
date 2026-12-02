import { describe, expect, it } from 'vitest'
import { normalise, tidyColumns, type Block } from './model'
import { addBoardColumn, addCard, boardColumns, cardChecklist, cardInside, moveCard, moveCardOnBoard, moveColumn, removeCard, removeColumn, renameColumn, saveProjectPage, setCardInside, setUpBoard } from './ops'
import { mergeRoadmap, roadmapBlocks, roadmapIds } from './roadmap'
import { plainText } from './notes/inline'
import { blocksToDoc, docToBlocks } from './notes/doc'
import { blockToMarkdown, pasteToBlocks, typedShortcut } from './notes/markdown'

const page: Block[] = [
  { id: 'a', type: 'todo', text: 'Loose' },
  { id: 'h1', type: 'h2', text: 'Doing' },
  { id: 'b', type: 'todo', text: 'One' },
  { id: 'n', type: 'p', text: 'A note' },
  { id: 'h2', type: 'h2', text: 'Done' },
  { id: 'c', type: 'todo', text: 'Two', checked: true },
]

describe('a project as a board', () => {
  it('makes a column per heading, with its to-dos', () => {
    const cols = boardColumns(page)
    expect(cols.map((c) => c.title)).toEqual(['No heading', 'Doing', 'Done'])
    expect(cols.map((c) => c.cards.map((x) => x.id))).toEqual([['a'], ['b'], ['c']])
  })
  it('leaves out "No heading" when nothing is above the first heading', () => {
    expect(boardColumns(page.slice(1)).map((c) => c.id)).toEqual(['h1', 'h2'])
    expect(boardColumns([{ id: 'x', type: 'p', text: '' }]).map((c) => c.id)).toEqual([''])
  })
  it('moves a card under another heading, before a card or at its end', () => {
    expect(moveCard(page, 'a', 'h2', null).map((b) => b.id)).toEqual(['h1', 'b', 'n', 'h2', 'c', 'a'])
    expect(moveCard(page, 'a', 'h2', 'c').map((b) => b.id)).toEqual(['h1', 'b', 'n', 'h2', 'a', 'c'])
    expect(moveCard(page, 'c', '', null).map((b) => b.id)).toEqual(['a', 'c', 'h1', 'b', 'n', 'h2'])
  })
  it('takes a moved card out of its row of columns', () => {
    const cols: Block[] = [
      { id: 'x', type: 'todo', text: 'x', group: 'g', col: 0, w: 30 },
      { id: 'y', type: 'p', text: 'y', group: 'g', col: 1, w: 70 },
      { id: 'h', type: 'h2', text: 'H' },
    ]
    const out = moveCard(cols, 'x', 'h', null)
    expect(out.find((b) => b.id === 'x')).toEqual({ id: 'x', type: 'todo', text: 'x' })
    expect(out.find((b) => b.id === 'y')?.group).toBeUndefined()
  })
  it('adds cards and columns', () => {
    expect(addCard(page, 'h1', 'z', 'New').map((b) => b.id)).toEqual(['a', 'h1', 'b', 'n', 'z', 'h2', 'c'])
    expect(addCard([{ id: 'e', type: 'p', text: '' }], '', 'z', 'New')).toEqual([{ id: 'z', type: 'todo', text: 'New' }])
    expect(addBoardColumn(page, 'q', 'Later').at(-1)).toEqual({ id: 'q', type: 'h2', text: 'Later' })
  })
})

describe('project to-dos', () => {
  it('stay checkboxes on the page: saving makes no task for them', () => {
    const db = normalise({ projects: [{ id: 'p1', name: 'Trip', color: 'green', order: 1 }] })
    saveProjectPage(db, 'p1', [{ id: 'l1', type: 'todo', text: 'Pack', checked: true }], [])
    expect(db.tasks.filter((t) => t.projectId === 'p1')).toEqual([])
    expect(db.projects.find((p) => p.id === 'p1')?.blocks).toEqual([{ id: 'l1', type: 'todo', text: 'Pack', checked: true }])
  })
  it('keeps the board view', () => {
    const db = normalise({ projects: [{ id: 'p1', name: 'Trip', color: 'green', order: 1, view: 'board' }, { id: 'p2', name: 'X', color: 'green', order: 2, view: 'nope' }] })
    expect(db.projects.find((p) => p.id === 'p1')?.view).toBe('board')
    expect(db.projects.find((p) => p.id === 'p2')?.view).toBeUndefined()
  })
})

describe('column widths', () => {
  const row: Block[] = [
    { id: 'a', type: 'p', text: 'a', group: 'g', col: 0, w: 30 },
    { id: 'b', type: 'p', text: 'b', group: 'g', col: 1, w: 70 },
  ]
  it('are kept while they describe the row', () => {
    expect(tidyColumns(row).map((b) => b.w)).toEqual([30, 70])
  })
  it('are dropped when the row changes shape', () => {
    expect(tidyColumns([...row, { id: 'c', type: 'p', text: 'c', group: 'g', col: 2 }]).map((b) => b.w)).toEqual([undefined, undefined, undefined])
    expect(tidyColumns([row[0]])).toEqual([{ id: 'a', type: 'p', text: 'a' }])
  })
  it('go through the editor and back', () => {
    const doc = blocksToDoc(row)
    expect(doc.content?.[0].content?.map((c) => c.attrs?.width)).toEqual([30, 70])
    expect(docToBlocks(doc).map((b) => b.w)).toEqual([30, 70])
  })
})

describe('more kinds of line', () => {
  it('numbered lists, callouts and code have shortcuts and markdown', () => {
    expect(typedShortcut('1. ')?.type).toBe('numbered')
    expect(typedShortcut('! ')?.type).toBe('callout')
    expect(pasteToBlocks('2. two\n! note\n``` x = 1').map((b) => [b.type, b.text])).toEqual([
      ['numbered', 'two'],
      ['callout', 'note'],
      ['code', 'x = 1'],
    ])
    for (const type of ['numbered', 'callout', 'code'] as const) {
      const md = blockToMarkdown({ id: 'x', type, text: 'hi' })
      expect(pasteToBlocks(md)[0]).toMatchObject({ type, text: 'hi' })
    }
  })
  it('are kept by normalise', () => {
    const db = normalise({ pages: [{ id: 'p', title: '', blocks: [{ id: 'a', type: 'callout', text: 'x' }, { id: 'b', type: 'numbered', text: 'y' }] }] })
    expect(db.pages[0].blocks.map((b) => b.type)).toEqual(['callout', 'numbered'])
  })
})

describe('the board, as a kanban', () => {
  const line = (id: string, type: Block['type'], text = id, checked = false): Block => ({ id, type, text, ...(checked ? { checked } : {}) })
  const board = [line('t', 'h2', 'To do'), line('a', 'todo'), line('b', 'todo'), line('g', 'h2', 'Doing'), line('c', 'todo'), line('d', 'h2', 'Done'), line('e', 'todo', 'e', true)]

  it('sets up named columns, the page’s to-dos starting in the first', () => {
    const page = [line('x', 'todo'), line('y', 'p', 'note')]
    const out = setUpBoard(page, ['Ideas', ' ', 'Making', 'Done'], ['1', '2', '3'])
    expect(out.map((b) => b.id)).toEqual(['1', 'x', 'y', '2', '3'])
    expect(boardColumns(out).map((c) => [c.title, c.cards.map((x) => x.id)])).toEqual([
      ['Ideas', ['x']],
      ['Making', []],
      ['Done', []],
    ])
    expect(setUpBoard([line('e', 'p', '')], ['A'], ['1'])).toEqual([{ id: '1', type: 'h2', text: 'A' }])
    // What's already ticked starts in Done.
    const ticked = setUpBoard([line('x', 'todo'), line('y', 'todo', 'y', true)], ['To do', 'Done'], ['1', '2'])
    expect(boardColumns(ticked).map((c) => c.cards.map((x) => x.id))).toEqual([['x'], ['y']])
  })

  it('ticks a card moved into Done, and unticks one moved out', () => {
    const into = moveCardOnBoard(board, 'a', 'd', null)
    expect(into.find((b) => b.id === 'a')!.checked).toBe(true)
    const out = moveCardOnBoard(board, 'e', 'g', null)
    expect(out.find((b) => b.id === 'e')!.checked).toBe(false)
    // Within a column, or between two others: left as it was.
    expect(moveCardOnBoard(board, 'a', 'g', null).find((b) => b.id === 'a')!.checked).toBeUndefined()
  })

  it('renames, moves and removes columns', () => {
    expect(boardColumns(renameColumn(board, 'g', 'Making')).map((c) => c.title)).toEqual(['To do', 'Making', 'Done'])
    expect(moveColumn(board, 'g', -1).map((b) => b.id)).toEqual(['g', 'c', 't', 'a', 'b', 'd', 'e'])
    expect(moveColumn(board, 'g', 1).map((b) => b.id)).toEqual(['t', 'a', 'b', 'd', 'e', 'g', 'c'])
    expect(moveColumn(board, 't', -1)).toBe(board)
    // Its cards join the column before it.
    expect(boardColumns(removeColumn(board, 'g')).map((c) => [c.id, c.cards.map((x) => x.id)])).toEqual([
      ['t', ['a', 'b', 'c']],
      ['d', ['e']],
    ])
  })
})

describe('cards hold what’s indented under them', () => {
  const line = (id: string, type: Block['type'], indent = 0, checked = false): Block => ({ id, type, text: id, ...(indent ? { indent } : {}), ...(checked ? { checked } : {}) })
  const board = [line('t', 'h2'), line('a', 'todo'), line('a1', 'todo', 1, true), line('a2', 'p', 1), line('b', 'todo'), line('d', 'h2'), line('c', 'todo')]

  it('is one card, its to-dos a checklist', () => {
    expect(boardColumns(board).map((c) => c.cards.map((x) => x.id))).toEqual([['a', 'b'], ['c']])
    expect(cardInside(board, 'a').map((b) => [b.id, b.indent])).toEqual([
      ['a1', undefined],
      ['a2', undefined],
    ])
    expect(cardChecklist(board, 'a')).toEqual({ done: 1, total: 1 })
  })
  it('moves with its inside', () => {
    expect(moveCard(board, 'a', 'd', null).map((b) => b.id)).toEqual(['t', 'b', 'd', 'c', 'a', 'a1', 'a2'])
    expect(moveCard(board, 'a', 't', 'a1')).toBe(board)
    expect(moveCard(board, 'c', 't', 'b').map((b) => b.id)).toEqual(['t', 'a', 'a1', 'a2', 'c', 'b', 'd'])
  })
  it('is deleted with its inside, and its inside can be replaced', () => {
    expect(removeCard(board, 'a').map((b) => b.id)).toEqual(['t', 'b', 'd', 'c'])
    const out = setCardInside(board, 'b', [line('n', 'p'), line('m', 'todo', 1)])
    expect(out.map((b) => [b.id, b.indent ?? 0])).toEqual([['t', 0], ['a', 0], ['a1', 1], ['a2', 1], ['b', 0], ['n', 1], ['m', 2], ['d', 0], ['c', 0]])
  })
})

describe('a roadmap, imported', () => {
  const md = `# My roadmap

## Now
Shipping this month.
- [ ] Planda board
  - [x] Drag cards
  - [ ] Card details
  Notes on it
- [~] MCP tools

## Next
### Offline sync
- Outbox
- Merge
1. Calendar feed

## Done
- [ ] Sign in
\`\`\`
- not an item
\`\`\`
`
  const ids = Array.from({ length: roadmapIds(md) }, (_, i) => `i${i}`)

  it('makes columns from headings and cards from items', () => {
    const { title, blocks } = roadmapBlocks(md, ids)
    expect(title).toBe('My roadmap')
    const cols = boardColumns(blocks)
    expect(cols.map((c) => [c.title, c.cards.map((x) => plainText(x.text))])).toEqual([
      ['Now', ['Planda board', 'MCP tools']],
      ['Next', ['Offline sync']],
      ['Done', ['Sign in']],
    ])
    const board = cols[0].cards[0]
    expect(cardChecklist(blocks, board.id)).toEqual({ done: 1, total: 2 })
    expect(cardInside(blocks, board.id).map((b) => b.type)).toEqual(['todo', 'todo', 'p'])
    // A ### heading's items are its checklist.
    expect(cardChecklist(blocks, cols[1].cards[0].id)).toEqual({ done: 0, total: 3 })
    // Under Done, everything's done.
    expect(cols[2].cards[0].checked).toBe(true)
    // The words under Now stay on the page.
    expect(blocks.some((b) => b.type === 'p' && b.text === 'Shipping this month.')).toBe(true)
    expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length)
  })
  it('or lays them out by status, tagged with their section', () => {
    const cols = boardColumns(roadmapBlocks(md, ids, 'status').blocks)
    expect(cols.map((c) => [c.title, c.cards.map((x) => plainText(x.text))])).toEqual([
      ['To do', ['Planda board #now', 'Offline sync #next']],
      ['Doing', ['MCP tools #now']],
      ['Done', ['Sign in #done']],
    ])
  })
})

describe('a roadmap brought in again', () => {
  it('joins columns by name and skips cards already there', () => {
    const ids = (p: string) => Array.from({ length: 40 }, (_, i) => `${p}${i}`)
    const first = roadmapBlocks('## Now\n- [ ] A\n  - [ ] a1\n## Next\n- B', ids('x')).blocks
    const again = roadmapBlocks('## now\n- [ ] A\n  - [ ] a1\n- [ ] C\n## Later\n- D', ids('y')).blocks
    const { blocks, added } = mergeRoadmap(first, again)
    expect(added).toBe(2)
    expect(boardColumns(blocks).map((c) => [c.title, c.cards.map((x) => x.text)])).toEqual([
      ['Now', ['A', 'C']],
      ['Next', ['B']],
      ['Later', ['D']],
    ])
    expect(cardChecklist(blocks, boardColumns(blocks)[0].cards[0].id).total).toBe(1)
  })
})
