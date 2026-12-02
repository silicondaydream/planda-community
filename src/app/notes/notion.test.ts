import { describe, expect, it } from 'vitest'
import { block, normalise, tableRows, type Block } from '../model'
import { blocksToDoc, docToBlocks } from './doc'
import { parseInline, plainText, serialiseInline } from './inline'
import { blockToMarkdown, pasteToBlocks, typedShortcut } from './markdown'
import { PAGE_TEMPLATES, templateBlocks } from './templates'

const strip = (b: Block[]) => b.map(({ id: _id, ...rest }) => rest)

describe('highlight', () => {
  it('reads and writes ==words==', () => {
    expect(parseInline('make ==this== pop')).toEqual([
      { text: 'make ', marks: [] },
      { text: 'this', marks: [{ type: 'highlight' }] },
      { text: ' pop', marks: [] },
    ])
    expect(serialiseInline([{ text: 'a ', marks: [] }, { text: 'b', marks: [{ type: 'highlight' }, { type: 'bold' }] }])).toBe('a ==**b**==')
    expect(plainText('==x==')).toBe('x')
  })
  it('leaves equals signs that aren’t a highlight alone', () => {
    for (const t of ['a == b', 'x=1', '==', 'a ==b']) expect(plainText(t)).toBe(t)
    expect(serialiseInline([{ text: 'a == b', marks: [] }])).toBe('a == b')
  })
})

describe('new kinds of line, in markdown', () => {
  it('toggles: ▸ or >> as you type', () => {
    expect(typedShortcut('>> ')?.type).toBe('toggle')
    expect(pasteToBlocks('▸ Details\n  inside').map((b) => [b.type, b.text, b.indent ?? 0])).toEqual([
      ['toggle', 'Details', 0],
      ['p', 'inside', 1],
    ])
    expect(blockToMarkdown({ id: 'x', type: 'toggle', text: 'Details', indent: 1 })).toBe('  ▸ Details')
  })
  it('callouts keep their emoji', () => {
    const [b] = pasteToBlocks('! 🚧 Under way')
    expect(b).toMatchObject({ type: 'callout', text: 'Under way', emoji: '🚧' })
    expect(blockToMarkdown(b)).toBe('! 🚧 Under way')
    expect(pasteToBlocks('! Plain')[0]).toMatchObject({ type: 'callout', text: 'Plain' })
  })
  it('a markdown table is one line, and back', () => {
    const md = '| Name | Due |\n| --- | --- |\n| Milk | Fri |\n| Eggs \\| ham |  |'
    const [t] = pasteToBlocks(md)
    expect(t.type).toBe('table')
    expect(t.rows).toEqual([
      ['Name', 'Due'],
      ['Milk', 'Fri'],
      ['Eggs | ham', ''],
    ])
    expect(pasteToBlocks(blockToMarkdown(t))[0].rows).toEqual(t.rows)
    // With lines around it.
    expect(pasteToBlocks(`Before\n${md}\nAfter`).map((b) => b.type)).toEqual(['p', 'table', 'p'])
  })
  it('contents and link cards', () => {
    expect(pasteToBlocks('[TOC]\n[bookmark](https://example.com/a)').map((b) => [b.type, b.text])).toEqual([
      ['toc', ''],
      ['bookmark', 'https://example.com/a'],
    ])
    expect(blockToMarkdown({ id: 'x', type: 'bookmark', text: 'https://example.com/a' })).toBe('[bookmark](https://example.com/a)')
  })
})

describe('stored and in the editor', () => {
  const page: Block[] = [
    { id: 't', type: 'toggle', text: 'More' },
    { id: 'i', type: 'p', text: 'inside', indent: 1 },
    { id: 'c', type: 'callout', text: 'Note', emoji: '🔥', tone: 'red' },
    { id: 'tb', type: 'table', text: '', rows: [['A', 'B'], ['1', '2']] },
    { id: 'toc', type: 'toc', text: '' },
    { id: 'bm', type: 'bookmark', text: 'https://example.com' },
  ]
  it('go there and back unchanged', () => {
    expect(docToBlocks(blocksToDoc(page))).toEqual(page)
  })
  it('are read carefully', () => {
    expect(block({ id: 'x', type: 'table', rows: [['a'], ['b', 'c', 7]] }).rows).toEqual([
      ['a', '', ''],
      ['b', 'c', ''],
    ])
    expect(tableRows('nope')).toEqual([
      ['', ''],
      ['', ''],
    ])
    expect(block({ id: 'x', type: 'callout', text: 'y', emoji: 'not an emoji', tone: 'neon' })).toEqual({ id: 'x', type: 'callout', text: 'y' })
    expect(block({ id: 'x', type: 'p', text: 'y', emoji: '🔥' })).toEqual({ id: 'x', type: 'p', text: 'y' })
    const db = normalise({ pages: [{ id: 'n', title: '', blocks: page }] })
    expect(db.pages[0].blocks).toEqual(page)
  })
})

describe('page templates', () => {
  it('make lines with new ids each time', () => {
    for (const t of PAGE_TEMPLATES) {
      const a = templateBlocks(t)
      const b = templateBlocks(t)
      expect(a.length).toBeGreaterThan(1)
      expect(new Set([...a, ...b].map((x) => x.id)).size).toBe(a.length * 2)
      expect(strip(a)).toEqual(strip(b))
    }
    // Empty to-dos stay to-dos.
    expect(templateBlocks(PAGE_TEMPLATES[0]).filter((b) => b.type === 'todo').length).toBe(2)
  })
})
