import { describe, expect, it } from 'vitest'
import { EMOJIS, isEmoji } from './emoji'
import { iconTile, normalise } from './model'

describe('project icons', () => {
  it('offers only real, distinct emoji', () => {
    expect(new Set(EMOJIS).size).toBe(EMOJIS.length)
    for (const e of EMOJIS) expect(isEmoji(e), e).toBe(true)
  })

  it('keeps a clear icon tile, and nothing else for it', () => {
    const db = normalise({ projects: [{ id: 'a', name: 'A', color: 'teal', icon: '🌿', clear: true }, { id: 'b', name: 'B', color: 'teal', clear: 'yes' }] })
    expect(db.projects.find((p) => p.id === 'a')).toMatchObject({ icon: '🌿', clear: true })
    expect(db.projects.find((p) => p.id === 'b')?.clear).toBeUndefined()
    expect(iconTile({ color: 'teal', clear: true }).background).toBe('transparent')
    expect(iconTile({ color: 'teal' }).background).toBe('#0f9b9b')
  })
})
