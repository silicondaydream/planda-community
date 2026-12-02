import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatTimeRange } from './dates'
import { emptyDb, normalise, type Db } from './model'
import { canNest, childPages, copyPage, expiredPages, inTrash, movePage, pagesToCopy, purgePages, restorePage, syncPageLines, trashedPages, trashPage } from './pages'
import { parseQuickAdd, parseTime } from './quickadd'
import { readRoute, routeFor } from './route'
import { sortByDue, userProjects } from './selectors'

// A Wednesday.
beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 10, 11, 9, 0) }))
afterEach(() => vi.useRealTimers())

describe('appointments', () => {
  const projects = emptyDb().projects

  it('reads times the way they’re typed', () => {
    const t = (s: string) => {
      const p = parseTime(s)
      return p && [p.time, p.end]
    }
    expect(t('Dentist 3pm')).toEqual(['15:00', null])
    expect(t('Call at 9:30')).toEqual(['09:30', null])
    expect(t('Standup at 9')).toEqual(['09:00', null])
    expect(t('Pickup at 5')).toEqual(['17:00', null])
    expect(t('Lunch at noon')).toEqual(['12:00', null])
    expect(t('Review 14:00')).toEqual(['14:00', null])
    expect(t('Class 10-11am')).toEqual(['10:00', '11:00'])
    expect(t('Meeting 3pm-4:30pm')).toEqual(['15:00', '16:30'])
    expect(t('Workshop 11-1pm')).toEqual(['11:00', '13:00'])
    expect(t('Shift 14:00–15:30')).toEqual(['14:00', '15:30'])
    // Numbers that aren't times stay words.
    expect(t('Buy 3 apples')).toBeNull()
    expect(t('Read pages 1-2')).toBeNull()
    expect(t('Party 25 dec')).toBeNull()
  })

  it('takes the time out of the title, with the date', () => {
    const p = parseQuickAdd('Dentist tomorrow 3pm p2', projects)
    expect(p).toMatchObject({ content: 'Dentist', due: '2026-11-12', time: '15:00', end: null, priority: 2 })
    expect(p.chips.map((c) => c.label)).toEqual(['P2', '3:00 PM', 'Tomorrow'])
    expect(parseQuickAdd('Yoga fri 6-7pm', projects)).toMatchObject({ content: 'Yoga', due: '2026-11-13', time: '18:00', end: '19:00' })
    expect(parseQuickAdd('Due 11/24', projects)).toMatchObject({ due: '2026-11-24', time: null })
  })

  it('says times in US English', () => {
    expect(formatTimeRange('15:00')).toBe('3:00 PM')
    expect(formatTimeRange('15:00', '16:30')).toBe('3:00 – 4:30 PM')
    expect(formatTimeRange('11:00', '13:00')).toBe('11:00 AM – 1:00 PM')
  })

  it('keeps a time, an end after it and a place; drops what doesn’t fit', () => {
    const db = normalise({
      tasks: [
        { id: 'a', content: 'A', due: '2026-11-12', time: '09:00', end: '10:00', place: ' Clinic ' },
        { id: 'b', content: 'B', due: '2026-11-12', time: '25:00', end: '10:00' },
        { id: 'c', content: 'C', due: '2026-11-12', time: '11:00', end: '10:00' },
      ],
    })
    const [a, b, c] = db.tasks
    expect([a.time, a.end, a.place]).toEqual(['09:00', '10:00', 'Clinic'])
    expect([b.time, b.end]).toEqual([undefined, undefined])
    expect([c.time, c.end]).toEqual(['11:00', undefined])
  })

  it('sorts a day by the clock, all-day first', () => {
    const db = normalise({
      tasks: [
        { id: 'late', content: 'Late', due: '2026-11-12', time: '17:00' },
        { id: 'allday', content: 'All day', due: '2026-11-12' },
        { id: 'early', content: 'Early', due: '2026-11-12', time: '08:00' },
        { id: 'before', content: 'Day before', due: '2026-11-11', time: '23:00' },
      ],
    })
    expect(sortByDue(db.tasks).map((t) => t.id)).toEqual(['before', 'allday', 'early', 'late'])
  })
})

describe('routes', () => {
  it('reads and writes Planda’s addresses', () => {
    expect(readRoute('/')).toBeNull()
    expect(readRoute('/inbox')).toEqual({ page: 'inbox', project: null })
    expect(readRoute('/notes/')).toEqual({ page: 'notes', project: null })
    expect(readRoute('/p/t_abc123')).toEqual({ page: 'projects', project: 't_abc123' })
    expect(readRoute('/p/inbox')).toEqual({ page: 'inbox', project: null })
    expect(readRoute('/nope')).toBeNull()
    expect(readRoute('/p/')).toBeNull()
    expect(readRoute('/x/y')).toBeNull()
    expect(routeFor('today', null)).toBe('/today')
    expect(routeFor('projects', 'x1')).toBe('/p/x1')
    expect(routeFor('projects', null)).toBe('/projects')
  })
})

