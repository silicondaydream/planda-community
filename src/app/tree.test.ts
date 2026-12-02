import { describe, expect, it } from 'vitest'
import { normalise, type Db } from './model'
import { projectBlocks } from './ops'
import { addPage, canHoldPages, childPages, depthOf, movePage, moveTargets, notesBlocks, releasePage, sharedRoot, trailOf } from './pages'

const make = (): Db =>
  normalise({
    pages: [{ id: 'n', title: '', blocks: [{ id: 'a', type: 'p', text: 'Hello' }] }],
    projects: [
      { id: 'work', name: 'Work', color: 'blue', order: 1 },
      { id: 'home', name: 'Home', color: 'green', order: 2 },
      { id: 'q4', name: 'Q4', color: 'red', order: 3, parentId: 'work' },
    ],
  })

describe('pages inside pages', () => {
  it('keeps nesting to Notes › page › page when reading', () => {
    const db = normalise({
      projects: [
        { id: 'a', name: 'A', color: 'blue', order: 1 },
        { id: 'b', name: 'B', color: 'blue', order: 2, parentId: 'a' },
        { id: 'c', name: 'C', color: 'blue', order: 3, parentId: 'b' },
        { id: 'd', name: 'D', color: 'blue', order: 4, parentId: 'gone' },
        { id: 'e', name: 'E', color: 'blue', order: 5, parentId: 'e' },
        { id: 'f', name: 'F', color: 'blue', order: 6, parentId: 'inbox' },
      ],
    })
    const parent = (id: string) => db.projects.find((p) => p.id === id)?.parentId
    expect(['b', 'c', 'd', 'e', 'f'].map(parent)).toEqual(['a', undefined, undefined, undefined, undefined])
    expect(depthOf(db, null)).toBe(0)
    expect(depthOf(db, 'a')).toBe(1)
    expect(depthOf(db, 'b')).toBe(2)
    expect([canHoldPages(db, null), canHoldPages(db, 'a'), canHoldPages(db, 'b')]).toEqual([true, true, false])
  })

  it('shows pages that aren’t linked yet at the end, under a heading the first time', () => {
    const db = make()
    expect(notesBlocks(db, false)).toBe(db.pages[0].blocks)
    const notes = notesBlocks(db, true)
    expect(notes.map((b) => [b.type, b.pageId ?? b.text])).toEqual([
      ['p', 'Hello'],
      ['h2', 'Pages'],
      ['page', 'work'],
      ['page', 'home'],
    ])
    // A project's page shows the pages inside it.
    expect(projectBlocks(db, 'work').filter((b) => b.type === 'page').map((b) => b.pageId)).toEqual(['q4'])
    // Once linked, nothing more is added.
    db.pages[0].blocks = notes
    expect(notesBlocks(db, true)).toBe(db.pages[0].blocks)
  })

  it('makes pages, but not past the third level', () => {
    const db = make()
    expect(addPage(db, 'work', 'p1', 'Plan')?.parentId).toBe('work')
    expect(addPage(db, 'q4', 'p2', 'Too deep')).toBeNull()
    expect(addPage(db, null, 'p3', '')?.name).toBe('Untitled')
    expect(childPages(db, 'work').map((p) => p.id)).toEqual(['q4', 'p1'])
  })

  it('moves a page, its line going with it', () => {
    const db = make()
    db.pages[0].blocks = notesBlocks(db, true)
    // Home holds nothing: it can go inside Work; Work holds Q4, so it can't go anywhere but Notes.
    expect(moveTargets(db, 'home').map((t) => t.id)).toEqual(['work'])
    expect(moveTargets(db, 'work')).toEqual([])
    expect(moveTargets(db, 'q4').map((t) => t.id)).toEqual([null, 'home'])
    expect(movePage(db, 'home', 'work')).toBe(true)
    expect(db.pages[0].blocks.some((b) => b.pageId === 'home')).toBe(false)
    expect(db.projects.find((p) => p.id === 'work')!.blocks!.some((b) => b.pageId === 'home')).toBe(true)
    expect(movePage(db, 'work', 'home')).toBe(false)
    expect(trailOf(db, 'home').map((t) => t.name)).toEqual(['Notes', 'Work'])
  })

  it('deleting a page moves the pages inside it up, never deleting them', () => {
    const db = make()
    db.pages[0].blocks = notesBlocks(db, true)
    releasePage(db, 'work')
    db.projects = db.projects.filter((p) => p.id !== 'work')
    expect(db.projects.find((p) => p.id === 'q4')?.parentId).toBeUndefined()
    expect(db.pages[0].blocks.filter((b) => b.type === 'page').map((b) => b.pageId)).toEqual(['home', 'q4'])
  })

  it('shared pages hold pages, and what’s in someone else’s share stays put', () => {
    const db = make()
    // Shared with me (share-x), with a page inside; mine, shared (y), with a page inside.
    db.projects.push({ id: 'share-x', name: 'Shared', color: 'blue', order: 9, shareId: 'x' }, { id: 'in-x', name: 'Inside', color: 'blue', order: 10, parentId: 'share-x' })
    db.projects.push({ id: 'own', name: 'Mine shared', color: 'teal', order: 11, shareId: 'y' }, { id: 'in-own', name: 'In mine', color: 'teal', order: 12, parentId: 'own' })
    expect(canHoldPages(db, 'share-x')).toBe(true)
    expect(sharedRoot(db, 'in-x')?.id).toBe('share-x')
    expect(sharedRoot(db, 'home')).toBeUndefined()
    // Someone else's share: its pages don't move.
    expect(moveTargets(db, 'share-x')).toEqual([])
    expect(moveTargets(db, 'in-x')).toEqual([])
    // A page of mine can go into a shared page (and is shared with it).
    expect(moveTargets(db, 'home').map((t) => t.id)).toEqual(['work', 'share-x', 'own'])
    // A page inside my own share can come out of it.
    expect(moveTargets(db, 'in-own').map((t) => t.id)).toEqual([null, 'work', 'home', 'share-x'])
    // Shares don't nest: a shared page (holding no pages) never goes inside another shared one.
    db.projects.push({ id: 'lone', name: 'Lone', color: 'teal', order: 13, shareId: 'z' })
    expect(moveTargets(db, 'lone').map((t) => t.id)).toEqual(['work', 'home'])
  })
})
