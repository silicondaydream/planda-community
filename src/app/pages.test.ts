import { describe, expect, it } from 'vitest'
import { emptyDb, normalise, type Db, type Task } from './model'
import { projectBlocks, saveProjectPage, tasksToTodos } from './ops'

const task = (x: Partial<Task>): Task => ({
  id: 't', content: 'Task', description: '', projectId: 'p', due: null, priority: 4, order: 1,
  createdAt: '2026-11-01T00:00:00.000Z', completedAt: null, trashedAt: null, ...x,
})

const db = (...tasks: Task[]): Db => ({ ...emptyDb(), projects: [...emptyDb().projects, { id: 'p', name: 'Trip', color: 'blue', order: 1 }], tasks })
const NOW = new Date('2026-11-17T10:00:00Z')

describe('a project as a page', () => {
  it('starts with its tasks as to-dos, and a line to type in when empty', () => {
    expect(projectBlocks(db(), 'p')).toEqual([{ id: 'p-start', type: 'todo', text: '' }])
    const d = db(task({ id: 'a', content: 'Pack', order: 2 }), task({ id: 'b', content: 'Book *flights*', order: 1, completedAt: '2026-11-02T00:00:00Z' }))
    expect(projectBlocks(d, 'p')).toEqual([
      { id: 'tl_b', type: 'todo', text: 'Book \\*flights\\*', taskId: 'b', checked: true },
      { id: 'tl_a', type: 'todo', text: 'Pack', taskId: 'a' },
    ])
    // Crossed-off tasks can be hidden.
    expect(projectBlocks(d, 'p', false).map((b) => b.taskId)).toEqual(['a'])
  })

  it('keeps its own lines, follows its tasks, and adds new ones at the end', () => {
    const d = db(task({ id: 'a', content: 'Pack bags' }), task({ id: 'c', content: 'From Today' }), task({ id: 'gone', trashedAt: '2026-11-03T00:00:00Z' }))
    d.projects[1].blocks = [
      { id: 'h', type: 'h2', text: 'Before' },
      { id: 'l1', type: 'todo', text: '**Pack**', taskId: 'a' },
      { id: 'l2', type: 'todo', text: 'Old', taskId: 'gone' },
    ]
    expect(projectBlocks(d, 'p')).toEqual([
      { id: 'h', type: 'h2', text: 'Before' },
      // Renamed elsewhere: the line takes the task's name.
      { id: 'l1', type: 'todo', text: 'Pack bags', taskId: 'a' },
      { id: 'tl_c', type: 'todo', text: 'From Today', taskId: 'c' },
    ])
    // Formatting stays while the words match.
    d.tasks[0].content = 'Pack'
    expect(projectBlocks(d, 'p')[1].text).toBe('**Pack**')
  })

  it('never makes tasks: a to-do pointing at no task is a plain to-do', () => {
    const d = db()
    saveProjectPage(d, 'p', [{ id: 'x', type: 'todo', text: 'Buy **sunscreen**', taskId: 'made-up' }, { id: 'z', type: 'p', text: 'Notes' }], [], NOW)
    expect(d.tasks).toEqual([])
    expect(d.projects[1].blocks).toEqual([{ id: 'x', type: 'todo', text: 'Buy **sunscreen**' }, { id: 'z', type: 'p', text: 'Notes' }])
  })

  it('turns a project’s tasks into to-dos, with their checklists and notes under them', () => {
    const d = db(task({ id: 'a', content: 'Lights', description: 'Warm white\nOutdoor ones', subtasks: [{ id: 's1', text: 'Measure', done: true }] }), task({ id: 'b', content: 'Tree', completedAt: NOW.toISOString() }), task({ id: 'c', projectId: 'inbox' }))
    d.projects[1].blocks = [{ id: 'h', type: 'h2', text: 'Inside' }, { id: 'la', type: 'todo', text: 'Lights', taskId: 'a' }]
    expect(tasksToTodos(d, 'p')).toBe(2)
    expect(d.tasks.map((t) => t.id)).toEqual(['c'])
    expect(d.projects[1].blocks!.map((b) => [b.type, b.text, b.indent ?? 0, Boolean(b.checked), Boolean(b.taskId)])).toEqual([
      ['h2', 'Inside', 0, false, false],
      ['todo', 'Lights', 0, false, false],
      ['todo', 'Measure', 1, true, false],
      ['p', 'Warm white', 1, false, false],
      ['p', 'Outdoor ones', 1, false, false],
      ['todo', 'Tree', 0, true, false],
    ])
    expect(tasksToTodos(d, 'p')).toBe(0)
  })

  it('renames, ticks, orders and removes tasks with their lines', () => {
    const d = db(task({ id: 'a', content: 'A', order: 5 }), task({ id: 'b', content: 'B', order: 1 }), task({ id: 'c', content: 'C' }), task({ id: 'moved', projectId: 'inbox' }))
    saveProjectPage(d, 'p', [
      { id: '1', type: 'todo', text: 'B, *renamed*', taskId: 'b', checked: true },
      { id: '2', type: 'todo', text: 'A', taskId: 'a' },
      { id: '3', type: 'p', text: 'C as text', taskId: 'c' },
    ], ['a', 'b', 'c', 'moved'], NOW)
    const t = (id: string) => d.tasks.find((x) => x.id === id)!
    expect(t('b')).toMatchObject({ content: 'B, renamed', completedAt: NOW.toISOString(), order: 1 })
    expect(t('a')).toMatchObject({ order: 2, completedAt: null })
    // Turned into text: no longer a task.
    expect(t('c').trashedAt).toBe(NOW.toISOString())
    expect(d.projects[1].blocks![2]).toEqual({ id: '3', type: 'p', text: 'C as text' })
    // Moved to another project meanwhile: left alone.
    expect(t('moved').trashedAt).toBeNull()
    // A line deleted: its task goes to the trash. Undo brings both back.
    saveProjectPage(d, 'p', [{ id: '2', type: 'todo', text: 'A', taskId: 'a' }], ['a', 'b'], NOW)
    expect(t('b').trashedAt).toBe(NOW.toISOString())
    saveProjectPage(d, 'p', [{ id: '1', type: 'todo', text: 'B, renamed', taskId: 'b', checked: true }, { id: '2', type: 'todo', text: 'A', taskId: 'a' }], ['a'], NOW)
    expect(t('b').trashedAt).toBeNull()
  })

  it('drops the line of a task trashed elsewhere while it showed', () => {
    const d = db(task({ id: 'a', trashedAt: '2026-11-17T09:00:00Z' }))
    saveProjectPage(d, 'p', [{ id: '1', type: 'todo', text: 'Task', taskId: 'a' }], ['a'], NOW)
    expect(d.projects[1].blocks).toEqual([])
    expect(d.tasks[0].trashedAt).toBe('2026-11-17T09:00:00Z')
  })

  it('turns an older project’s sections into headings, once', () => {
    const read = normalise({
      projects: [{ id: 'p', name: 'Trip', color: 'blue', sections: [{ id: 's1', name: 'Packing' }] }],
      tasks: [task({ id: 'a', content: 'Loose', order: 1 }), task({ id: 'b', content: 'Socks', sectionId: 's1', order: 2 })],
    })
    const p = read.projects.find((x) => x.id === 'p')!
    expect(p.blocks).toEqual([
      { id: 'tl_a', type: 'todo', text: 'Loose', taskId: 'a' },
      { id: 'sh_s1', type: 'h2', text: 'Packing' },
      { id: 'tl_b', type: 'todo', text: 'Socks', taskId: 'b' },
    ])
    expect(normalise(read).projects.find((x) => x.id === 'p')!.blocks).toEqual(p.blocks)
  })
})
