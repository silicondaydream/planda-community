import { Extension, InputRule, Mark, markInputRule, Node } from '@tiptap/core'
import { UndoRedo } from '@tiptap/extensions'
import { closeHistory } from '@tiptap/pm/history'
import { Fragment, Slice, type Node as PMNodeT, type Schema } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { newId, tableRows, type Block, type BlockType } from '../model'
import { blockToMarkdown, CODE_LANG, continues, pasteToBlocks } from './markdown'
import { safeHref } from './inline'

/**
 * The notes editor's document (see doc.ts for its shape) and what it does as you type:
 * markdown shortcuts, Return / Backspace / Tab on lines, a line's checkbox and task chip,
 * and copy / paste as markdown. The page around it (menus, dragging, the phone bar) is
 * NoteEditor.tsx.
 */

export { arrive, el, inlineNodes, lineText, noCtx, specOf, type LinkCard, type NotesCtx, type PageInfo, type Spec } from './base'
import { arrive, inlineNodes, lineText, noCtx, specOf, type NotesCtx, type Spec } from './base'
export { objectBlock, refreshPageLines } from './objects'
import { contentsViews, ObjectNode, objectBlock } from './objects'

const KIND_TAG: Record<string, string> = { p: 'p', h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', quote: 'blockquote', bullet: 'li', todo: 'li', numbered: 'li', callout: 'aside', code: 'pre', toggle: 'div' }

/* ---------- inline marks: bold, italic, code, links (stored as markdown: inline.ts) ---------- */

/** Is the caret in a code block? Its text is code: no marks, no markdown shortcuts. */
const inCode = (state: EditorState) => currentLine(state)?.node.attrs.kind === 'code'

/** An input rule that leaves code blocks alone. */
const notInCode = (rule: InputRule) => new InputRule({ find: rule.find, handler: (props) => (inCode(props.state) ? null : rule.handler(props)) })

/** A pasted <pre>'s language, from its class (language-ts, lang-ts) or its <code>'s. */
const codeLang = (el: HTMLElement): string | null => {
  if (el.tagName.toLowerCase() !== 'pre') return null
  const cls = `${el.className} ${el.querySelector('code')?.className ?? ''}`
  const m = cls.match(/\b(?:language|lang)-([A-Za-z0-9_+#.-]{1,30})\b/)
  return m ? m[1] : null
}

const Bold = Mark.create({
  name: 'bold',
  parseHTML: () => [{ tag: 'strong' }, { tag: 'b', getAttrs: (el) => (el as HTMLElement).style.fontWeight !== 'normal' && null }, { style: 'font-weight=bold' }, { style: 'font-weight', getAttrs: (v) => /^(bold(er)?|[6-9]00)$/.test(v as string) && null }],
  renderHTML: () => ['strong', 0],
  addKeyboardShortcuts() {
    return { 'Mod-b': () => this.editor.commands.toggleMark(this.name), 'Mod-B': () => this.editor.commands.toggleMark(this.name) }
  },
  addInputRules() {
    return [notInCode(markInputRule({ find: /(?:^|\s)(\*\*(?!\s+\*\*)((?:[^*]+))\*\*(?!\s+\*\*))$/, type: this.type }))]
  },
})

const Italic = Mark.create({
  name: 'italic',
  parseHTML: () => [{ tag: 'em' }, { tag: 'i', getAttrs: (el) => (el as HTMLElement).style.fontStyle !== 'normal' && null }, { style: 'font-style=italic' }],
  renderHTML: () => ['em', 0],
  addKeyboardShortcuts() {
    return { 'Mod-i': () => this.editor.commands.toggleMark(this.name), 'Mod-I': () => this.editor.commands.toggleMark(this.name) }
  },
  addInputRules() {
    return [
      notInCode(markInputRule({ find: /(?:^|\s)(\*(?!\s+\*)((?:[^*]+))\*(?!\s+\*))$/, type: this.type })),
      notInCode(markInputRule({ find: /(?:^|\s)(_(?!\s+_)((?:[^_]+))_(?!\s+_))$/, type: this.type })),
    ]
  },
})

const Code = Mark.create({
  name: 'code',
  excludes: '_',
  code: true,
  parseHTML: () => [{ tag: 'code' }],
  renderHTML: () => ['code', { class: 'pd-code' }, 0],
  addKeyboardShortcuts() {
    return { 'Mod-e': () => this.editor.commands.toggleMark(this.name) }
  },
  addInputRules() {
    return [notInCode(markInputRule({ find: /(^|[^`])`([^`]+)`(?!`)$/, type: this.type }))]
  },
})

const Highlight = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: () => ['mark', { class: 'pd-mark' }, 0],
  addKeyboardShortcuts() {
    return { 'Mod-Shift-h': () => this.editor.commands.toggleMark(this.name), 'Mod-Shift-H': () => this.editor.commands.toggleMark(this.name) }
  },
  addInputRules() {
    return [notInCode(markInputRule({ find: /(?:^|\s)(==(?!\s)([^=]+)==)$/, type: this.type }))]
  },
})

const Link = Mark.create({
  name: 'link',
  inclusive: false,
  addAttributes: () => ({ href: { default: null } }),
  addKeyboardShortcuts() {
    return {
      'Mod-k': () => {
        const ed = this.editor
        if (ed.isActive('link')) return ed.chain().extendMarkRange('link').unsetMark('link').run()
        if (ed.state.selection.empty) return false
        const href = safeHref(window.prompt('Link to (a web address)') ?? '')
        return href ? ed.chain().setMark('link', { href }).run() : true
      },
    }
  },
  parseHTML: () => [{ tag: 'a[href]', getAttrs: (el) => (safeHref((el as HTMLElement).getAttribute('href') ?? '') ? { href: safeHref((el as HTMLElement).getAttribute('href')!) } : false) }],
  renderHTML: ({ HTMLAttributes }) => ['a', { href: HTMLAttributes.href, rel: 'noopener noreferrer nofollow', target: '_blank', class: 'pd-link', title: 'Open (⌘-click)' }, 0],
  addInputRules() {
    // [words](address) as you type.
    return [
      new InputRule({
        find: /\[([^\]\n]+)\]\(([^()\s]+)\)$/,
        handler: ({ state, range, match }) => {
          if (inCode(state)) return null
          const href = safeHref(match[2])
          if (!href) return null
          const tr = state.tr.replaceWith(range.from, range.to, state.schema.text(match[1], [state.schema.marks.link.create({ href })]))
          tr.removeStoredMark(state.schema.marks.link)
        },
      }),
    ]
  },
})

/* ---------- nodes ---------- */

const Doc = Node.create({ name: 'doc', topNode: true, content: '(line | divider | object | columns)+' })
const Text = Node.create({ name: 'text', group: 'inline' })

const Divider = Node.create({
  name: 'divider',
  atom: true,
  selectable: true,
  addAttributes: () => ({ id: { default: null, parseHTML: (el) => el.getAttribute('data-id'), renderHTML: (a) => ({ 'data-id': a.id }) } }),
  parseHTML: () => [{ tag: 'hr' }, { tag: 'div[data-divider]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-divider': '', class: 'pd-block divider' }, ['hr']],
  addNodeView: () => ({ node }) => {
    const dom = document.createElement('div')
    dom.className = 'pd-block divider'
    dom.dataset.dragId = node.attrs.id
    dom.dataset.id = node.attrs.id
    dom.contentEditable = 'false'
    dom.append(Object.assign(document.createElement('span'), { className: 'pd-gutter-space' }), document.createElement('hr'))
    return { dom, ignoreMutation: () => true }
  },
})

const Columns = Node.create({
  name: 'columns',
  content: 'column column column?',
  isolating: true,
  addAttributes: () => ({ group: { default: null, parseHTML: (el) => el.getAttribute('data-group'), renderHTML: (a) => ({ 'data-group': a.group }) } }),
  parseHTML: () => [{ tag: 'div[data-columns]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-columns': '', class: `pd-cols n${node.childCount}` }, 0],
})

const Column = Node.create({
  name: 'column',
  content: '(line | divider | object)+',
  isolating: true,
  // Its share of the row (percent), or null for even; dragged at the gap between columns.
  addAttributes: () => ({
    width: {
      default: null,
      parseHTML: (el) => Number(el.getAttribute('data-width')) || null,
      renderHTML: (a) => (a.width ? { 'data-width': a.width, style: `--w:${a.width}` } : {}),
    },
  }),
  parseHTML: () => [{ tag: 'div[data-column]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-column': '', class: 'pd-col' }, 0],
})

const Line = Node.create<{ ctx: () => NotesCtx }>({
  name: 'line',
  content: 'text*',
  marks: '_',
  whitespace: 'pre',
  defining: true,
  addOptions: () => ({ ctx: () => noCtx }),
  addAttributes: () => ({
    id: { default: null, parseHTML: (el) => el.getAttribute('data-id'), renderHTML: (a) => ({ 'data-id': a.id }) },
    kind: {
      default: 'p',
      parseHTML: (el) => {
        const own = el.getAttribute('data-kind')
        if (own) return own
        const tag = el.tagName.toLowerCase()
        if (/^h[1-5]$/.test(tag)) return tag
        if (tag === 'h6') return 'h5'
        if (tag === 'blockquote') return 'quote'
        if (tag === 'pre') return 'code'
        if (tag === 'aside') return 'callout'
        if (tag === 'li' && el.parentElement?.tagName.toLowerCase() === 'ol') return 'numbered'
        if (tag === 'li') return el.querySelector('input[type=checkbox]') || el.getAttribute('data-checked') !== null ? 'todo' : 'bullet'
        return 'p'
      },
      renderHTML: (a) => ({ 'data-kind': a.kind }),
    },
    indent: { default: 0, parseHTML: (el) => Number(el.getAttribute('data-indent')) || 0, renderHTML: (a) => (a.indent ? { 'data-indent': a.indent } : {}) },
    checked: {
      default: false,
      parseHTML: (el) => el.getAttribute('data-checked') === 'true' || Boolean(el.querySelector('input[type=checkbox][checked]')),
      renderHTML: (a) => (a.checked ? { 'data-checked': 'true' } : {}),
    },
    // Never copied: a pasted line is a new line, not a second link to the same task.
    taskId: { default: null, parseHTML: () => null, renderHTML: () => ({}) },
    // A callout's icon and tint.
    emoji: { default: null, parseHTML: (el) => el.getAttribute('data-emoji'), renderHTML: (a) => (a.emoji ? { 'data-emoji': a.emoji } : {}) },
    tone: { default: null, parseHTML: (el) => el.getAttribute('data-tone'), renderHTML: (a) => (a.tone ? { 'data-tone': a.tone } : {}) },
    // A code block's language (```ts).
    lang: { default: null, parseHTML: (el) => el.getAttribute('data-lang') ?? codeLang(el), renderHTML: (a) => (a.lang ? { 'data-lang': a.lang } : {}) },
  }),
  parseHTML: () => [
    { tag: 'div[data-line]', contentElement: '.pd-block-text' },
    { tag: 'h1' }, { tag: 'h2' }, { tag: 'h3' }, { tag: 'h4' }, { tag: 'h5' }, { tag: 'h6' },
    { tag: 'blockquote' },
    { tag: 'pre', preserveWhitespace: 'full' },
    { tag: 'aside' },
    { tag: 'li' },
    { tag: 'p' },
    { tag: 'div', priority: 1 },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [KIND_TAG[node.attrs.kind] === 'li' ? 'li' : 'div', { ...HTMLAttributes, 'data-line': '' }, ['div', { class: 'pd-block-text' }, 0]],
  addNodeView() {
    const ctx = this.options.ctx
    return ({ node: first, decorations: firstDecos, getPos, editor }) => {
      let node = first
      const dom = document.createElement('div')
      dom.dataset.line = ''
      const space = Object.assign(document.createElement('span'), { className: 'pd-gutter-space' })
      space.contentEditable = 'false'
      const check = document.createElement('button')
      check.type = 'button'
      check.contentEditable = 'false'
      check.setAttribute('role', 'checkbox')
      check.innerHTML = '<span class="ms" aria-hidden="true" data-icon="check" style="font-size:13px"></span>'
      check.addEventListener('mousedown', (e) => e.preventDefault())
      check.addEventListener('click', (e) => {
        e.preventDefault()
        ctx().toggle(node.attrs.id)
      })
      const arrow = document.createElement('button')
      arrow.type = 'button'
      arrow.contentEditable = 'false'
      arrow.className = 'pd-toggle'
      arrow.innerHTML = '<span class="ms" aria-hidden="true" data-icon="arrow_right" style="font-size:20px"></span>'
      arrow.addEventListener('mousedown', (e) => e.preventDefault())
      arrow.addEventListener('click', (e) => {
        e.preventDefault()
        ctx().fold(node.attrs.id)
      })
      const icon = document.createElement('button')
      icon.type = 'button'
      icon.contentEditable = 'false'
      icon.className = 'pd-callout-icon'
      icon.title = 'Icon and color'
      icon.addEventListener('mousedown', (e) => e.preventDefault())
      icon.addEventListener('click', (e) => {
        e.preventDefault()
        ctx().pickCallout(node.attrs.id, icon)
      })
      // A code block's bar: its language (tap to set it) and Copy.
      const codeBar = Object.assign(document.createElement('div'), { className: 'pd-code-bar' })
      codeBar.contentEditable = 'false'
      const langBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'pd-code-lang', title: 'The code’s language' })
      const copyBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'pd-code-copy', textContent: 'Copy', title: 'Copy the code' })
      codeBar.append(langBtn, copyBtn)
      for (const b of [langBtn, copyBtn]) b.addEventListener('mousedown', (e) => e.preventDefault())
      langBtn.addEventListener('click', (e) => {
        e.preventDefault()
        const typed = window.prompt('Language (for example ts, python, bash; empty for plain text)', node.attrs.lang ?? '')
        if (typed === null) return
        const lang = typed.trim().replace(/^\.+/, '').toLowerCase()
        if (lang && !CODE_LANG.test(lang)) return
        const pos = typeof getPos === 'function' ? getPos() : undefined
        if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, lang: lang || null }))
      })
      let copied: number | undefined
      copyBtn.addEventListener('click', (e) => {
        e.preventDefault()
        void navigator.clipboard?.writeText(node.textContent).then(() => {
          copyBtn.textContent = 'Copied'
          window.clearTimeout(copied)
          copied = window.setTimeout(() => (copyBtn.textContent = 'Copy'), 1500)
        })
      })
      const bullet = Object.assign(document.createElement('span'), { className: 'pd-bullet' })
      bullet.contentEditable = 'false'
      bullet.setAttribute('aria-hidden', 'true')
      const text = Object.assign(document.createElement('div'), { className: 'pd-block-text' })
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.contentEditable = 'false'
      chip.title = 'It’s a task: open it'
      chip.addEventListener('mousedown', (e) => e.preventDefault())
      chip.addEventListener('click', (e) => {
        e.preventDefault()
        if (node.attrs.taskId) ctx().openTask(node.attrs.taskId)
      })

      const draw = (decos: readonly Decoration[]) => {
        const kind = node.attrs.kind as BlockType
        const spec = specOf(decos)
        dom.className = `pd-block ${kind}${node.attrs.checked ? ' checked' : ''}${kind === 'callout' && node.attrs.tone ? ` tone-${node.attrs.tone}` : ''}${spec.toggle && !spec.toggle.folded ? ' open' : ''}${spec.cls ? ` ${spec.cls}` : ''}`
        dom.dataset.dragId = node.attrs.id
        dom.dataset.id = node.attrs.id
        dom.style.setProperty('--indent', String(node.attrs.indent || 0))
        if (spec.ph) dom.style.setProperty('--ph', JSON.stringify(spec.ph))
        else dom.style.removeProperty('--ph')
        const parts: HTMLElement[] = [space]
        if (kind === 'toggle') {
          const open = !spec.toggle?.folded
          arrow.setAttribute('aria-expanded', String(open))
          arrow.setAttribute('aria-label', open ? 'Fold' : 'Unfold')
          arrow.classList.toggle('empty', !spec.toggle?.kids)
          parts.push(arrow)
        }
        if (kind === 'callout') {
          icon.textContent = node.attrs.emoji || '💡'
          icon.setAttribute('aria-label', `Icon ${node.attrs.emoji || '💡'}: change the icon and color`)
          parts.push(icon)
        }
        if (kind === 'todo') {
          check.className = `pd-check p4 small${node.attrs.checked ? ' done' : ''}`
          check.setAttribute('aria-checked', String(Boolean(node.attrs.checked)))
          check.setAttribute('aria-label', node.attrs.checked ? 'Not done' : 'Done')
          parts.push(check)
        }
        if (kind === 'bullet' || kind === 'numbered') parts.push(bullet)
        if (kind === 'code') {
          langBtn.textContent = node.attrs.lang || 'Plain text'
          parts.push(codeBar)
        }
        parts.push(text)
        const task = spec.task
        if (task) {
          chip.className = `pd-block-task${task.done ? ' done' : ''}`
          chip.innerHTML = '<span class="ms" aria-hidden="true" data-icon="task_alt" style="font-size:14px"></span>'
          chip.append(document.createTextNode(task.label))
          if (task.color) chip.append(Object.assign(document.createElement('span'), { className: 'dot', style: `background:${task.color}` }))
          parts.push(chip)
        }
        // Only touch the DOM where it changed: the text inside is the editor's.
        if (parts.length !== dom.children.length || parts.some((p, i) => dom.children[i] !== p)) dom.replaceChildren(...parts)
      }
      draw(firstDecos)
      if (ctx().fresh(node.attrs.id)) arrive(dom)
      return {
        dom,
        contentDOM: text,
        update: (next, decos) => {
          if (next.type !== node.type) return false
          node = next
          draw(decos)
          return true
        },
        // Changes outside the text are ours (or a drag's highlight), not the editor's.
        ignoreMutation: (m) => !text.contains(m.target) || (m.type === 'attributes' && m.target === text),
        stopEvent: (e) => Boolean((e.target as Element | null)?.closest?.('.pd-check, .pd-block-task, .pd-toggle, .pd-callout-icon, .pd-code-bar')),
      }
    }
  },
})

/* ---------- decorations: task chips, placeholders ---------- */

export const notesDecoKey = new PluginKey('pd-notes-decos')

const HEADING_PH: Record<string, string> = { h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', h4: 'Heading 4', h5: 'Heading 5' }

/**
 * Each line's extras, worked out from the page: its task chip; whether a toggle is folded
 * and has anything under it; the lines a folded toggle hides (those after it, indented
 * deeper); and placeholders: "Type / for commands" on the empty line you're in (shown
 * only while the editor has the focus) or on an empty page, and the kind of an empty
 * to-do, toggle or heading.
 */
function decorate(state: EditorState, ctx: NotesCtx): DecorationSet {
  // (ctx is read fresh each time: the page's tasks change under the editor.)
  const decos: Decoration[] = []
  const only = state.doc.childCount === 1 && state.doc.firstChild?.type.name === 'line' && !state.doc.firstChild.content.size
  const cur = state.selection.empty ? currentLine(state)?.pos : undefined
  const visit = (container: PMNodeT, start: number) => {
    // While set, lines indented deeper than this are inside a folded toggle.
    let hideDeeper: number | null = null
    container.forEach((n, offset, index) => {
      const pos = start + offset
      if (n.type.name === 'columns') {
        hideDeeper = null
        n.forEach((col, o) => visit(col, pos + 1 + o + 1))
        return
      }
      const indent = n.type.name === 'line' ? n.attrs.indent || 0 : 0
      if (hideDeeper !== null && indent > hideDeeper) {
        decos.push(Decoration.node(pos, pos + n.nodeSize, {}, { cls: 'pd-folded' } satisfies Spec))
        return
      }
      hideDeeper = null
      // A page line, table or card inside a selection of several lines shows as selected too.
      const { selection } = state
      if (n.type.name === 'object' && !selection.empty && !(selection instanceof NodeSelection) && pos >= selection.from && pos + n.nodeSize <= selection.to)
        decos.push(Decoration.node(pos, pos + n.nodeSize, {}, { cls: 'pd-in-sel' } satisfies Spec))
      if (n.type.name !== 'line') return
      const spec: Spec = {}
      if (n.attrs.taskId) spec.task = ctx.task(n.attrs.taskId)
      const kind = n.attrs.kind as string
      if (kind === 'toggle') {
        const next = container.maybeChild(index + 1)
        const kids = Boolean(next && next.type.name === 'line' && (next.attrs.indent || 0) > indent)
        const folded = ctx.folded(n.attrs.id)
        spec.toggle = { folded, kids }
        if (folded) hideDeeper = indent
      }
      if (!n.content.size) {
        const here = pos === cur
        const ph = only ? 'Type / for commands' : kind === 'todo' ? 'To-do' : kind === 'toggle' ? 'Toggle' : here && HEADING_PH[kind] ? HEADING_PH[kind] : here && kind === 'p' ? 'Type / for commands' : ''
        if (ph) {
          spec.ph = ph
          spec.cls = `ph${here && !only && kind === 'p' ? ' cur' : ''}`
        }
      }
      if (spec.task || spec.toggle || spec.ph) decos.push(Decoration.node(pos, pos + n.nodeSize, {}, spec))
    })
  }
  visit(state.doc, 0)
  return DecorationSet.create(state.doc, decos)
}

/* ---------- lines: commands ---------- */

type Found = { node: PMNodeT; pos: number }

/** The line the caret is in. */
export function currentLine(state: EditorState): Found | null {
  const $from = state.selection.$from
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d)
    if (n.type.name === 'line') return { node: n, pos: $from.before(d) }
  }
  return null
}

/** Every line (and divider) the selection touches, in order. */
export function selectedLines(state: EditorState): Found[] {
  const out: Found[] = []
  const { from, to, empty } = state.selection
  state.doc.nodesBetween(from, Math.max(to, from + 1), (n, pos) => {
    if (n.type.name === 'line' || n.type.name === 'divider' || n.type.name === 'object') {
      out.push({ node: n, pos })
      return false
    }
    return true
  })
  // A selection that only touches the very end of its first line, or the very start of its
  // last (as Shift+↓ over a page line leaves it), doesn't take those lines.
  if (!empty && out.length > 1) {
    const last = out[out.length - 1]
    if (last.node.type.name === 'line' && to <= last.pos + 1) out.pop()
    const first = out[0]
    if (out.length > 1 && first.node.type.name === 'line' && from >= first.pos + first.node.nodeSize - 1) out.shift()
  }
  return out
}

/** A page line, table, contents, link card or divider: a line you select whole, never type in. */
const isWhole = (n: PMNodeT | null | undefined) => n?.type.name === 'object' || n?.type.name === 'divider'

/** The line (text) holding a position, if it's in one. */
function lineAt(state: EditorState, pos: number): Found | null {
  const $p = state.doc.resolve(pos)
  for (let d = $p.depth; d > 0; d--) if ($p.node(d).type.name === 'line') return { node: $p.node(d), pos: $p.before(d) }
  return null
}

/** Is the caret on its line's first (up) or last (down) row, as drawn? */
function onEdgeRow(view: EditorView, line: Found, head: number, dir: -1 | 1): boolean {
  if (view.endOfTextblock(dir < 0 ? 'up' : 'down')) return true
  try {
    const at = view.coordsAtPos(head)
    const edge = view.coordsAtPos(dir > 0 ? line.pos + line.node.nodeSize - 1 : line.pos + 1)
    return dir > 0 ? at.bottom >= edge.bottom - 2 : at.top <= edge.top + 2
  } catch {
    return false
  }
}

/**
 * ↑ / ↓ next to a page line, table, contents, link card or divider: it's selected (the
 * browser would skip over it), and from a selected one the next line is reached. With ⇧
 * the selection grows over them, landing at the edge of the next line of text, so ⌘⇧↑↓,
 * ⌫ and dragging take them along with the rest.
 */
export function arrowOverWhole(view: EditorView, dir: -1 | 1, extend: boolean): boolean {
  const { state } = view
  const sel = state.selection
  let pos: number
  let node: PMNodeT
  if (sel instanceof NodeSelection && isWhole(sel.node)) {
    pos = sel.from
    node = sel.node
  } else {
    if (!(sel instanceof TextSelection) || (!extend && !sel.empty)) return false
    const line = lineAt(state, sel.head)
    if (!line || !onEdgeRow(view, line, sel.head, dir)) return false
    pos = line.pos
    node = line.node
  }
  const $p = state.doc.resolve(pos)
  const parent = $p.parent
  let i = $p.index() + dir
  if (i < 0 || i >= parent.childCount) return false
  let at = dir > 0 ? pos + node.nodeSize : pos - parent.child(i).nodeSize
  const next = parent.child(i)
  if (!extend) {
    if (isWhole(next)) view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, at)).scrollIntoView())
    else if (sel instanceof NodeSelection && next.type.name === 'line') view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, dir > 0 ? at + 1 : at + next.nodeSize - 1)).scrollIntoView())
    else return false
    return true
  }
  if (!isWhole(next) && !(sel instanceof NodeSelection)) return false
  // Over the run of whole lines to the next line of text.
  let n = next
  while (isWhole(n)) {
    if (dir > 0) at += n.nodeSize
    i += dir
    if (i < 0 || i >= parent.childCount) return false
    n = parent.child(i)
    if (dir < 0) at -= n.nodeSize
  }
  if (n.type.name !== 'line') return false
  const head = dir > 0 ? at + 1 : at + n.nodeSize - 1
  let anchor = sel instanceof NodeSelection ? -1 : sel.anchor
  if (anchor < 0) {
    // From a selected one: the selection starts at the edge of the line on its other side.
    const j = $p.index() - dir
    const other = j >= 0 && j < parent.childCount ? parent.child(j) : null
    if (!other || other.type.name !== 'line') return false
    anchor = dir > 0 ? pos - 1 : pos + node.nodeSize + 1
  }
  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, anchor, head)).scrollIntoView())
  return true
}

