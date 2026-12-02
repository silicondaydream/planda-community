import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { expiredTrashIds, msUntilFlush } from './flush'
import { emptyDb, normalise } from './model'
import { parseQuickAdd } from './quickadd'
import { sampleDb } from './sample'
import { tasksForView } from './selectors'

// A Wednesday.
beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 10, 11, 9, 0) }))
afterEach(() => vi.useRealTimers())

describe('quick add', () => {
  const projects = [...emptyDb().projects, { id: 'h', name: 'Home', color: 'green' as const, order: 1 }]

  it('takes the date, priority and project out of the title', () => {
    const p = parseQuickAdd('Pay rent tomorrow p1 #home', projects)
    expect(p).toMatchObject({ content: 'Pay rent', due: '2026-11-12', priority: 1, projectId: 'h' })
    expect(p.chips.map((c) => c.label)).toEqual(['P1', 'Home', 'Tomorrow'])
  })

  it('understands weekdays, "in n days" and day-month', () => {
    expect(parseQuickAdd('Gym fri', projects).due).toBe('2026-11-13')
    expect(parseQuickAdd('Call mom in 3 days', projects).due).toBe('2026-11-14')
    expect(parseQuickAdd('Party 25 dec', projects).due).toBe('2026-12-25')
  })

  it('leaves an unknown #project in the title', () => {
    expect(parseQuickAdd('Buy #nails', projects)).toMatchObject({ content: 'Buy #nails', projectId: null })
  })
})

describe('views and the trash', () => {
  it('puts overdue in Today and keeps done tasks out of every list', () => {
    const db = sampleDb()
    const today = tasksForView(db, 'today')
    expect(today.some((t) => t.content === 'Call the dentist about a cleaning')).toBe(true)
    expect(today.every((t) => !t.trashedAt)).toBe(true)
  })

  it('deletes trash only once it is older than the setting', () => {
    const db = sampleDb()
    // In the sample, one task was finished 5 hours ago and one 30 hours ago.
    expect(expiredTrashIds(db.tasks, 24)).toHaveLength(1)
    expect(expiredTrashIds(db.tasks, 48)).toHaveLength(0)
    expect(expiredTrashIds(db.tasks, 0)).toHaveLength(0)
    expect(msUntilFlush(db.tasks[0], 48)).toBeNull()
  })
})

describe('normalise', () => {
  it('reads an old Planda backup, dropping its theme', () => {
    const old = { version: 1, projects: [{ id: 'w', name: 'Work', color: 'violet', order: 1 }], tasks: [{ id: 'a', content: 'x', projectId: 'w', due: '2026-11-11', priority: 2, order: 0 }], settings: { theme: 'mint', autoFlushHours: 24, startView: 'inbox' } }
    const db = normalise(old)
    expect(db.projects.map((p) => p.id)).toEqual(['inbox', 'w'])
    expect(db.tasks[0]).toMatchObject({ projectId: 'w', priority: 2, trashedAt: null })
    expect(db.settings).toMatchObject({ autoFlushHours: 24, startView: 'inbox', checkStyle: 'circle', onComplete: 'cross', autoCleanup: true, showDone: true })
    expect(db.pages.map((p) => p.id)).toEqual(['scratchpad'])
  })

  it('sends tasks of a missing project to the Inbox and fixes bad fields', () => {
    const db = normalise({ tasks: [{ content: 'y', projectId: 'gone', priority: 9, due: 'soon' }] })
    expect(db.tasks[0]).toMatchObject({ projectId: 'inbox', priority: 4, due: null })
  })
})

describe('project icons', () => {
  it('keeps an icon by name or an emoji, nothing else', async () => {
    const { projectIcon } = await import('./model')
    expect(projectIcon('home')).toBe('home')
    expect(projectIcon('🐼')).toBe('🐼')
    expect(projectIcon('🇯🇵')).toBe('🇯🇵')
    expect(projectIcon('❤️')).toBe('❤️')
    expect(projectIcon('not_an_icon')).toBeUndefined()
    expect(projectIcon('🐼🦊')).toBeUndefined()
    expect(projectIcon('hi 🐼')).toBeUndefined()
    expect(projectIcon(5)).toBeUndefined()
  })
})
