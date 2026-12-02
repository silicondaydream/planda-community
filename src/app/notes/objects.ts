import { Node } from '@tiptap/core'
import type { Node as PMNodeT } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import type { Decoration, EditorView } from '@tiptap/pm/view'
import { tableRows, TABLE_MAX, type Block, type BlockType } from '../model'
import { plainText, safeHref } from './inline'
import { arrive, el, lineText, noCtx, specOf, type NotesCtx } from './base'

/**
 * Whole-line objects on a page (OBJECT_TYPES in model.ts): a table, the page's contents,
 * a link card and a page line, each drawn by its own view inside the editor's `object`
 * node. Split out of schema.ts; the node itself (ObjectNode) is part of its schema.
 */

/* ---------- objects: a table, the page's contents, a link card ---------- */

/** Whether a mouse button or finger is down anywhere (a table holds its save until it's up). */
let pointerDown = false
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (pointerDown = true), true)
  window.addEventListener('pointerup', () => (pointerDown = false), true)
  window.addEventListener('pointercancel', () => (pointerDown = false), true)
}

/** Contents views on the page, redrawn after every change (their headings may have changed). */
export const contentsViews = new Set<() => void>()

const iconHTML = (name: string, size = 18) => `<span class="ms" aria-hidden="true" data-icon="${name}" style="font-size:${size}px"></span>`

type ObjectProps = { node: PMNodeT; view: EditorView; getPos: () => number | undefined; decorations: readonly Decoration[] }

/**
 * A table: its cells are text boxes (the editor leaves them to the browser), saved to the
 * node's `rows` as you type, so a table is one line of the page (one block, its `rows`).
 * Tab and Enter move between cells (and add a row at the end); the first row is the header.
 */