const setAttrs = (tr: Transaction, f: Found, attrs: Record<string, unknown>) => tr.setNodeMarkup(f.pos, undefined, { ...f.node.attrs, ...attrs })

/** Indent (or outdent) the lines the selection touches. */
export function indentLines(state: EditorState, by: -1 | 1, dispatch?: (tr: Transaction) => void): boolean {
  const lines = selectedLines(state).filter((f) => f.node.type.name === 'line')
  if (!lines.length) return false
  const tr = state.tr
  for (const f of lines) setAttrs(tr, f, { indent: Math.max(0, Math.min(4, (f.node.attrs.indent || 0) + by)) })
  dispatch?.(tr)
  return true
}

/**
 * ⌫ or Delete over a selection from the start of one line into another: the lines go
 * whole, the first one too (and with it its task link), instead of the first line staying
 * behind holding what's left. Ending part-way into the last line keeps the rest of that
 * line, as that line (its kind and task). null when this isn't such a selection.
 */
export function deleteAcross(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { $from, $to, empty } = state.selection
  if (empty || $from.parent === $to.parent) return false
  // From a line's edge to a line's edge (page lines and tables among them, or not): the
  // lines selected go whole, as the menu's Delete does.
  const edge = (r: typeof $from) => r.parent.type.name === 'line' && (r.parentOffset === 0 || r.parentOffset === r.parent.content.size)
  if (edge($from) && edge($to)) {
    const lines = selectedLines(state)
    const box = lines.length ? state.doc.resolve(lines[0].pos).parent : null
    if (lines.length && lines.every((f) => state.doc.resolve(f.pos).parent === box)) {
      const start = lines[0].pos
      const end = lines[lines.length - 1].pos + lines[lines.length - 1].node.nodeSize
      const tr = state.tr
      if (box!.childCount === lines.length) tr.replaceWith(start, end, state.schema.nodes.line.create({ id: newId(), kind: 'p' }))
      else tr.delete(start, end)
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(start, tr.doc.content.size)), box!.childCount === lines.length ? 1 : -1))
      dispatch?.(tr.setMeta(APART, true).scrollIntoView())
      return true
    }
  }
  if ($from.parentOffset !== 0) return false
  if ($from.parent.type.name !== 'line' || $to.parent.type.name !== 'line') return false
  // Within one run of lines (the page, or one column): across columns is the browser's.
  if ($from.depth !== $to.depth || $from.node(-1) !== $to.node(-1)) return false
  const container = $from.node(-1)
  const start = $from.before()
  const tr = state.tr
  if ($to.parentOffset === $to.parent.content.size) {
    const all = $from.index(-1) === 0 && $to.index(-1) === container.childCount - 1
    // Everything there goes: one empty line is left to type in.
    if (all) tr.replaceWith(start, $to.after(), state.schema.nodes.line.create({ id: newId(), kind: 'p' }))
    else tr.delete(start, $to.after())
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(start + (all ? 1 : 0), tr.doc.content.size)), all ? 1 : -1))
  } else {
    tr.delete($from.pos, $to.pos)
    tr.setNodeMarkup(start, undefined, { ...$to.parent.attrs })
    tr.setSelection(TextSelection.create(tr.doc, start + 1))
  }
  dispatch?.(tr.scrollIntoView())
  return true
}

