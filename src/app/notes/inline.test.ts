import { describe, expect, it } from 'vitest'
import { parseInline, plainText, safeHref, serialiseInline, type Mark, type Run } from './inline'

const b: Mark = { type: 'bold' }
const i: Mark = { type: 'italic' }
const c: Mark = { type: 'code' }

describe('inline formatting', () => {
  it('reads bold, italic, code and links', () => {
    expect(parseInline('a **b** *c* `d` [e](https://x.com)')).toEqual([
      { text: 'a ', marks: [] },
      { text: 'b', marks: [b] },
      { text: ' ', marks: [] },
      { text: 'c', marks: [i] },
      { text: ' ', marks: [] },
      { text: 'd', marks: [c] },
      { text: ' ', marks: [] },
      { text: 'e', marks: [{ type: 'link', href: 'https://x.com/' }] },
    ])
    expect(parseInline('***both***')).toEqual([{ text: 'both', marks: [b, i] }])
    expect(parseInline('_under_ snake_case_name')).toEqual([{ text: 'under', marks: [i] }, { text: ' snake_case_name', marks: [] }])
  })

  it('leaves text that only looks like markup alone', () => {
    for (const t of ['5 * 3 = 15', 'a lone ` tick', '** not bold', 'price: $5*', '[not a link]', '[bad](javascript:alert(1))', 'snake_case']) {
      expect(plainText(t)).toBe(t)
      expect(serialiseInline(parseInline(t))).toBe(t)
    }
  })

  it('only links to the web or email', () => {
    expect(safeHref('example.com')).toBe('https://example.com/')
    expect(safeHref('mailto:a@b.com')).toBe('mailto:a@b.com')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('data:text/html,hi')).toBeNull()
  })

  it('writes marks back, escaping only where needed', () => {
    expect(serialiseInline([{ text: 'Buy ', marks: [] }, { text: 'milk ', marks: [b] }, { text: 'now', marks: [] }])).toBe('Buy **milk** now')
    expect(serialiseInline([{ text: '*literal*', marks: [] }])).toBe('\\*literal\\*')
    expect(plainText('\\*literal\\*')).toBe('*literal*')
    expect(serialiseInline([{ text: 'go', marks: [{ type: 'link', href: 'https://a.com/' }, b] }])).toBe('[**go**](https://a.com/)')
  })

  it('round-trips any runs', () => {
    const pieces = ['a', 'b c', '*', '_', '`', '[', ']', '(', ')', '\\', ' ', 'x*y', '**', 'word']
    const markSets: Mark[][] = [[], [b], [i], [c], [b, i], [{ type: 'link', href: 'https://e.com/' }]]
    let seed = 7
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n)
    for (let k = 0; k < 3000; k++) {
      const runs: Run[] = Array.from({ length: 1 + rnd(4) }, () => ({ text: pieces[rnd(pieces.length)] + pieces[rnd(pieces.length)], marks: markSets[rnd(markSets.length)] }))
      const text = serialiseInline(runs)
      const want = runs.map((r) => r.text).join('')
      expect(plainText(text), JSON.stringify(runs) + ' => ' + JSON.stringify(text)).toBe(want)
      // And stable: what's read, written again, reads the same.
      expect(parseInline(serialiseInline(parseInline(text)))).toEqual(parseInline(text))
    }
  })
})
