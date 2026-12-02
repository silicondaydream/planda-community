import { describe, expect, it } from 'vitest'
import { crossedBefore, dueCleanup, lastOneAm } from './flush'
import { emptyDb, normalise, type Db, type Task } from './model'
import { pageToMarkdown, pasteToBlocks, typedShortcut } from './notes/markdown'
import { cleanUp, moveTask, setBlockChecked, toggleDone } from './ops'
import { nextDue } from './repeat'
import { crossedTasks, tasksForView } from './selectors'

const task = (x: Partial<Task>): Task => ({
  id: 't',
  content: 'Task',
  description: '',
  projectId: 'inbox',
  due: null,
  priority: 4,
  order: 1,
  createdAt: '2026-11-01T00:00:00.000Z',
  completedAt: null,
  trashedAt: null,
  ...x,
})

const withTasks = (...tasks: Task[]): Db => ({ ...emptyDb(), tasks })

describe('the 1 am clean-up', () => {
  it('knows the last 1 am', () => {
    expect(lastOneAm(new Date(2026, 10, 12, 0, 30))).toEqual(new Date(2026, 10, 11, 1))
    expect(lastOneAm(new Date(2026, 10, 12, 1, 0))).toEqual(new Date(2026, 10, 12, 1))
    expect(lastOneAm(new Date(2026, 10, 12, 18))).toEqual(new Date(2026, 10, 12, 1))
  })

  it('is due once 1 am passes since the last one, and catches up after missed days', () => {
    const last = new Date(2026, 10, 11, 9).toISOString()
    expect(dueCleanup(new Date(2026, 10, 11, 23), last)).toBeNull()
    expect(dueCleanup(new Date(2026, 10, 12, 0, 59), last)).toBeNull()
    expect(dueCleanup(new Date(2026, 10, 12, 1, 1), last)).toEqual(new Date(2026, 10, 12, 1))
    expect(dueCleanup(new Date(2026, 10, 15, 8), last)).toEqual(new Date(2026, 10, 15, 1))
    expect(dueCleanup(new Date(2026, 10, 15, 8), undefined)).toEqual(new Date(2026, 10, 15, 1))
  })

  it('only takes what was crossed off before the cut-off', () => {
    const tasks = [
      task({ id: 'old', completedAt: new Date(2026, 10, 11, 20).toISOString() }),
      task({ id: 'new', completedAt: new Date(2026, 10, 12, 2).toISOString() }),
      task({ id: 'open' }),
      task({ id: 'bin', completedAt: new Date(2026, 10, 10).toISOString(), trashedAt: new Date(2026, 10, 10).toISOString() }),
    ]
    expect(crossedBefore(tasks, new Date(2026, 10, 12, 1))).toEqual(['old'])
    expect(crossedBefore(tasks, null)).toEqual(['old', 'new'])
  })
})

describe('custom repeats', () => {
  it('counts every n days, weeks or months from the due date, or from the day it was done', async () => {
    const { makeRepeat, repeatLabel, normalise } = await import('./model')
    expect(nextDue(makeRepeat(3, 'd', false), '2026-11-11', '2026-11-11')).toBe('2026-11-14')
    expect(nextDue(makeRepeat(2, 'w', false), '2026-11-11', '2026-11-11')).toBe('2026-11-25')
    expect(nextDue(makeRepeat(3, 'm', false), '2026-01-31', '2026-01-31')).toBe('2026-04-30')
    // After done: from today, whatever the due date was.
    expect(nextDue(makeRepeat(3, 'd', true), '2026-11-01', '2026-11-11')).toBe('2026-11-14')
    expect(nextDue(makeRepeat(1, 'w', true), null, '2026-11-11')).toBe('2026-11-18')
    expect(makeRepeat(1, 'w', false)).toBe('weekly')
    expect(repeatLabel(makeRepeat(3, 'd', true))).toBe('3 days after done')
    expect(repeatLabel(makeRepeat(2, 'w', false))).toBe('Every 2 weeks')
    // Stored and read back; nonsense is dropped.
    const db = normalise({ tasks: [{ id: 'a', content: 'x', repeat: 'after:3d' }, { id: 'b', content: 'y', repeat: 'every:0d' }, { id: 'c', content: 'z', repeat: 'hourly' }] })
    expect(db.tasks.map((t) => t.repeat)).toEqual(['after:3d', undefined, undefined])
  })

  it('reads repeats from quick add', async () => {
    const { parseQuickAdd } = await import('./quickadd')
    const p = (s: string) => parseQuickAdd(s, [])
    expect(p('Water plants every 3 days after done')).toMatchObject({ content: 'Water plants', repeat: 'after:3d' })
    expect(p('Bins every monday')).toMatchObject({ content: 'Bins', repeat: 'weekly' })
    expect(p('Bins every monday').due).toBeTruthy()
    expect(new Date(p('Bins every monday').due + 'T00:00:00').getDay()).toBe(1)
    expect(p('Rent every 1st of the month p1')).toMatchObject({ content: 'Rent', repeat: 'monthly', priority: 1 })
    expect(p('Rent every 1st of the month').due!.slice(8)).toBe('01')
    expect(p('Stretch every day')).toMatchObject({ content: 'Stretch', repeat: 'daily' })
    expect(p('Review every 2 weeks')).toMatchObject({ content: 'Review', repeat: 'every:2w' })
    expect(p('Haircut 6 weeks after done')).toMatchObject({ content: 'Haircut', repeat: 'after:6w' })
    expect(p('Weekly shop tomorrow')).toMatchObject({ content: 'Weekly shop', repeat: null })
  })
})

