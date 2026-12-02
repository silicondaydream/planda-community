import { describe, expect, it } from 'vitest'
import { merge3 } from './merge'

const t = (id: string, content: string, extra: Record<string, unknown> = {}) => ({ id, content, ...extra })

describe('merging two devices', () => {
  it('keeps what only one side changed, and mine where both did', () => {
    const base = { a: 1, b: 1, c: 1 }
    expect(merge3(base, { a: 2, b: 1, c: 5 }, { a: 1, b: 3, c: 9 })).toEqual({ a: 2, b: 3, c: 5 })
  })

  it('merges lists item by item: adds from both, edits from both, deletes from either', () => {
    const base = { tasks: [t('1', 'one'), t('2', 'two'), t('3', 'three')] }
    const mine = { tasks: [t('1', 'one, edited here'), t('3', 'three'), t('4', 'new here')] } // deleted 2
    const theirs = { tasks: [t('1', 'one'), t('2', 'two'), t('3', 'three, edited there'), t('5', 'new there')] }
    const out = merge3(base, mine, theirs)
    expect(out.tasks.map((x) => [x.id, x.content])).toEqual([
      ['1', 'one, edited here'],
      ['3', 'three, edited there'],
      // Their new item sits after the one it followed there.
      ['5', 'new there'],
      ['4', 'new here'],
    ])
  })

  it('keeps a line one side deleted if the other changed it', () => {
    const base = [t('1', 'a')]
    expect(merge3(base, [], [t('1', 'a, changed')])).toEqual([t('1', 'a, changed')])
  })

  it('follows whoever rearranged', () => {
    const base = [t('1', 'a'), t('2', 'b'), t('3', 'c')]
    const theirs = [t('3', 'c'), t('1', 'a'), t('2', 'b')] // moved c to the top
    const mine = [t('1', 'a!'), t('2', 'b'), t('3', 'c')] // edited a
    expect(merge3(base, mine, theirs).map((x) => x.content)).toEqual(['c', 'a!', 'b'])
  })

  it('without a base, keeps everything from both', () => {
    const out = merge3(undefined, { items: [t('1', 'mine')] }, { items: [t('2', 'theirs')] })
    expect(out.items.map((x) => x.id).sort()).toEqual(['1', '2'])
  })

  it('a nested change deep in one item survives the other side’s change elsewhere', () => {
    const base = { pages: [{ id: 'p', blocks: [t('b1', 'x'), t('b2', 'y')] }], settings: { theme: 'a' } }
    const mine = { pages: [{ id: 'p', blocks: [t('b1', 'x typed on my phone'), t('b2', 'y')] }], settings: { theme: 'a' } }
    const theirs = { pages: [{ id: 'p', blocks: [t('b1', 'x'), t('b2', 'y'), t('b3', 'z')] }], settings: { theme: 'b' } }
    expect(merge3(base, mine, theirs)).toEqual({ pages: [{ id: 'p', blocks: [t('b1', 'x typed on my phone'), t('b2', 'y'), t('b3', 'z')] }], settings: { theme: 'b' } })
  })
})
