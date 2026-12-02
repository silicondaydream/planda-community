import { history, undo } from '@tiptap/pm/history'
import { Schema } from '@tiptap/pm/model'
import { EditorState, NodeSelection, type Transaction } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'
import { APART, apartPlugin } from './schema'

// A page of lines and whole-line objects, as small as the editor's.
const schema = new Schema({
  nodes: {
    doc: { content: '(line | object)+' },
    line: { content: 'text*', toDOM: () => ['p', 0] },
    object: { atom: true, selectable: true, toDOM: () => ['div'] },
    text: {},
  },
})
const line = (t: string) => schema.nodes.line.create(null, t ? schema.text(t) : null)
const words = (s: EditorState) => {
  const out: string[] = []
  s.doc.forEach((n) => out.push(n.type.name === 'object' ? '[page]' : n.textContent))
  return out
}

function start() {
  let state = EditorState.create({ schema, doc: schema.nodes.doc.create(null, [line('')]), plugins: [history(), apartPlugin()] })
  let now = 1000
  const run = (tr: Transaction) => {
    tr.setTime((now += 100))
    state = state.apply(tr)
  }
  return { get: () => state, run }
}

describe('whole-line changes are undo steps of their own', () => {
  it('⌘Z after deleting a page line brings back only that line, not the typing before it', () => {
    const ed = start()
    // Typing, all within half a second.
    ed.run(ed.get().tr.insertText('Alpha', 1))
    // A line turned into a page: the whole page redrawn (edit()), marked apart.
    const turned = schema.nodes.doc.create(null, [line('Alpha'), schema.nodes.object.create(), line('Gamma')])
    ed.run(ed.get().tr.replaceWith(0, ed.get().doc.content.size, turned.content).setMeta(APART, true))
    expect(words(ed.get())).toEqual(['Alpha', '[page]', 'Gamma'])
    // The page line selected and deleted, 100 ms later.
    const at = ed.get().doc.child(0).nodeSize
    ed.run(ed.get().tr.setSelection(NodeSelection.create(ed.get().doc, at)))
    ed.run(ed.get().tr.deleteSelection())
    expect(words(ed.get())).toEqual(['Alpha', 'Gamma'])

    undo(ed.get(), (tr) => (ed.run(tr), true))
    expect(words(ed.get())).toEqual(['Alpha', '[page]', 'Gamma'])
    undo(ed.get(), (tr) => (ed.run(tr), true))
    expect(words(ed.get())).toEqual(['Alpha'])
    undo(ed.get(), (tr) => (ed.run(tr), true))
    expect(words(ed.get())).toEqual([''])
  })

  it('leaves ordinary typing grouped as before', () => {
    const ed = start()
    ed.run(ed.get().tr.insertText('Al', 1))
    ed.run(ed.get().tr.insertText('pha', 3))
    undo(ed.get(), (tr) => (ed.run(tr), true))
    expect(words(ed.get())).toEqual([''])
  })
})