describe('pages: deleting and dropping one into another', () => {
  const make = (): Db =>
    normalise({
      pages: [{ id: 'n', title: '', blocks: [{ id: 'pa', type: 'page', text: 'Work', pageId: 'work' }, { id: 'pb', type: 'page', text: 'Home', pageId: 'home' }] }],
      projects: [
        { id: 'work', name: 'Work', color: 'blue', order: 1, blocks: [{ id: 'pq', type: 'page', text: 'Q4', pageId: 'q4' }] },
        { id: 'home', name: 'Home', color: 'green', order: 2 },
        { id: 'q4', name: 'Q4', color: 'red', order: 3, parentId: 'work' },
        { id: 'team', name: 'Team', color: 'red', order: 4, shareId: 's1' },
      ],
      tasks: [{ id: 't1', content: 'Old', projectId: 'work' }],
    })

  it('sends a page to the trash with the pages inside it, and brings them all back', () => {
    const db = make()
    expect(trashPage(db, 'work', '2026-11-11T09:00:00Z')).toBe(true)
    // Still there, but hidden: its line gone, the page inside it gone with it.
    expect(db.projects.find((p) => p.id === 'work')?.trashedAt).toBe('2026-11-11T09:00:00Z')
    expect(db.pages[0].blocks.map((b) => b.pageId)).toEqual(['home'])
    expect(childPages(db, null).map((p) => p.id)).toEqual(['home', 'team'])
    expect(inTrash(db, db.projects.find((p) => p.id === 'q4'))).toBe(true)
    expect(userProjects(db).map((p) => p.id)).toEqual(['home', 'team'])
    expect(db.tasks[0]).toMatchObject({ projectId: 'work', trashedAt: '2026-11-11T09:00:00Z' })
    expect(trashedPages(db).map((p) => p.id)).toEqual(['work'])
    // Not the Inbox, not a shared page.
    expect(trashPage(db, 'inbox', '')).toBe(false)
    expect(trashPage(db, 'team', '')).toBe(false)
    // Back where its line was, with its task and the page inside it.
    expect(restorePage(db, 'work', 0)).toBe(true)
    expect(db.pages[0].blocks.map((b) => b.pageId)).toEqual(['work', 'home'])
    expect(db.tasks[0].trashedAt).toBeNull()
    expect(childPages(db, 'work').map((p) => p.id)).toEqual(['q4'])
  })

  it('empties pages from the trash when their time is up', () => {
    const db = make()
    trashPage(db, 'work', '2026-11-11T09:00:00Z')
    expect(expiredPages(db, 48, Date.parse('2026-11-12T09:00:00Z'))).toEqual([])
    expect(expiredPages(db, 48, Date.parse('2026-11-13T09:00:01Z'))).toEqual(['work'])
    purgePages(db, ['work'])
    expect(db.projects.map((p) => p.id)).toEqual(['inbox', 'home', 'team'])
  })

  it('a page line deleted in the editor trashes its page; the line back (⌘Z) restores it', () => {
    const db = make()
    const before = db.pages[0].blocks
    const after = before.filter((b) => b.pageId !== 'home')
    db.pages[0].blocks = after
    const gone = syncPageLines(db, null, before, after, '2026-11-11T09:00:00Z')
    expect(gone).toEqual([{ id: 'home', name: 'Home', at: 1 }])
    expect(db.projects.find((p) => p.id === 'home')?.trashedAt).toBeDefined()
    db.pages[0].blocks = before
    syncPageLines(db, null, after, before, '2026-11-11T09:01:00Z')
    expect(db.projects.find((p) => p.id === 'home')?.trashedAt).toBeUndefined()
    // A line moved within the page, or a link to a page that lives elsewhere, changes nothing.
    expect(syncPageLines(db, null, before, [...before].reverse(), '')).toEqual([])
    expect(syncPageLines(db, null, [{ id: 'x', type: 'page', text: 'Q4', pageId: 'q4' }], [], '')).toEqual([])
  })

  it('duplicating a page line copies the page, so the two change apart', () => {
    const db = make()
    const ids = Object.fromEntries(pagesToCopy(db, 'work').map((x, i) => [x, `copy${i}`]))
    expect(ids).toEqual({ work: 'copy0', q4: 'copy1' })
    const made = copyPage(db, 'work', ids)!
    expect(made).toMatchObject({ id: 'copy0', name: 'Work (copy)' })
    expect(made.parentId).toBeUndefined()
    expect(db.pages[0].blocks.map((b) => b.pageId)).toEqual(['work', 'copy0', 'home'])
    // Its page line points at its own copy of the page inside.
    expect(made.blocks?.map((b) => b.pageId)).toEqual(['copy1'])
    expect(db.projects.find((p) => p.id === 'copy1')).toMatchObject({ name: 'Q4', parentId: 'copy0' })
    made.blocks![0].text = 'changed'
    expect(db.projects.find((p) => p.id === 'work')?.blocks?.[0].text).toBe('Q4')
  })

  it('drops a page into another only where it can go', () => {
    const db = make()
    expect(canNest(db, 'home', 'work')).toBe(true)
    expect(canNest(db, 'home', 'home')).toBe(false)
    // Work holds a page: it stays right under Notes.
    expect(canNest(db, 'work', 'home')).toBe(false)
    // Three levels at most.
    expect(canNest(db, 'home', 'q4')).toBe(false)
    expect(movePage(db, 'home', 'work')).toBe(true)
    expect(db.pages[0].blocks.map((b) => b.pageId)).toEqual(['work'])
    expect(db.projects.find((p) => p.id === 'work')?.blocks?.map((b) => b.pageId)).toEqual(['q4', 'home'])
  })
})
