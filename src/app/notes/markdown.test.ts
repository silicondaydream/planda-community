import { describe, expect, it } from 'vitest'
import { blockToMarkdown, pasteToBlocks } from './markdown'
import { block } from '../model'
import { blocksToDoc, docToBlocks } from './doc'

const shape = (md: string, o = {}) => pasteToBlocks(md, o).map((b) => [b.type, b.text, b.indent ?? 0, ...(b.lang ? [b.lang] : [])])

describe('markdown as written by people and agents', () => {
  it('reads a fenced code block as one block, its text exactly, with its language', () => {
    const md = 'Run it:\n\n```ts\nconst a = 1 // **not bold**\n# not a heading\n  - not a list\n\n```\nAfter'
    const blocks = pasteToBlocks(md, { blanks: 'drop' })
    expect(blocks.map((b) => b.type)).toEqual(['p', 'code', 'p'])
    expect(blocks[1]).toMatchObject({ text: 'const a = 1 // **not bold**\n# not a heading\n  - not a list\n', lang: 'ts' })
    // And back: fenced, the same text.
    expect(blockToMarkdown(blocks[1])).toBe('```ts\nconst a = 1 // **not bold**\n# not a heading\n  - not a list\n\n```')
    expect(pasteToBlocks(blockToMarkdown(blocks[1]))[0]).toMatchObject({ type: 'code', text: blocks[1].text, lang: 'ts' })
  })

  it('takes ~~~ fences, longer fences, code holding ``` and an unclosed fence', () => {
    expect(shape('~~~bash\nnpm i\n~~~')).toEqual([['code', 'npm i', 0, 'bash']])
    expect(shape('````md\n```js\nx\n```\n````')).toEqual([['code', '```js\nx\n```', 0, 'md']])
    expect(blockToMarkdown({ id: 'x', type: 'code', text: '```js\nx\n```' })).toBe('````\n```js\nx\n```\n````')
    expect(shape('```py\nprint(1)\nprint(2)')).toEqual([['code', 'print(1)\nprint(2)', 0, 'py']])
    // One-line forms: ```code``` and the older "``` code".
    expect(shape('```npm test```')).toEqual([['code', 'npm test', 0]])
    expect(shape('``` x = 1')).toEqual([['code', 'x = 1', 0]])
  })

  it('keeps a code block inside a list, its lines as indented as the fence', () => {
    const blocks = pasteToBlocks('1. Install\n   ```sh\n   npm ci\n     --quiet\n   ```\n2. Run')
    expect(blocks.map((b) => [b.type, b.text, b.indent ?? 0])).toEqual([['numbered', 'Install', 0], ['code', 'npm ci\n  --quiet', 1], ['numbered', 'Run', 0]])
  })

  it('nests lists by how they are indented, whatever the width', () => {
    expect(shape('- a\n    - b\n        - c\n    - d\n- e')).toEqual([['bullet', 'a', 0], ['bullet', 'b', 1], ['bullet', 'c', 2], ['bullet', 'd', 1], ['bullet', 'e', 0]])
    expect(shape('1. one\n   - sub\n2. two')).toEqual([['numbered', 'one', 0], ['bullet', 'sub', 1], ['numbered', 'two', 0]])
    expect(shape('+ plus\n* star\n  + [x] done')).toEqual([['bullet', 'plus', 0], ['bullet', 'star', 0], ['todo', 'done', 1]])
  })

  it('reads GitHub alerts as callouts, ###### as the smallest heading, images as links', () => {
    const [alert] = pasteToBlocks('> [!WARNING]\n> Back up first.\n> Then migrate.')
    expect(alert).toMatchObject({ type: 'callout', emoji: '⚠️', tone: 'yellow', text: 'Back up first.\nThen migrate.' })
    expect(blockToMarkdown(block({ ...alert }))).toBe('! ⚠️ Back up first.<br>Then migrate.')
    expect(pasteToBlocks(blockToMarkdown(block({ ...alert })))[0]).toMatchObject({ type: 'callout', emoji: '⚠️', text: 'Back up first.\nThen migrate.' })
    expect(shape('###### Tiny ##')).toEqual([['h5', 'Tiny', 0]])
    expect(shape('Title\n=====')).toEqual([['h1', 'Title', 0]])
    expect(shape('![Diagram](https://example.com/a.png)')).toEqual([['p', '[Diagram](https://example.com/a.png)', 0]])
  })

  it('reads tables with or without their outer pipes, and drops blank lines when asked', () => {
    const [t] = pasteToBlocks('Step | Owner\n--- | ---\nBackup | Ann\nMigrate | Bob')
    expect(t).toMatchObject({ type: 'table', rows: [['Step', 'Owner'], ['Backup', 'Ann'], ['Migrate', 'Bob']] })
    expect(shape('a\n\n\nb', { blanks: 'drop' })).toEqual([['p', 'a', 0], ['p', 'b', 0]])
    expect(shape('a\n\nb')).toEqual([['p', 'a', 0], ['p', '', 0], ['p', 'b', 0]])
  })

  it('keeps a long code block whole (more than ordinary lines hold)', () => {
    const code = Array.from({ length: 600 }, (_, i) => `line ${i};`).join('\n')
    const b = block({ id: 'c', type: 'code', text: code, lang: 'js' })
    expect(b.text).toBe(code)
    expect(b.lang).toBe('js')
    expect(block({ id: 'p', type: 'p', text: code, lang: 'js' })).not.toHaveProperty('lang')
  })

  it('goes into the editor and back as code: no marks, its language kept', () => {
    const lines = [block({ id: 'c', type: 'code', text: 'a **b** `c` [d](https://x.y)\n  e', lang: 'ts' })]
    const doc = blocksToDoc(lines)
    expect(doc.content![0]).toMatchObject({ attrs: { kind: 'code', lang: 'ts' }, content: [{ type: 'text', text: lines[0].text }] })
    expect(docToBlocks(doc)).toEqual(lines)
  })
})