describe('repeats', () => {
  it('works out the next one', () => {
    expect(nextDue('daily', '2026-11-11', '2026-11-11')).toBe('2026-11-12')
    expect(nextDue('weekly', '2026-11-11', '2026-11-11')).toBe('2026-11-18')
    // Friday → Monday.
    expect(nextDue('weekdays', '2026-11-13', '2026-11-13')).toBe('2026-11-16')
    // The 31st, in a short month.
    expect(nextDue('monthly', '2026-01-31', '2026-01-31')).toBe('2026-02-28')
  })
})

describe('crossing off', () => {
  it('crosses off in place, and back again', () => {
    const d = withTasks(task({ id: 'a' }))
    toggleDone(d, 'a', new Date(2026, 10, 11, 9))
    expect(d.tasks[0].completedAt).not.toBeNull()
    expect(d.tasks[0].trashedAt).toBeNull()
    expect(crossedTasks(d).map((t) => t.id)).toEqual(['a'])
    expect(tasksForView(d, 'inbox')).toEqual([])
    toggleDone(d, 'a')
    expect(d.tasks[0].completedAt).toBeNull()
  })

  it('goes straight to the trash when Settings say so', () => {
    const d = withTasks(task({ id: 'a' }))
    d.settings.onComplete = 'trash'
    toggleDone(d, 'a')
    expect(d.tasks[0].trashedAt).not.toBeNull()
  })

  it('adds the next of a repeating task, with a fresh checklist', () => {
    const d = withTasks(task({ id: 'a', due: '2099-11-11', repeat: 'daily', subtasks: [{ id: 's', text: 'x', done: true }] }))
    const next = toggleDone(d, 'a')
    const n = d.tasks.find((t) => t.id === next)!
    expect(n).toMatchObject({ due: '2099-11-12', completedAt: null, repeat: 'daily' })
    expect(n.subtasks![0].done).toBe(false)
  })

  it('cleans up only crossed tasks', () => {
    const d = withTasks(task({ id: 'a', completedAt: '2026-11-11T00:00:00Z' }), task({ id: 'b' }), task({ id: 'c', completedAt: '2026-11-11T00:00:00Z' }))
    expect(cleanUp(d, ['a', 'b'])).toBe(1)
    expect(d.tasks.map((t) => Boolean(t.trashedAt))).toEqual([true, false, false])
    expect(cleanUp(d)).toBe(1)
  })

  it('keeps a note line and its task in step', () => {
    const d = withTasks(task({ id: 'a', noteRef: { pageId: 'scratchpad', blockId: 'b1' } }))
    d.pages[0].blocks = [{ id: 'b1', type: 'todo', text: 'Task', taskId: 'a' }]
    toggleDone(d, 'a')
    expect(d.pages[0].blocks[0].checked).toBe(true)
    setBlockChecked(d, 'scratchpad', 'b1', false)
    expect(d.tasks[0].completedAt).toBeNull()
    setBlockChecked(d, 'scratchpad', 'b1', true)
    expect(d.tasks[0].completedAt).not.toBeNull()
  })

  it('reorders by drag', () => {
    const d = withTasks(task({ id: 'a', order: 1 }), task({ id: 'b', order: 2 }), task({ id: 'c', order: 3 }))
    moveTask(d, 'c', 'inbox', 'a')
    expect(tasksForView(d, 'inbox').map((t) => t.id)).toEqual(['c', 'a', 'b'])
  })
})

