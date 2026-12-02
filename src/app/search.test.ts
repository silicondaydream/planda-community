import { describe, expect, it } from 'vitest'
import { emptyDb, type Db, type Task } from './model'
import { fold, letters, marked, searchPlanda, snippet, terms } from './search'

const task = (x: Partial<Task>): Task => ({
  id: 't', content: 'Task', description: '', projectId: 'inbox', due: null, priority: 4, order: 1,
  createdAt: '2026-11-01T00:00:00.000Z', completedAt: null, trashedAt: null, ...x,
})

function sample(): Db {
  const db = emptyDb()
  db.projects.push(
    { id: 'g', name: 'Groceries', color: 'green', order: 1, blocks: [{ id: 'g1', type: 'todo', text: 'Oat **milk**' }, { id: 'g2', type: 'p', text: 'Café au lait' }] },
    { id: 'trip', name: 'Lisbon trip', color: 'blue', order: 2, blocks: [{ id: 'k1', type: 'h2', text: 'Packing' }, { id: 'k2', type: 'table', text: '', rows: [['Item', 'Who'], ['Passport', 'Me']] }] },
    { id: 'old', name: 'Old milk run', color: 'red', order: 3, trashedAt: '2026-11-20T00:00:00Z' },
  )
  db.pages[0].blocks = [{ id: 'n1', type: 'p', text: 'Call the [dentist](https://example.com) about milk teeth' }]
  db.tasks = [
    task({ id: 'a', content: 'Dentist', place: 'Main Street', due: '2026-11-30' }),
    task({ id: 'b', content: 'Buy milk', completedAt: '2026-11-25T00:00:00Z' }),
    task({ id: 'c', content: 'Gone milk', trashedAt: '2026-11-25T00:00:00Z' }),
    task({ id: 'd', content: 'Errands', subtasks: [{ id: 's', text: 'Post office', done: false }] }),
  ]
  return db
}

describe('Planda search', () => {
  it('folds case and accents, and keeps quoted words together', () => {
    expect(fold('Café')).toBe('cafe')
    expect(terms('  "weekly plan"  Milk ')).toEqual(['weekly plan', 'milk'])
  })

  it('finds pages, the words on them and appointments, never the trash', () => {
    const hits = searchPlanda(sample(), 'milk')
    const keys = hits.map((h) => h.key)
    expect(keys).toContain('t:b')
    expect(keys).toContain('l:g:g1')
    expect(keys.some((k) => k.startsWith('l:') && k.endsWith(':n1'))).toBe(true)
    expect(keys).not.toContain('t:c')
    expect(keys).not.toContain('p:old')
    // A to-do's words read without their markdown, and the mark lands on them.
    const line = hits.find((h) => h.key === 'l:g:g1')!
    expect(line.text).toBe('Oat milk')
    expect(marked(line.text, line.marks)).toEqual([{ text: 'Oat ', hit: false }, { text: 'milk', hit: true }])
  })

  it('needs every word, in any order, and ranks open before done', () => {
    expect(searchPlanda(sample(), 'street dentist').map((h) => h.key)).toEqual(['t:a'])
    expect(searchPlanda(sample(), 'cafe').map((h) => h.key)).toEqual(['l:g:g2'])
    const db = sample()
    db.tasks.push(task({ id: 'e', content: 'Milk the cows' }))
    const tasks = searchPlanda(db, 'milk').filter((h) => h.kind === 'task')
    expect(tasks.map((h) => h.key)).toEqual(['t:e', 't:b'])
  })

  it('finds a page by its letters in order', () => {
    expect(letters('Groceries', 'grc')).toEqual([[0, 2], [3, 4]])
    expect(letters('Groceries', 'gx')).toBeNull()
    expect(searchPlanda(sample(), 'lsbn').map((h) => h.key)).toEqual(['p:trip'])
  })

  it('reads tables, checklists and the page a line is on', () => {
    expect(searchPlanda(sample(), 'passport').map((h) => h.key)).toEqual(['l:trip:k2'])
    expect(searchPlanda(sample(), 'post office').map((h) => h.key)).toEqual(['t:d'])
    // "lisbon packing": Packing is on the Lisbon trip page.
    expect(searchPlanda(sample(), 'lisbon packing').map((h) => h.key)).toContain('l:trip:k1')
  })

  it('cuts long lines around what matched', () => {
    const text = `${'word '.repeat(40)}needle ${'more '.repeat(20)}`
    const at = text.indexOf('needle')
    const cut = snippet(text, [[at, at + 6]])
    expect(cut.text.startsWith('…')).toBe(true)
    expect(cut.text.slice(cut.marks[0][0], cut.marks[0][1])).toBe('needle')
  })
})
