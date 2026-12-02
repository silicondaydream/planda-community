import { api } from '../../shared/api'
import type { LinkCard } from './base'

/** What the notes editor keeps on this device: folded toggles and link cards' previews. */

/** Toggles folded on this device (their lines are the same everywhere; folding is yours). */
const FOLD_KEY = 'planda:folded'
export const folds: Set<string> = (() => {
  try {
    return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
})()
export const saveFolds = () => {
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify([...folds].slice(-500)))
  } catch {
    // Private mode: folds last until the page closes.
  }
}

/** Link cards' previews, kept on this device so a card shows at once next time. */
const CARD_KEY = 'planda:cards'
const cards = new Map<string, Promise<LinkCard | null>>()
export function previewOf(url: string): Promise<LinkCard | null> {
  const known = cards.get(url)
  if (known) return known
  let kept: Record<string, LinkCard> = {}
  try {
    kept = JSON.parse(localStorage.getItem(CARD_KEY) ?? '{}')
  } catch {
    kept = {}
  }
  if (kept[url]) {
    const p = Promise.resolve(kept[url])
    cards.set(url, p)
    return p
  }
  const p = api<{ title?: string; image?: string; site?: string }>(`/api/preview?url=${encodeURIComponent(url)}`).then(({ status, data }) => {
    if (status !== 200) return null
    const card = { title: String(data.title ?? ''), image: String(data.image ?? ''), site: String(data.site ?? '') }
    try {
      const all = { ...JSON.parse(localStorage.getItem(CARD_KEY) ?? '{}'), [url]: card }
      const keys = Object.keys(all)
      for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete all[k]
      localStorage.setItem(CARD_KEY, JSON.stringify(all))
    } catch {
      // Not kept: fetched again next time.
    }
    return card
  })
  cards.set(url, p)
  return p
}