/* ---------- the editing extension ---------- */

const lineRule = (find: RegExp, make: (m: RegExpMatchArray) => Partial<{ kind: BlockType; checked: boolean }> | 'divider') =>
  new InputRule({
    find,
    handler: ({ state, range, match }) => {
      // At the start of any line (headings and lists too), like Notion; never in the
      // middle of one, as the patterns are anchored to the line's start.
      const line = currentLine(state)
      // In code, what's typed is code: "# " or "- " stays as it is.
      if (!line || line.node.attrs.kind === 'code') return null
      const tr = state.tr.delete(range.from, range.to)
      const made = make(match)
      if (made === 'divider') {
        // A divider, with somewhere to keep typing after it.
        const schema = state.schema
        const rest = tr.doc.nodeAt(line.pos)!
        const next = schema.nodes.line.create({ ...rest.attrs, id: newId(), kind: 'p', checked: false, taskId: null }, rest.content)
        tr.replaceWith(line.pos, line.pos + rest.nodeSize, [schema.nodes.divider.create({ id: line.node.attrs.id }), next])
        tr.setSelection(TextSelection.create(tr.doc, line.pos + 2))
        return
      }
      tr.setNodeMarkup(line.pos, undefined, { ...line.node.attrs, ...made })
    },
  })

export const NotesKeys = Extension.create<{ ctx: () => NotesCtx }>({
  name: 'pdNotesKeys',
  priority: 1000,
  addOptions: () => ({ ctx: () => noCtx }),

  addInputRules: () => [
    lineRule(/^(#{1,5})\s$/, (m) => ({ kind: `h${m[1].length}` as BlockType })),
    lineRule(/^(?:[-*] )?\[( |x|X)?\]\s$/, (m) => ({ kind: 'todo', checked: Boolean(m[1] && m[1] !== ' ') })),
    lineRule(/^[-*•]\s$/, () => ({ kind: 'bullet' })),
    lineRule(/^(?:>>|▸)\s$/, () => ({ kind: 'toggle' })),
    lineRule(/^>\s$/, () => ({ kind: 'quote' })),
    lineRule(/^\d{1,3}[.)]\s$/, () => ({ kind: 'numbered' })),
    lineRule(/^!\s$/, () => ({ kind: 'callout' })),
    lineRule(/^```$/, () => ({ kind: 'code' })),
    lineRule(/^(?:---|\*\*\*|___)$/, () => 'divider'),
  ],

  addKeyboardShortcuts() {
    const ctx = this.options.ctx
    return {
      Enter: ({ editor }) => {
        const { state, view } = editor
        const line = currentLine(state)
        if (!line) return false
        const { kind, indent } = line.node.attrs
        // An empty list line or quote stops being one (outdenting first).
        if (!line.node.content.size && state.selection.empty && kind !== 'p') {
          view.dispatch(setAttrs(state.tr, line, indent ? { indent: indent - 1 } : { kind: 'p', checked: false }))
          return true
        }
        // In code, Enter is a new line of code. Enter again on an empty last line leaves
        // the block (that empty line goes) for a line of text after it.
        if (kind === 'code') {
          const $at = state.selection.$from
          const atEnd = state.selection.empty && $at.parentOffset === line.node.content.size
          if (!(atEnd && line.node.textContent.endsWith('\n'))) {
            view.dispatch(state.tr.insertText('\n').scrollIntoView())
            return true
          }
          const tr = state.tr.delete($at.pos - 1, $at.pos)
          const after = tr.mapping.map(line.pos + line.node.nodeSize)
          tr.insert(after, state.schema.nodes.line.create({ id: newId(), kind: 'p', indent }))
          tr.setSelection(TextSelection.create(tr.doc, after + 1))
          view.dispatch(tr.scrollIntoView())
          return true
        }
        // At the end of a toggle: the new line goes inside it (opening it if folded).
        if (kind === 'toggle' && state.selection.empty && state.selection.$from.parentOffset === line.node.content.size) {
          ctx().fold(line.node.attrs.id, false)
          const child = state.schema.nodes.line.create({ id: newId(), kind: 'p', indent: Math.min(4, (indent || 0) + 1) })
          const at = line.pos + line.node.nodeSize
          const tr = state.tr.insert(at, child)
          tr.setSelection(TextSelection.create(tr.doc, at + 1))
          view.dispatch(tr.scrollIntoView())
          return true
        }
        const tr = state.tr.deleteSelection()
        const $from = tr.selection.$from
        const fresh = { id: newId(), kind: continues(kind), indent, checked: false, taskId: null, emoji: null, tone: null }
        if ($from.parentOffset === 0 && $from.parent.content.size) {
          // At the start of a line: a new one above, and this line (and its task) carries on.
          tr.insert(line.pos, state.schema.nodes.line.create(fresh))
        } else {
          tr.split($from.pos, 1, [{ type: state.schema.nodes.line, attrs: fresh }])
        }
        view.dispatch(tr.scrollIntoView())
        return true
      },
      'Shift-Enter': ({ editor }) => editor.commands.insertContent('\n'),
      ArrowUp: ({ editor }) => arrowOverWhole(editor.view, -1, false),
      ArrowDown: ({ editor }) => arrowOverWhole(editor.view, 1, false),
      'Shift-ArrowUp': ({ editor }) => arrowOverWhole(editor.view, -1, true),
      'Shift-ArrowDown': ({ editor }) => arrowOverWhole(editor.view, 1, true),
      'Mod-Enter': ({ editor }) => {
        const line = currentLine(editor.state)
        if (!line || line.node.attrs.kind !== 'todo') return false
        ctx().toggle(line.node.attrs.id)
        return true
      },
      Delete: ({ editor }) => deleteAcross(editor.state, editor.view.dispatch),
      Backspace: ({ editor }) => {
        const { state, view } = editor
        const { selection } = state
        if (deleteAcross(state, view.dispatch)) return true
        if (!selection.empty || selection.$from.parentOffset !== 0) return false
        const line = currentLine(state)
        if (!line) return false
        const { kind, indent } = line.node.attrs
        // At the start of a line: its kind goes first, then its indent, then it joins up.
        if (kind !== 'p') {
          view.dispatch(setAttrs(state.tr, line, { kind: 'p', checked: false }))
          return true
        }
        if (indent) {
          view.dispatch(setAttrs(state.tr, line, { indent: indent - 1 }))
          return true
        }
        const $pos = state.doc.resolve(line.pos)
        const index = $pos.index()
        const parent = $pos.parent
        if (index === 0) {
          // The top of a column: never join across. An empty line goes (if its column has
          // more); one with words stays.
          if (parent.type.name === 'column' && !line.node.content.size && parent.childCount > 1) {
            const tr = state.tr.delete(line.pos, line.pos + line.node.nodeSize)
            tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(0, line.pos)), 1))
            view.dispatch(tr)
          }
          return true
        }
        const prev = parent.child(index - 1)
        // Just after a table, contents or link card: it's selected first (⌫ again deletes it).
        if (prev.type.name === 'object') {
          view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, line.pos - prev.nodeSize)))
          return true
        }
        if (prev.type.name === 'divider') {
          view.dispatch(state.tr.delete(line.pos - prev.nodeSize, line.pos))
          return true
        }
        if (prev.type.name === 'columns') {
          // Just after a row of columns: an empty line goes, into the row's last line.
          if (!line.node.content.size) {
            const tr = state.tr.delete(line.pos, line.pos + line.node.nodeSize)
            tr.setSelection(TextSelection.near(tr.doc.resolve(line.pos - 1), -1))
            view.dispatch(tr)
          }
          return true
        }
        return false
      },
      // In code, Tab types two spaces (a caret in code, nothing selected across lines).
      Tab: ({ editor }) => (inCode(editor.state) && editor.state.selection.$from.sameParent(editor.state.selection.$to) ? (editor.view.dispatch(editor.state.tr.insertText('  ')), true) : indentLines(editor.state, 1, editor.view.dispatch) || true),
      'Shift-Tab': ({ editor }) => indentLines(editor.state, -1, editor.view.dispatch) || true,
    }
  },

  addProseMirrorPlugins() {
    const ctx = this.options.ctx
    return [
      apartPlugin(),
      // Chips for lines that are tasks, and the placeholders.
      new Plugin({
        key: notesDecoKey,
        props: { decorations: (state) => decorate(state, ctx()) },
      }),
      // Contents lines follow the page's headings.
      new Plugin({
        key: new PluginKey('pd-notes-contents'),
        view: () => ({ update: (view, prev) => void (view.state.doc !== prev.doc && contentsViews.forEach((f) => f())) }),
      }),
      // Every line has an id of its own: a split, paste or duplicate gets a new one (and
      // no task link, which stays with the original).
      new Plugin({
        key: new PluginKey('pd-notes-ids'),
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((t) => t.docChanged)) return null
          const seen = new Set<string>()
          const groups = new Set<string>()
          let tr: Transaction | null = null
          state.doc.descendants((n, pos) => {
            if (n.type.name === 'columns') {
              const g = n.attrs.group
              if (!g || groups.has(g)) (tr ??= state.tr).setNodeMarkup(pos, undefined, { ...n.attrs, group: newId() })
              else groups.add(g)
              return true
            }
            if (n.type.name !== 'line' && n.type.name !== 'divider' && n.type.name !== 'object') return true
            const id = n.attrs.id
            if (!id || seen.has(id)) (tr ??= state.tr).setNodeMarkup(pos, undefined, { ...n.attrs, id: newId(), ...(n.type.name === 'line' ? { taskId: null } : {}) })
            else seen.add(id)
            return false
          })
          return tr
        },
      }),
      // A page always ends in a line of text, so there's somewhere to type (and a selection to
      // end in) after a page line, table, divider or row of columns at the bottom.
      new Plugin({
        appendTransaction: (trs, _old, state) => (trs.some((t) => t.docChanged) ? endInALine(state) : null),
        // And as the page opens (one that ends in a page line from before).
        view: (view) => {
          queueMicrotask(() => {
            if (view.isDestroyed) return
            const tr = endInALine(view.state)
            if (tr) view.dispatch(tr)
          })
          return {}
        },
      }),
    ]
  },
})

/**
 * Whole-line changes are undo steps of their own. ProseMirror's history joins changes
 * made within half a second of each other when they touch the same place, and a
 * whole-line change (edit() in NoteEditor: move, turn into, columns…) replaces the page,
 * so it touches every place: typing, a line turned into a page and that line deleted a
 * moment later became one step, and ⌘Z took back all three (the typing too). So a
 * transaction marked `APART` (or one deleting a selected whole line: a page line, a
 * table, a link card) starts a step of its own, and the change after it starts another.
 */
export const APART = 'pd-apart'
export function apartPlugin() {
  let closeNext = false
  return new Plugin({
    key: new PluginKey('pd-notes-apart'),
    filterTransaction: (tr, state) => {
      if (!tr.docChanged || tr.getMeta('addToHistory') === false || tr.getMeta('history$')) return true
      const apart = Boolean(tr.getMeta(APART)) || state.selection instanceof NodeSelection
      if (apart || closeNext) closeHistory(tr)
      closeNext = apart
      return true
    },
  })
}

/** An empty line at the end of the page, if it doesn't end in a line of text (or ends in code); not an undo step. */
function endInALine(state: EditorState): Transaction | null {
  const last = state.doc.lastChild
  // A code block keeps its Enter for itself, so a line after it too.
  if (!last || (last.type.name === 'line' && last.attrs.kind !== 'code')) return null
  return state.tr.insert(state.doc.content.size, state.schema.nodes.line.create({ id: newId(), kind: 'p' })).setMeta('addToHistory', false)
}

/* ---------- clipboard: markdown out, lines in ---------- */

/** What ⌘C puts on the clipboard as text: whole lines as markdown, a piece of one as is. */
export function clipboardText(slice: Slice): string {
  const lines: Block[] = []
  slice.content.descendants((n) => {
    if (n.type.name === 'divider') lines.push({ id: '', type: 'divider', text: '' })
    else if (n.type.name === 'object') lines.push(objectBlock(n))
    else if (n.type.name === 'line') {
      lines.push({ id: '', type: n.attrs.kind, text: lineText(n), ...(n.attrs.checked ? { checked: true } : {}), ...(n.attrs.indent ? { indent: n.attrs.indent } : {}), ...(n.attrs.emoji ? { emoji: n.attrs.emoji } : {}), ...(n.attrs.kind === 'code' && n.attrs.lang ? { lang: n.attrs.lang } : {}) })
      return false
    }
    return true
  })
  // A selection that only just reaches the start of a line doesn't take that line.
  if (lines.length > 1 && slice.openEnd && !lines[lines.length - 1].text && lines[lines.length - 1].type !== 'divider') lines.pop()
  if (lines.length === 1 && slice.content.firstChild?.type.name === 'object') return blockToMarkdown(lines[0])
  if (lines.length <= 1) return slice.content.textBetween(0, slice.content.size, '\n', '\n')
  return lines.map(blockToMarkdown).join('\n')
}

/** Pasted text: one line stays inline; several become lines, reading their markdown. */
export function clipboardLines(text: string, schema: Schema): Slice {
  // A copied line often ends in a newline: it's still one line, pasted inline.
  const clean = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  const blocks = pasteToBlocks(clean)
  // One table (or a [TOC], a link card) pasted alone is that, not a line of its words.
  if (!clean.includes('\n') && !(blocks.length === 1 && blocks[0].type !== 'p' && (blocks[0].type === 'toc' || blocks[0].type === 'bookmark'))) return new Slice(clean ? Fragment.fromArray(inlineNodes(schema, clean)) : Fragment.empty, 0, 0)
  const nodes = blocks.map((b) =>
    b.type === 'divider'
      ? schema.nodes.divider.create({ id: newId() })
      : b.type === 'table' || b.type === 'toc' || b.type === 'bookmark'
        ? schema.nodes.object.create({ id: newId(), kind: b.type, rows: b.type === 'table' ? tableRows(b.rows) : null, url: b.type === 'bookmark' ? b.text : null })
        : schema.nodes.line.create(
            { id: newId(), kind: b.type, indent: b.indent ?? 0, checked: Boolean(b.checked), taskId: null, emoji: b.emoji ?? null, tone: b.tone ?? null, lang: b.lang ?? null },
            b.text ? (b.type === 'code' ? schema.text(b.text) : inlineNodes(schema, b.text)) : null,
          ),
  )
  // Open at both ends: the first line joins the one you're in, the last takes what followed.
  const openStart = nodes[0].type.name === 'line' ? 1 : 0
  const openEnd = nodes[nodes.length - 1].type.name === 'line' ? 1 : 0
  return new Slice(Fragment.from(nodes), openStart, openEnd)
}

/**
 * A paste into a line: a plain first line takes on the kind of the line you're in, so
 * pasting into an empty to-do fills that to-do instead of turning it into text (lines
 * are `defining`, so a pasted line's kind would otherwise win). Lines with a kind of
 * their own ("- [ ] Milk", a heading) keep it.
 */
export function fitPasted(slice: Slice, state: EditorState): Slice {
  const here = state.selection.$from.parent
  const first = slice.content.firstChild
  if (here.type.name !== 'line' || !first || first.type.name !== 'line' || first.attrs.kind !== 'p' || here.attrs.kind === 'p') return slice
  const fitted = first.type.create({ ...first.attrs, kind: here.attrs.kind, indent: here.attrs.indent, checked: false }, first.content, first.marks)
  // One line pastes into the line you're in, as its words would.
  return new Slice(slice.content.replaceChild(0, fitted), Math.max(1, slice.openStart), slice.content.childCount === 1 ? Math.max(1, slice.openEnd) : slice.openEnd)
}

/** Everything the notes editor is made of, wired to the page. */
export const notesExtensions = (ctx: NotesCtx) => {
  // Handed over as a function: TipTap copies option objects, and these must stay live.
  const live = () => ctx
  return [Doc, Text, Bold, Italic, Highlight, Code, Link, Line.configure({ ctx: live }), Divider, ObjectNode.configure({ ctx: live }), Columns, Column, NotesKeys.configure({ ctx: live }), UndoRedo.configure({ depth: 200, newGroupDelay: 700 })]
}

/** Where in the document a line (or divider) with this id is. */
export function findLine(doc: PMNodeT, id: string): Found | null {
  let found: Found | null = null
  doc.descendants((n, pos) => {
    if (found) return false
    if ((n.type.name === 'line' || n.type.name === 'divider' || n.type.name === 'object') && n.attrs.id === id) {
      found = { node: n, pos }
      return false
    }
    return true
  })
  return found
}

/**
 * Selects whole lines, first to last (by id): a selected page line or table alone, or a
 * text selection from the edge of the line before the first to the edge of the line after
 * the last where those are objects (selectedLines leaves the edges out).
 */
export function selectLines(view: EditorView, firstId: string, lastId: string) {
  const doc = view.state.doc
  const first = findLine(doc, firstId)
  const last = findLine(doc, lastId)
  if (!first || !last) return
  if (first.pos === last.pos && isWhole(first.node)) {
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, first.pos)))
    return
  }
  const text = (f: Found) => f.node.type.name === 'line'
  const anchor = text(first) ? first.pos + 1 : first.pos > 0 && doc.resolve(first.pos - 1).parent.type.name === 'line' ? first.pos - 1 : null
  const end = last.pos + last.node.nodeSize
  const head = text(last) ? end - 1 : end < doc.content.size && doc.resolve(end + 1).parent.type.name === 'line' ? end + 1 : null
  if (anchor === null || head === null) return
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, anchor, head)))
}

/** Puts the caret in a line: at an offset, its start, or its end. */
export function caretIn(view: EditorView, id: string, at: number | 'end' = 'end', scroll = true) {
  const f = findLine(view.state.doc, id)
  if (!f) return
  const size = f.node.content.size
  if (f.node.type.name === 'object') {
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, f.pos)))
    return
  }
  const off = f.node.type.name === 'divider' ? 0 : at === 'end' ? size : Math.max(0, Math.min(at, size))
  const tr = view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(f.pos + 1 + off)))
  view.dispatch(scroll ? tr.scrollIntoView() : tr)
}