describe('notes', () => {
  it('turns typed prefixes into blocks', () => {
    expect(typedShortcut('## Plan')).toEqual({ type: 'h2', text: 'Plan' })
    expect(typedShortcut('[] Milk')).toEqual({ type: 'todo', text: 'Milk' })
    expect(typedShortcut('- [ ] Milk')).toEqual({ type: 'todo', text: 'Milk' })
    expect(typedShortcut('- eggs')).toEqual({ type: 'bullet', text: 'eggs' })
    expect(typedShortcut('> said')).toEqual({ type: 'quote', text: 'said' })
    expect(typedShortcut('---')).toEqual({ type: 'divider', text: '' })
    expect(typedShortcut('#hashtag')).toBeNull()
    expect(typedShortcut('Plain words')).toBeNull()
  })

  it('splits a paste into blocks, and copies a page back out as markdown', () => {
    const blocks = pasteToBlocks('# Trip\n- [x] Book flights\n  - [ ] Hotel\nJust words\n\n')
    expect(blocks.map((b) => [b.type, b.text, b.checked ?? false, b.indent ?? 0])).toEqual([
      ['h1', 'Trip', false, 0],
      ['todo', 'Book flights', true, 0],
      ['todo', 'Hotel', false, 1],
      ['p', 'Just words', false, 0],
    ])
    const md = pageToMarkdown({ id: 'p', title: 'Trip', emoji: '', pinned: false, blocks, updatedAt: '' })
    expect(md).toBe('# Trip\n\n# Trip\n- [x] Book flights\n  - [ ] Hotel\nJust words\n')
  })

  it('reads pages from saved data, and keeps older data readable', () => {
    const db = normalise({ version: 2, pages: [{ id: 'x', title: 'Hi', blocks: [{ id: 'b', type: 'nope', text: 'hello' }, { type: 'todo', text: 'do', checked: true }] }] })
    expect(db.pages).toHaveLength(1)
    expect(db.pages[0].blocks[0]).toMatchObject({ type: 'p', text: 'hello' })
    expect(db.pages[0].blocks[1]).toMatchObject({ type: 'todo', checked: true })
    expect(normalise({ version: 1, tasks: [] }).pages[0].id).toBe('scratchpad')
  })
})

describe('one notes page', () => {
  it('folds older pages into the scratchpad, each under its heading, keeping task links', () => {
    const db = normalise({
      version: 2,
      tasks: [{ id: 't1', content: 'Book flights', projectId: 'inbox', noteRef: { pageId: 'trip', blockId: 'x' } }],
      pages: [
        { id: 'trip', title: 'Lisbon', emoji: '✈️', blocks: [{ id: 'x', type: 'todo', text: 'Book flights', taskId: 't1' }] },
        { id: 'scratchpad', title: 'Scratchpad', blocks: [{ id: 'x', type: 'p', text: 'Hello' }] },
      ],
    })
    expect(db.pages).toHaveLength(1)
    const [page] = db.pages
    expect(page.id).toBe('scratchpad')
    expect(page.blocks.map((b) => [b.type, b.text])).toEqual([
      ['p', 'Hello'],
      ['h2', '✈️ Lisbon'],
      ['todo', 'Book flights'],
    ])
    // The trip's line had the same id as a scratchpad line: it gets a new one, and the task follows it.
    const line = page.blocks[2]
    expect(line.id).not.toBe('x')
    expect(db.tasks[0].noteRef).toEqual({ pageId: 'scratchpad', blockId: line.id })
    expect(line.taskId).toBe('t1')
  })
})

describe('note columns', () => {
  it('keeps a row together, numbered from 0, and turns a one-column row back into lines', async () => {
    const { tidyColumns } = await import('./model')
    const b = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'p' as const, text: id, ...extra })
    const out = tidyColumns([b('a', { group: 'g', col: 2 }), b('x'), b('c', { group: 'g', col: 0 }), b('d', { group: 'g', col: 2 }), b('e', { group: 'solo', col: 1 })])
    expect(out.map((x) => [x.id, x.group ?? '', x.col ?? ''])).toEqual([
      ['c', 'g', 0],
      ['a', 'g', 1],
      ['d', 'g', 1],
      ['x', '', ''],
      ['e', '', ''],
    ])
  })

  it('reads columns from saved notes, and never more than three', () => {
    const db = normalise({ version: 2, pages: [{ id: 'scratchpad', blocks: [{ id: 'a', text: 'A', group: 'g', col: 0 }, { id: 'b', text: 'B', group: 'g', col: 7 }, { id: 'c', text: 'C', group: 'bad id!', col: 1 }] }] })
    expect(db.pages[0].blocks.map((x) => [x.id, x.group ?? '', x.col ?? ''])).toEqual([
      ['a', 'g', 0],
      ['b', 'g', 1],
      ['c', '', ''],
    ])
  })
})