function tableView(props: ObjectProps, body: HTMLElement) {
  let node = props.node
  let rows: string[][] = tableRows(node.attrs.rows)
  let timer = 0
  const save = () => {
    clearTimeout(timer)
    const pos = props.getPos()
    if (typeof pos !== 'number') return
    const now = props.view.state.doc.nodeAt(pos)
    if (!now || now.type.name !== 'object' || JSON.stringify(now.attrs.rows) === JSON.stringify(rows)) return
    props.view.dispatch(props.view.state.tr.setNodeMarkup(pos, undefined, { ...now.attrs, rows: rows.map((r) => [...r]) }))
  }
  const later = () => {
    clearTimeout(timer)
    timer = window.setTimeout(save, 300)
  }
  const wrap = el('div', 'pd-table-wrap')
  wrap.tabIndex = -1
  const table = el('table', 'pd-table')
  const tools = el('div', 'pd-table-tools')
  const addRow = el('button', 'pd-table-add')
  addRow.type = 'button'
  addRow.innerHTML = `${iconHTML('add', 16)}Row`
  const addCol = el('button', 'pd-table-add')
  addCol.type = 'button'
  addCol.innerHTML = `${iconHTML('add', 16)}Column`
  tools.append(addRow, addCol)
  wrap.append(table)
  body.append(wrap, tools)

  const fit = (t: HTMLTextAreaElement) => {
    t.style.height = 'auto'
    t.style.height = `${t.scrollHeight}px`
  }
  const cell = (r: number, c: number) => table.querySelector<HTMLTextAreaElement>(`textarea[data-r="${r}"][data-c="${c}"]`)
  const focusCell = (r: number, c: number) => {
    const t = cell(r, c)
    t?.focus()
    t?.setSelectionRange(t.value.length, t.value.length)
  }
  const draw = () => {
    table.replaceChildren()
    const cols = rows[0]?.length ?? 1
    // A strip over the header: a column's × to remove it.
    if (cols > 1) {
      const strip = el('tr', 'pd-table-strip')
      for (let c = 0; c < cols; c++) {
        const th = el('td')
        const x = el('button', 'pd-table-x')
        x.type = 'button'
        x.innerHTML = iconHTML('close', 14)
        x.setAttribute('aria-label', `Remove column ${c + 1}`)
        x.addEventListener('click', () => {
          rows = rows.map((r) => r.filter((_, k) => k !== c))
          draw()
          save()
        })
        th.append(x)
        strip.append(th)
      }
      strip.append(el('td'))
      table.append(strip)
    }
    rows.forEach((row, r) => {
      const tr = el('tr', r === 0 ? 'head' : '')
      row.forEach((value, c) => {
        const td = el(r === 0 ? 'th' : 'td')
        const t = el('textarea', 'pd-cell')
        t.rows = 1
        t.value = value
        t.dataset.r = String(r)
        t.dataset.c = String(c)
        t.maxLength = TABLE_MAX.cell
        t.setAttribute('aria-label', `${r === 0 ? 'Header' : `Row ${r}`}, column ${c + 1}`)
        t.placeholder = r === 0 ? `Column ${c + 1}` : ''
        td.append(t)
        tr.append(td)
      })
      const end = el('td', 'pd-table-rowx')
      if (rows.length > 1) {
        const x = el('button', 'pd-table-x')
        x.type = 'button'
        x.innerHTML = iconHTML('close', 14)
        x.setAttribute('aria-label', r === 0 ? 'Remove the header row' : `Remove row ${r}`)
        x.addEventListener('click', () => {
          rows = rows.filter((_, k) => k !== r)
          draw()
          save()
        })
        end.append(x)
      }
      tr.append(end)
      table.append(tr)
    })
    requestAnimationFrame(() => table.querySelectorAll('textarea').forEach(fit))
    addRow.disabled = rows.length >= TABLE_MAX.rows
    addCol.disabled = cols >= TABLE_MAX.cols
  }
  const newRow = () => {
    if (rows.length >= TABLE_MAX.rows) return false
    rows = [...rows, rows[0].map(() => '')]
    draw()
    save()
    return true
  }
  addRow.addEventListener('click', () => newRow() && focusCell(rows.length - 1, 0))
  addCol.addEventListener('click', () => {
    if ((rows[0]?.length ?? 0) >= TABLE_MAX.cols) return
    rows = rows.map((r) => [...r, ''])
    draw()
    save()
    focusCell(0, rows[0].length - 1)
  })
  table.addEventListener('input', (e) => {
    const t = e.target as HTMLTextAreaElement
    if (!t.matches?.('textarea.pd-cell')) return
    rows[Number(t.dataset.r)][Number(t.dataset.c)] = t.value
    fit(t)
    later()
  })
  // Leaving a cell by clicking elsewhere on the page: saved once that click is done (a
  // change in the middle of it would make the editor drop the click).
  table.addEventListener('focusout', () => {
    if (!pointerDown) return save()
    window.addEventListener('pointerup', () => window.setTimeout(save, 0), { once: true })
  })
  table.addEventListener('keydown', (e) => {
    const t = e.target as HTMLTextAreaElement
    if (!t.matches?.('textarea.pd-cell')) return
    const r = Number(t.dataset.r)
    const c = Number(t.dataset.c)
    const cols = rows[0].length
    if (e.key === 'Tab') {
      e.preventDefault()
      const i = r * cols + c + (e.shiftKey ? -1 : 1)
      if (i < 0) return
      if (i >= rows.length * cols) {
        if (newRow()) focusCell(rows.length - 1, 0)
        return
      }
      focusCell(Math.floor(i / cols), i % cols)
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (r === rows.length - 1 && !newRow()) return
      focusCell(r + 1, c)
    } else if (e.key === 'ArrowUp' && r > 0 && t.selectionStart === 0) {
      e.preventDefault()
      focusCell(r - 1, c)
    } else if (e.key === 'ArrowDown' && r < rows.length - 1 && t.selectionEnd === t.value.length) {
      e.preventDefault()
      focusCell(r + 1, c)
    } else if (e.key === 'Escape') {
      // Back to the page, the table selected.
      e.preventDefault()
      save()
      const pos = props.getPos()
      if (typeof pos === 'number') props.view.dispatch(props.view.state.tr.setSelection(NodeSelection.create(props.view.state.doc, pos)))
      props.view.focus()
    }
  })
  draw()
  return {
    update: (next: PMNodeT) => {
      node = next
      const want = tableRows(node.attrs.rows)
      if (JSON.stringify(want) === JSON.stringify(rows)) return
      // Someone else's change (or an undo): redrawn, the cell you're in kept if it's still there.
      const at = document.activeElement as HTMLTextAreaElement | null
      const keep = at && table.contains(at) ? { r: Number(at.dataset.r), c: Number(at.dataset.c), s: at.selectionStart } : null
      rows = want
      draw()
      if (keep) {
        const t = cell(keep.r, keep.c)
        t?.focus()
        t?.setSelectionRange(keep.s, keep.s)
      }
    },
    destroy: () => save(),
  }
}

/** The page's headings (h1–h3), each a link that scrolls to it. */
function contentsView(props: ObjectProps, body: HTMLElement) {
  const list = el('nav', 'pd-toc')
  list.setAttribute('aria-label', 'Contents')
  body.append(list)
  let seen = ''
  const draw = () => {
    const heads: { id: string; level: number; text: string }[] = []
    props.view.state.doc.descendants((n) => {
      if (n.type.name === 'line' && /^h[1-3]$/.test(n.attrs.kind) && n.textContent.trim()) heads.push({ id: n.attrs.id, level: Number(n.attrs.kind[1]), text: plainText(lineText(n)).trim() })
      return n.type.name !== 'line'
    })
    const key = JSON.stringify(heads)
    if (key === seen) return
    seen = key
    list.replaceChildren()
    if (!heads.length) {
      list.append(el('p', 'pd-toc-empty', 'Headings on this page show here.'))
      return
    }
    const top = Math.min(...heads.map((h) => h.level))
    for (const h of heads) {
      const a = el('button', `pd-toc-item l${h.level - top}`, h.text)
      a.type = 'button'
      a.addEventListener('click', () => {
        const target = props.view.dom.querySelector<HTMLElement>(`[data-id="${CSS.escape(h.id)}"]`)
        target?.scrollIntoView({ block: 'start', behavior: 'smooth' })
        target?.classList.add('flash')
        window.setTimeout(() => target?.classList.remove('flash'), 1500)
      })
      list.append(a)
    }
  }
  draw()
  contentsViews.add(draw)
  return { update: () => draw(), destroy: () => contentsViews.delete(draw) }
}

/** A link shown as a card: the page's title, picture and site (worker/preview.ts). */
function cardView(props: ObjectProps, body: HTMLElement, ctx: () => NotesCtx) {
  let url = ''
  const draw = (next: string) => {
    if (next === url && body.childElementCount) return
    url = next
    body.replaceChildren()
    const href = url ? safeHref(url) : null
    if (!href) {
      // No address yet: ask for one.
      const form = el('form', 'pd-bm-ask')
      const input = el('input')
      input.type = 'url'
      input.placeholder = 'Paste a link (https://…)'
      input.setAttribute('aria-label', 'Link for the card')
      const go = el('button', 'pd-bm-go', 'Make card')
      go.type = 'submit'
      form.append(input, go)
      form.addEventListener('submit', (e) => {
        e.preventDefault()
        const ok = safeHref(input.value)
        const pos = props.getPos()
        if (!ok || typeof pos !== 'number') return
        props.view.dispatch(props.view.state.tr.setNodeMarkup(pos, undefined, { ...props.view.state.doc.nodeAt(pos)!.attrs, url: ok }))
      })
      body.append(form)
      return
    }
    const a = el('a', 'pd-bm')
    a.href = href
    a.target = '_blank'
    a.rel = 'noopener noreferrer nofollow'
    const words = el('span', 'pd-bm-words')
    const title = el('span', 'pd-bm-title', href.replace(/^https?:\/\/(www\.)?/, ''))
    const site = el('span', 'pd-bm-site', new URL(href).hostname.replace(/^www\./, ''))
    words.append(title, site)
    a.append(words)
    body.append(a)
    a.classList.add('loading')
    ctx()
      .preview(href)
      .then((p) => {
        a.classList.remove('loading')
        if (!p || url !== next) return
        if (p.title) title.textContent = p.title
        if (p.site) site.textContent = p.site
        if (p.image && /^https:\/\//.test(p.image)) {
          const img = el('img', 'pd-bm-img')
          img.src = p.image
          img.alt = ''
          img.loading = 'lazy'
          img.referrerPolicy = 'no-referrer'
          img.addEventListener('error', () => img.remove())
          a.append(img)
        }
      })
      .catch(() => a.classList.remove('loading'))
  }
  draw(props.node.attrs.url ?? '')
  return { update: (next: PMNodeT) => draw(next.attrs.url ?? ''), destroy: () => {} }
}

/** Page lines on the page, redrawn when pages change (a rename, a new icon): refreshPageLines. */
const pageViews = new Set<() => void>()
export const refreshPageLines = () => pageViews.forEach((f) => f())

const isEmojiIcon = (icon: string) => !/^[a-z0-9_]+$/.test(icon)

/** A link to a page inside this one: its icon and name, as they are now; a click opens it. */
function pageView(props: ObjectProps, body: HTMLElement, ctx: () => NotesCtx) {
  let id = props.node.attrs.page as string | null
  let seen = ''
  const draw = () => {
    const info = id ? ctx().pageInfo(id) : null
    const key = JSON.stringify([id, info])
    if (key === seen) return
    seen = key
    body.replaceChildren()
    if (!info) {
      // Gone (deleted, or a share that stopped): say so, and let the line go.
      const row = el('div', 'pd-pagelink gone')
      row.append(el('span', 'pd-pagelink-icon', '📄'), el('span', 'pd-pagelink-name', 'A page you can’t open any more'))
      const x = el('button', 'pd-table-x')
      x.type = 'button'
      x.innerHTML = iconHTML('close', 14)
      x.setAttribute('aria-label', 'Remove this line')
      x.addEventListener('click', () => {
        const pos = props.getPos()
        const n = typeof pos === 'number' ? props.view.state.doc.nodeAt(pos) : null
        if (typeof pos === 'number' && n) props.view.dispatch(props.view.state.tr.delete(pos, pos + n.nodeSize))
      })
      row.append(x)
      body.append(row)
      return
    }
    const a = el('button', 'pd-pagelink')
    a.type = 'button'
    const tile = el('span', 'pd-pagelink-icon')
    Object.assign(tile.style, info.tile)
    if (info.icon && isEmojiIcon(info.icon)) tile.textContent = info.icon
    else tile.innerHTML = iconHTML(info.icon ?? (info.shared ? 'group' : 'description'), 16)
    const name = el('span', 'pd-pagelink-name', info.name || 'Untitled')
    a.append(tile, name)
    if (info.shared) {
      const s = el('span', 'pd-pagelink-meta')
      s.innerHTML = iconHTML('group', 15)
      s.title = 'Shared'
      a.append(s)
    }
    a.addEventListener('click', () => id && ctx().openPage(id))
    body.append(a)
  }
  draw()
  pageViews.add(draw)
  return {
    update: (next: PMNodeT) => {
      id = next.attrs.page
      draw()
    },
    destroy: () => pageViews.delete(draw),
  }
}

/** A table, the page's contents, or a link card: one line of the page that isn't words. */
export const ObjectNode = Node.create<{ ctx: () => NotesCtx }>({
  name: 'object',
  atom: true,
  selectable: true,
  addOptions: () => ({ ctx: () => noCtx }),
  addAttributes: () => ({
    id: { default: null, parseHTML: (e) => e.getAttribute('data-id'), renderHTML: (a) => ({ 'data-id': a.id }) },
    kind: { default: 'toc', parseHTML: (e) => e.getAttribute('data-kind'), renderHTML: (a) => ({ 'data-kind': a.kind }) },
    rows: {
      default: null,
      parseHTML: (e) => {
        try {
          return JSON.parse(e.getAttribute('data-rows') ?? 'null')
        } catch {
          return null
        }
      },
      renderHTML: (a) => (a.rows ? { 'data-rows': JSON.stringify(a.rows) } : {}),
    },
    url: { default: null, parseHTML: (e) => e.getAttribute('data-url'), renderHTML: (a) => (a.url ? { 'data-url': a.url } : {}) },
    page: { default: null, parseHTML: (e) => e.getAttribute('data-page'), renderHTML: (a) => (a.page ? { 'data-page': a.page } : {}) },
    title: { default: null, parseHTML: (e) => e.getAttribute('data-title'), renderHTML: (a) => (a.title ? { 'data-title': a.title } : {}) },
  }),
  parseHTML: () => [{ tag: 'div[data-object]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-object': '' }],
  addNodeView() {
    const ctx = this.options.ctx
    return (raw) => {
      const props = raw as unknown as ObjectProps
      const dom = el('div')
      const kind = props.node.attrs.kind as string
      const cls = (decos: readonly Decoration[]) => {
        const spec = specOf(decos)
        dom.className = `pd-block object ${kind}${spec.cls ? ` ${spec.cls}` : ''}`
      }
      cls(props.decorations)
      dom.dataset.dragId = props.node.attrs.id
      dom.dataset.id = props.node.attrs.id
      dom.contentEditable = 'false'
      const space = el('span', 'pd-gutter-space')
      const body = el('div', 'pd-object-body')
      dom.append(space, body)
      const inner = kind === 'table' ? tableView(props, body) : kind === 'bookmark' ? cardView(props, body, ctx) : kind === 'page' ? pageView(props, body, ctx) : contentsView(props, body)
      if (ctx().fresh(props.node.attrs.id)) arrive(dom)
      return {
        dom,
        update: (next, decos) => {
          if (next.type !== props.node.type || next.attrs.kind !== kind) return false
          props.node = next
          cls(decos)
          inner.update(next)
          return true
        },
        selectNode: () => dom.classList.add('selected'),
        deselectNode: () => dom.classList.remove('selected'),
        // Its own controls (cells, buttons, the card's link) are the browser's.
        stopEvent: (e) => Boolean((e.target as Element | null)?.closest?.('textarea, input, button, a, form')),
        ignoreMutation: () => true,
        destroy: () => inner.destroy?.(),
      }
    }
  },
})

/** Builds a stored block from an object node (for copying). */
export function objectBlock(n: PMNodeT): Block {
  const kind = n.attrs.kind as BlockType
  if (kind === 'table') return { id: n.attrs.id ?? '', type: 'table', text: '', rows: tableRows(n.attrs.rows) }
  if (kind === 'bookmark') return { id: n.attrs.id ?? '', type: 'bookmark', text: n.attrs.url ?? '' }
  if (kind === 'page') return { id: n.attrs.id ?? '', type: 'page', text: n.attrs.title ?? '', ...(n.attrs.page ? { pageId: n.attrs.page } : {}) }
  return { id: n.attrs.id ?? '', type: 'toc', text: '' }
}

