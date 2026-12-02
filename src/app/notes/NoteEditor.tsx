import { Editor as TipTap } from '@tiptap/core'
import { Selection, type Transaction } from '@tiptap/pm/state'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Menu, MenuItem, MenuSep } from '../../shared/Menu'
import { Icon } from '../../shared/ui'
import { formatDue } from '../dates'
import { iconTile, isObject, MIN_COL_W, newId, PROJECT_COLORS, tableRows, tidyColumns, type Block, type BlockType } from '../model'
import { play, positions } from '../boardDrag'
import { PAGE_TEMPLATES, templateBlocks } from './templates'
import { useStore } from '../store'
import { blocksToDoc, docToBlocks } from './doc'
import { NodeSelection } from '@tiptap/pm/state'
import { holdDrag } from './holdDrag'
import { BLOCK_LABELS, blockToMarkdown } from './markdown'
import { caretIn, clipboardLines, selectLines, clipboardText, currentLine, findLine, fitPasted, indentLines, APART, noCtx, notesDecoKey, notesExtensions, refreshPageLines, selectedLines, type NotesCtx } from './schema'
import { plainText, safeHref } from './inline'
import { LinkPop, type LinkControl } from './LinkPop'
import { folds, previewOf, saveFolds } from './local'
import { CalloutPicker } from './CalloutPicker'
import { KeyboardBar } from './KeyboardBar'

/**
 * The notes page, on TipTap (ProseMirror): one editor for the whole page, so typing,
 * the caret, selecting across lines, copy and paste, and undo are the browser's and the
 * editor's own, on desktop and on phones. Markdown shortcuts as you type, "/" for the
 * block menu, ⋮⋮ beside a line (or a right-click) for its menu and to drag it, and on
 * phones a bar above the keyboard. What's stored is unchanged: `page.blocks` (doc.ts).
 */

const SLASH_TYPES: BlockType[] = ['page', 'p', 'todo', 'h1', 'h2', 'h3', 'h4', 'h5', 'bullet', 'numbered', 'toggle', 'quote', 'callout', 'code', 'divider', 'table', 'toc', 'bookmark']
/** What a line can turn into from ⌘/ or its menu (objects only from "/"). */
const TURN_TYPES: BlockType[] = ['p', 'todo', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'toggle', 'quote', 'callout', 'code']

type SlashChoice = BlockType | 'cols2' | 'cols3'
const SLASH_CHOICES: SlashChoice[] = [...SLASH_TYPES, 'cols2', 'cols3']
const CHOICE_LABELS: Record<SlashChoice, { label: string; icon: string; hint: string }> = {
  ...BLOCK_LABELS,
  cols2: { label: '2 columns', icon: 'view_column_2', hint: '' },
  cols3: { label: '3 columns', icon: 'view_week', hint: '' },
}

/** Android's keyboards (see the Enter note in the editor's DOM events). */
const ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)

/** Phones and tablets (a finger, not a mouse). */
const TOUCH = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches

/** A line made beside `ref` sits in the same column as it. */
const beside = (ref: Block | undefined, block: Block): Block => (ref?.group ? { ...block, group: ref.group, col: ref.col ?? 0 } : block)

type Hover = { id: string; top: number; left: number }
type ColHandles = { group: string; top: number; height: number; handles: { x: number; pct: number }[] }
type Bubble = { top: number; left: number }
/** The format bubble's size (five 34 px buttons): it's kept clear of the words it formats. */
const BUBBLE_H = 40
const BUBBLE_W = 186

/**
 * What the editor is editing: the notes page, or a project's page. On both, a to-do is a
 * checkbox on the page; a line made into a task (its menu) stays in step with it. The
 * editor only knows its lines; these say where they're kept.
 */
export interface PageSource {
  id: string
  blocks: Block[]
  /** The editor's name, for screen readers. */
  label: string
  /** A project's page: lines made into tasks are the project's tasks (renamed, ticked and removed with their lines). */
  projectId?: string
  /**
   * Saves the lines. `had` is the tasks the editor had lines for until now, so a line
   * deleted here takes its task with it. May hand back the lines with something added
   * (a new to-do's task id), for the editor to take in at once.
   */
  save: (blocks: Block[], had: string[]) => Block[] | void
  /** A line's checkbox was clicked. */
  toggle: (line: Block) => void
  /** Pages can be made inside this one ("/" › Page): Notes, and pages right under it. */
  canHoldPages?: boolean
  /** Makes the page a new page line points at (its id made by the editor). */
  makePage?: (id: string) => void
  /** A page line dragged onto another: whether that page can go inside it, and putting it there. */
  canNest?: (pageId: string, into: string) => boolean
  nestPage?: (pageId: string, into: string) => void
  /** A page line duplicated: the page is copied (its own lines from then on), its line right after this one's. */
  copyPage?: (pageId: string) => void
}

const taskIdsOf = (blocks: Block[]) => blocks.flatMap((b) => (b.taskId ? [b.taskId] : []))
type Slash = { id: string; pos: number; query: string; top: number; left: number }
type Drop = { top: number; left: number; width: number }

export function Editor({ page, focusBlock, focusAt }: { page: PageSource; focusBlock?: string | null; focusAt?: number }) {
  const store = useStore()
  const { db, editTask, toast } = store
  const inProject = Boolean(page.projectId)
  const host = useRef<HTMLDivElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const ed = useRef<TipTap | null>(null)
  const [, setTick] = useState(0)
  const pageId = page.id

  // What the editor asks of the page, always current.
  const ctx = useRef<NotesCtx>({ ...noCtx }).current
  ctx.toggle = (lineId) => {
    const b = docBlocks().find((x) => x.id === lineId)
    if (!b) return
    // A to-do that isn't a task yet (nothing written) just ticks.
    if (inProject && !b.taskId) return edit((blocks) => {
      const x = blocks.find((y) => y.id === lineId)
      if (x) x.checked = !x.checked || undefined
    })
    page.toggle(b)
  }
  ctx.openTask = (taskId) => editTask({ id: taskId })
  ctx.folded = (id) => folds.has(id)
  ctx.fold = (id, want) => {
    const now = want ?? !folds.has(id)
    if (now === folds.has(id)) return
    if (now) folds.add(id)
    else folds.delete(id)
    saveFolds()
    // Next frame: this may be called from inside the editor's own command.
    requestAnimationFrame(() => {
      const view = ed.current?.view
      if (view) view.dispatch(view.state.tr.setMeta(notesDecoKey, 'fold').setMeta('addToHistory', false))
    })
  }
  ctx.pickCallout = (id, at) => {
    const box = wrap.current?.getBoundingClientRect()
    const r = at.getBoundingClientRect()
    setCallout({ id, top: r.bottom - (box?.top ?? 0) + 6, left: r.left - (box?.left ?? 0) })
  }
  ctx.preview = previewOf
  ctx.pageInfo = (id) => {
    const p = db.projects.find((x) => x.id === id)
    if (!p || p.id === 'inbox') return null
    return { name: p.name, icon: p.icon, tile: iconTile(p), shared: Boolean(p.shareId) }
  }
  ctx.openPage = (id) => store.openProject(id)
  // Lines that weren't on the page when it opened fade in as they arrive.
  ctx.fresh = (id) => {
    if (!ready.current || known.current.has(id)) {
      known.current.add(id)
      return false
    }
    known.current.add(id)
    return true
  }
  ctx.task = (taskId) => {
    const t = db.tasks.find((x) => x.id === taskId && !x.trashedAt)
    if (!t) return null
    const project = db.projects.find((p) => p.id === t.projectId)
    // On a project's own page, the project goes without saying: just the date, if any.
    if (inProject) return { label: [t.due ? formatDue(t.due).label : '', t.priority < 4 ? `P${t.priority}` : '', t.repeat ? '↻' : ''].filter(Boolean).join(' · '), done: Boolean(t.completedAt), color: null }
    return {
      label: t.due ? formatDue(t.due).label : t.projectId === 'inbox' ? 'Inbox' : (project?.name ?? 'Task'),
      done: Boolean(t.completedAt),
      color: t.projectId !== 'inbox' ? PROJECT_COLORS[project?.color ?? 'slate'] : null,
    }
  }

  const known = useRef(new Set(page.blocks.map((b) => b.id)))
  const ready = useRef(false)
  const [callout, setCallout] = useState<{ id: string; top: number; left: number } | null>(null)
  const [linkOffer, setLinkOffer] = useState<{ id: string; url: string; top: number; left: number } | null>(null)
  /** The link card and form (LinkPop): ⌘K and the format bar open its form. */
  const linkCtl = useRef<LinkControl | null>(null)
  /** ⌘/ on a line: the "turn into" menu, without typing a "/". */
  const [turnMenu, setTurnMenu] = useState<string | null>(null)
  // The editor's key handler was made with the first render: it reads this instead.
  const turnMenuRef = useRef<string | null>(null)
  turnMenuRef.current = turnMenu

  /** The page's lines as the editor has them now. */
  const docBlocks = (): Block[] => (ed.current ? docToBlocks(ed.current.getJSON()) : page.blocks)
  /**
   * What this editor has saved lately. The page hands each save back (sometimes a
   * keystroke or two late): an echo of one of these is never drawn over newer typing.
   */
  const sent = useRef<string[]>([JSON.stringify(page.blocks)])
  const seen = useRef(JSON.stringify(page.blocks))
  /** The tasks this editor has had lines for (a project's page): one gone from it was deleted here. */
  const had = useRef<string[]>(taskIdsOf(page.blocks))
  const remember = (json: string) => {
    sent.current.push(json)
    if (sent.current.length > 60) sent.current.shift()
  }

  /**
   * Task links the page changed as it saved (a new to-do's task id, or a heading letting
   * go of its task), by line, until the editor has them: every save until then carries
   * them, so nothing is made twice or drawn over newer typing.
   */
  const claimed = useRef(new Map<string, string | null>())
  const withClaims = (blocks: Block[]): Block[] => {
    if (!claimed.current.size) return blocks
    return blocks.map((b) => {
      if (!claimed.current.has(b.id)) return b
      const id = claimed.current.get(b.id)
      if (id === null) {
        if (!b.taskId) return b
        const { taskId: _t, ...line } = b
        return line
      }
      return b.taskId === id ? b : { ...b, taskId: id }
    })
  }

  /** Saves what the editor has to the page. */
  const save = () => {
    const blocks: Block[] = withClaims(docBlocks())
    const json = JSON.stringify(blocks)
    if (json === sent.current[sent.current.length - 1]) return
    remember(json)
    const back = page.save(blocks, had.current)
    had.current = taskIdsOf(back ?? blocks)
    if (!back) return
    for (const b of back) {
      const before = blocks.find((x) => x.id === b.id)?.taskId
      if (b.taskId !== before) claimed.current.set(b.id, b.taskId ?? null)
    }
    if (!claimed.current.size) return
    remember(JSON.stringify(back))
    // Into the editor on the next frame (never from inside its own update): just the links.
    requestAnimationFrame(() => {
      if (!ed.current) return
      const now = withClaims(docBlocks())
      claimed.current.clear()
      const json = JSON.stringify(now)
      if (json === JSON.stringify(docBlocks())) return
      remember(json)
      draw(now, false)
    })
  }

  /**
   * Puts lines into the editor. Where only words or settings changed (a checkbox, a task
   * link, another device's typing) just those lines change, so your caret and your undo
   * stay; a change to the page's shape replaces it, keeping the caret on its line.
   */
  const draw = (blocks: Block[], history: boolean) => {
    const editor = ed.current
    if (!editor) return
    const view = editor.view
    const { state } = view
    const next = state.schema.nodeFromJSON(blocksToDoc(blocks))
    const shape = (doc: typeof next) => {
      const out: string[] = []
      doc.descendants((n) => {
        if (n.type.name === 'columns') out.push(`[${n.attrs.group}:${n.childCount}`)
        else if (n.type.name === 'column') out.push(`|${n.childCount}`)
        else if (n.type.name === 'line' || n.type.name === 'divider' || n.type.name === 'object') out.push(`${n.type.name}:${n.attrs.id}`)
        return n.type.name === 'columns' || n.type.name === 'column' || n.type.name === 'doc'
      })
      return out.join(' ')
    }
    const tr = state.tr
    if (shape(state.doc) === shape(next)) {
      const mine: { node: typeof next; pos: number }[] = []
      const theirs: (typeof next)[] = []
      const isLine = (n: typeof next) => n.type.name === 'line' || n.type.name === 'divider' || n.type.name === 'object'
      state.doc.descendants((n, pos) => {
        if (isLine(n)) mine.push({ node: n, pos })
        return n.type.name !== 'line'
      })
      next.descendants((n) => {
        if (isLine(n)) theirs.push(n)
        return n.type.name !== 'line'
      })
      // From the end, so the positions before each change still hold.
      for (let i = mine.length - 1; i >= 0; i--) {
        const { node, pos } = mine[i]
        const want = theirs[i]
        if (node.eq(want)) continue
        if (!node.content.eq(want.content)) tr.replaceWith(pos + 1, pos + 1 + node.content.size, want.content)
        if (JSON.stringify(node.attrs) !== JSON.stringify(want.attrs)) tr.setNodeMarkup(pos, undefined, want.attrs)
      }
    } else {
      const here = currentLine(state)
      const keep = here ? { id: here.node.attrs.id as string, at: state.selection.$from.pos - here.pos - 1 } : null
      tr.replaceWith(0, state.doc.content.size, next.content)
      const f = keep ? findLine(tr.doc, keep.id) : null
      if (f) tr.setSelection(TextSelectionNear(tr, f.pos + 1 + Math.min(keep!.at, f.node.content.size)))
    }
    if (!tr.docChanged) return
    tr.setMeta('addToHistory', history)
    // A whole-line change is one undo step, never joined to the typing around it.
    if (history) tr.setMeta(APART, true)
    if (!history) tr.setMeta('fromPage', true)
    view.dispatch(tr)
  }

  /** A change to whole lines (move, columns, turn into…): one undo step, saved. */
  const edit = (fn: (blocks: Block[]) => void, focus?: { id: string; at: number | 'end' }) => {
    const blocks = docBlocks()
    fn(blocks)
    let tidy = tidyColumns(blocks)
    if (!tidy.length) tidy = [{ id: newId(), type: 'p', text: '' }]
    // Lines that move (or make room) slide to their new places.
    const from = host.current ? positions(host.current) : null
    draw(tidy, true)
    if (from && host.current) play(host.current, from, 200)
    if (focus && ed.current) {
      caretIn(ed.current.view, focus.id, focus.at)
      ed.current.view.focus()
    }
  }

  /* ---------- the editor itself ---------- */

  const [focused, setFocused] = useState(false)
  // The mouse is down in the text (choosing words): the format bubble waits until it's let go,
  // so it never sits over words still being reached for.
  const [selecting, setSelecting] = useState(false)
  useEffect(() => {
    if (TOUCH) return
    const down = (e: MouseEvent) => e.button === 0 && host.current?.contains(e.target as Node) && setSelecting(true)
    const up = () => setSelecting(false)
    document.addEventListener('mousedown', down, true)
    window.addEventListener('mouseup', up, true)
    window.addEventListener('blur', up)
    return () => {
      document.removeEventListener('mousedown', down, true)
      window.removeEventListener('mouseup', up, true)
      window.removeEventListener('blur', up)
    }
  }, [])
  const slashRef = useRef<{ open: Slash | null; index: number; dismissed: string | null }>({ open: null, index: 0, dismissed: null })

  useEffect(() => {
    if (!host.current) return
    const editor = new TipTap({
      element: host.current,
      extensions: notesExtensions(ctx),
      content: blocksToDoc(page.blocks),
      enableCoreExtensions: { clipboardTextSerializer: false },
      editorProps: {
        attributes: { class: 'pd-editor-doc', spellcheck: 'true', 'aria-label': page.label, role: 'textbox', 'aria-multiline': 'true' },
        clipboardTextSerializer: (slice) => clipboardText(slice),
        clipboardTextParser: (text, _ctx, _plain, view) => clipboardLines(text, view.state.schema),
        transformPasted: (slice, view) => fitPasted(slice, view.state),
        handleKeyDown: (_view, e) => {
          // Typing: ⋮⋮ gets out of the way until the mouse moves again.
          if (!e.metaKey && !e.ctrlKey) hideGutter.current()
          if (linkOfferRef.current) setLinkOffer(null)
          // ⌘K: the link form (edit the link here, or link the selected words).
          if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' && linkCtl.current?.edit()) return e.preventDefault(), true
          return slashKey(e) || keysRef.current(e)
        },
        // A link pasted on its own into an empty line: offered as a card too.
        handlePaste: (view, e) => {
          const line = currentLine(view.state)
          // Into a code block: the text exactly, never read as markdown.
          if (line?.node.attrs.kind === 'code') {
            const raw = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n')
            if (!raw) return false
            view.dispatch(view.state.tr.insertText(raw).scrollIntoView())
            return true
          }
          const text = e.clipboardData?.getData('text/plain')?.trim() ?? ''
          if (!line || line.node.attrs.kind !== 'p' || line.node.content.size || !/^https?:\/\/\S+$/i.test(text)) return false
          const href = safeHref(text)
          if (!href) return false
          const { schema } = view.state
          view.dispatch(view.state.tr.insert(line.pos + 1, schema.text(text, [schema.marks.link.create({ href })])))
          const box = wrap.current?.getBoundingClientRect()
          const at = view.coordsAtPos(line.pos + 1)
          setLinkOffer({ id: line.node.attrs.id, url: href, top: at.bottom - (box?.top ?? 0) + 6, left: at.left - (box?.left ?? 0) })
          return true
        },
        // ⌘-click (or Ctrl-click) a link to open it; a plain click puts the caret there.
        handleClick: (_view, _pos, e) => {
          const a = (e.target as Element | null)?.closest?.('a.pd-link') as HTMLAnchorElement | null
          if (!a || !(e.metaKey || e.ctrlKey)) return false
          const href = safeHref(a.getAttribute('href') ?? '')
          if (href) window.open(href, '_blank', 'noopener,noreferrer')
          return true
        },
        handleDOMEvents: {
          // Chrome on Android sends Enter as an edit, not a key ProseMirror acts on, and
          // a line's own DOM (its checkbox, its task chip) hides that edit from it: so Enter
          // (and Shift-Enter) run the editor's own commands here instead.
          beforeinput: (_view, e) => {
            if (!ANDROID) return false
            const type = (e as InputEvent).inputType
            if (type !== 'insertParagraph' && type !== 'insertLineBreak') return false
            e.preventDefault()
            ed.current?.commands.keyboardShortcut(type === 'insertParagraph' ? 'Enter' : 'Shift-Enter')
            return true
          },
          contextmenu: (_view, e) => {
            // Right-click opens the line's menu (its ⋮⋮), not the browser's.
            if (TOUCH) return false
            const el = (e.target as Element).closest<HTMLElement>('[data-drag-id]')
            if (!el) return false
            e.preventDefault()
            hoverLine(el)
            requestAnimationFrame(() => wrap.current?.querySelector<HTMLButtonElement>('.pd-gutter .pd-block-handle')?.click())
            return true
          },
        },
      },
      onUpdate: ({ transaction }) => {
        if (!transaction.getMeta('fromPage')) save()
      },
      onTransaction: () => setTick((n) => n + 1),
      onFocus: () => setFocused(true),
      onBlur: () => window.setTimeout(() => setFocused(Boolean(ed.current?.isFocused)), 120),
    })
    ed.current = editor
    window.setTimeout(() => (ready.current = true), 0)
    return () => {
      editor.destroy()
      ed.current = null
    }
  }, [])

  // Opened at a line (from search, or a task's "Open note"), or sent to one while the
  // page is open: there, briefly lit.
  useEffect(() => {
    const editor = ed.current
    if (!focusBlock || !editor || !host.current) return
    caretIn(editor.view, focusBlock, 'end')
    editor.view.focus()
    const el = host.current.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusBlock)}"]`)
    el?.scrollIntoView({ block: 'center' })
    el?.classList.add('flash')
    const t = window.setTimeout(() => el?.classList.remove('flash'), 1700)
    return () => window.clearTimeout(t)
  }, [focusBlock, focusAt])

  // Phones: the line you're typing in stays the thing in view, above the keyboard and its
  // bar. iOS doesn't shrink the page for the keyboard (only the visual viewport), so the
  // browser's own scrolling leaves the caret behind them. Two things keep it in sight:
  //  - Room: while the keyboard's up, the page gets as much space under its last line as
  //    the keyboard covers (`--pd-kbd`, on the tail), so even the last lines can scroll
  //    up above it. Without it there's nothing left to scroll and the line stays hidden.
  //  - Scrolling: when the keyboard comes up (or settles) the line is brought to the upper
  //    part of what's visible, at once (a smooth scroll fights the keyboard's own
  //    animation); as the caret moves while typing, only as far as needed, smoothly.
  useEffect(() => {
    const vv = window.visualViewport
    if (!TOUCH || !vv) return
    const root = document.documentElement
    let frame = 0
    const timers: number[] = []
    const reveal = (how: 'open' | 'typing') => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const editor = ed.current
        if (!editor?.isFocused) return
        // What the keyboard covers of the window (0 when it's down, or on a resizing browser).
        const covered = Math.max(0, Math.round(window.innerHeight - vv.height))
        const was = root.style.getPropertyValue('--pd-kbd')
        if (was !== `${covered}px`) root.style.setProperty('--pd-kbd', `${covered}px`)
        let caret: { top: number; bottom: number }
        try {
          caret = editor.view.coordsAtPos(editor.state.selection.head)
        } catch {
          return
        }
        const bar = document.querySelector<HTMLElement>('.pd-kbd-bar')?.offsetHeight ?? 44
        const head = document.querySelector<HTMLElement>('.top-bar')
        const headBottom = head && getComputedStyle(head).position !== 'static' ? Math.max(0, head.getBoundingClientRect().bottom) : 0
        const top = vv.offsetTop + Math.max(headBottom, 0) + 12
        const bottom = vv.offsetTop + vv.height - bar - 20
        if (bottom - top < 40) return
        if (how === 'open') {
          // Out of sight, or in the bottom third: up to about a third of the way down.
          const aim = top + (bottom - top) * 0.33
          if (caret.bottom > top + (bottom - top) * 0.7 || caret.top < top) window.scrollBy({ top: caret.top - aim, behavior: 'auto' })
        } else if (caret.bottom > bottom) window.scrollBy({ top: caret.bottom - bottom + 24, behavior: 'smooth' })
        else if (caret.top < top) window.scrollBy({ top: caret.top - top - 16, behavior: 'smooth' })
      })
    }
    const opening = () => {
      reveal('open')
      // The keyboard may still be animating up: look again as it settles.
      for (const ms of [120, 300, 600]) timers.push(window.setTimeout(() => reveal('open'), ms))
    }
    let lastHeight = vv.height
    const onResize = () => {
      // Shorter: the keyboard came up (or grew). Taller: it went down; the room goes too.
      const shorter = vv.height < lastHeight - 40
      lastHeight = vv.height
      reveal(shorter ? 'open' : 'typing')
    }
    const onBlur = () => {
      // Moving to another line blurs for a moment: only take the room away once it's really gone.
      timers.push(
        window.setTimeout(() => {
          if (!ed.current?.isFocused) root.style.removeProperty('--pd-kbd')
        }, 400),
      )
    }
    const onSel = () => reveal('typing')
    vv.addEventListener('resize', onResize)
    const editor = ed.current
    editor?.on('focus', opening)
    editor?.on('selectionUpdate', onSel)
    editor?.on('blur', onBlur)
    return () => {
      cancelAnimationFrame(frame)
      for (const t of timers) clearTimeout(t)
      vv.removeEventListener('resize', onResize)
      editor?.off('focus', opening)
      editor?.off('selectionUpdate', onSel)
      editor?.off('blur', onBlur)
      root.style.removeProperty('--pd-kbd')
    }
  }, [])

  // Where you were on this page, on this device: back there when it opens again (unless
  // it opens at a line). And which heading you're under, for the outline.
  const [activeHead, setActiveHead] = useState<string | null>(null)
  useEffect(() => {
    const key = `planda:scroll:${pageId}`
    if (!focusBlock) {
      let y = 0
      try {
        y = Number(localStorage.getItem(key)) || 0
      } catch {
        y = 0
      }
      if (y > 0) requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)))
    }
    let frame = 0
    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        try {
          localStorage.setItem(key, String(Math.round(window.scrollY)))
        } catch {
          // Not remembered: fine.
        }
        const heads = [...(host.current?.querySelectorAll<HTMLElement>('.pd-block.h1, .pd-block.h2, .pd-block.h3') ?? [])]
        let on: string | null = null
        for (const h of heads) {
          if (h.getBoundingClientRect().top < 140) on = h.dataset.id ?? on
          else break
        }
        setActiveHead((cur) => (cur === on ? cur : on))
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
    }
  }, [])

  // The page changed elsewhere (another device, a task ticked, a line made a task).
  useEffect(() => {
    const json = JSON.stringify(page.blocks)
    if (json === seen.current) return
    seen.current = json
    // Every task the page now has a line for has been in this editor (drawn, or its own).
    had.current = [...new Set([...had.current.filter((id) => taskIdsOf(docBlocks()).includes(id)), ...taskIdsOf(page.blocks)])]
    if (sent.current.includes(json)) return
    if (JSON.stringify(docBlocks()) === json) return
    remember(json)
    draw(page.blocks, false)
    had.current = [...new Set([...had.current, ...taskIdsOf(docBlocks())])]
  }, [page.blocks])

  // Task chips follow their tasks; page lines their pages (renamed, a new icon).
  useEffect(() => {
    const view = ed.current?.view
    if (view) view.dispatch(view.state.tr.setMeta(notesDecoKey, 'tasks').setMeta('addToHistory', false))
    refreshPageLines()
  }, [db.tasks, db.projects])

  /* ---------- "/" for the block menu ---------- */

  const state = ed.current?.state
  const here = state ? currentLine(state) : null
  let slash: Slash | null = null
  const forced = Boolean(turnMenu && here && turnMenu === here.node.attrs.id)
  if (turnMenu && !forced) queueMicrotask(() => setTurnMenu(null))
  // ⌘/'s menu opens over a selection too (it turns every line in it).
  if (ed.current && state && here && (state.selection.empty || forced) && focused) {
    const text = here.node.textContent
    const s = slashRef.current
    if (forced) {
      const box = wrap.current?.getBoundingClientRect()
      const at = ed.current.view.coordsAtPos(here.pos + 1)
      slash = { id: here.node.attrs.id, pos: here.pos, query: '', top: at.bottom - (box?.top ?? 0) + 4, left: at.left - (box?.left ?? 0) }
    } else if (!text.startsWith('/')) s.dismissed = null
    else if (s.dismissed !== here.node.attrs.id) {
      const box = wrap.current?.getBoundingClientRect()
      const at = ed.current.view.coordsAtPos(here.pos + 1)
      slash = { id: here.node.attrs.id, pos: here.pos, query: text.slice(1).toLowerCase(), top: at.bottom - (box?.top ?? 0) + 4, left: at.left - (box?.left ?? 0) }
    }
  }
  const inColumns = (id: string) => Boolean(docBlocks().find((x) => x.id === id)?.group)
  /** What a line can turn into: a page too, where this page can hold pages (not at the nesting limit). */
  const turnTypes: BlockType[] = page.canHoldPages && page.makePage ? [...TURN_TYPES, 'page'] : TURN_TYPES
  const choices = slash
    ? forced
      ? (turnTypes as SlashChoice[])
      : SLASH_CHOICES.filter((t) => (t !== 'page' || page.canHoldPages) && (!inColumns(slash!.id) || (t !== 'cols2' && t !== 'cols3')) && (!slash!.query || CHOICE_LABELS[t].label.toLowerCase().includes(slash!.query) || t.includes(slash!.query)))
    : []
  if (!slash || slashRef.current.open?.id !== slash.id) slashRef.current.index = 0
  slashRef.current.open = slash
  const choicesRef = useRef(choices)
  choicesRef.current = choices

  function slashKey(e: KeyboardEvent): boolean {
    const s = slashRef.current
    if (!s.open) return false
    const list = choicesRef.current
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      s.index = (s.index + (e.key === 'ArrowDown' ? 1 : -1) + Math.max(1, list.length)) % Math.max(1, list.length)
      setTick((n) => n + 1)
      return true
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && list.length) {
      pickSlash(s.open.id, list[Math.min(s.index, list.length - 1)])
      return true
    }
    if (e.key === 'Escape') {
      s.dismissed = s.open.id
      setTurnMenu(null)
      setTick((n) => n + 1)
      return true
    }
    // ⌘/'s menu: other keys close it and do what they do.
    if (turnMenuRef.current && !['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) setTurnMenu(null)
    return false
  }

  const pickSlash = (id: string, choice: SlashChoice) => {
    slashRef.current.dismissed = null
    const keepWords = Boolean(turnMenuRef.current)
    setTurnMenu(null)
    if (choice === 'cols2' || choice === 'cols3') return makeColumns(id, choice === 'cols2' ? 2 : 3)
    // ⌘/ with several lines selected turns them all (into one code block, for code).
    const many = keepWords ? menuLines(id) : [id]
    if (many.length > 1) return turnAll(many, choice)
    turnInto(id, choice, !keepWords)
  }

  /* ---------- keys: move, duplicate, turn into ---------- */

  /** The lines the selection covers (or the caret's), in page order. */
  const pickedIds = () => {
    const editor = ed.current
    if (!editor) return []
    if (editor.state.selection instanceof NodeSelection) return [editor.state.selection.node.attrs.id as string]
    return selectedLines(editor.state).map((f) => f.node.attrs.id as string)
  }
  /** ⌘⇧↑ / ⌘⇧↓: the lines move one place, the caret with them. */
  const nudge = (by: -1 | 1) => {
    const ids = pickedIds()
    if (!ids.length) return
    const blocks = docBlocks()
    const first = blocks.findIndex((x) => x.id === ids[0])
    const last = blocks.findIndex((x) => x.id === ids[ids.length - 1])
    if (first < 0 || last < 0) return
    const at = keep()
    if (by < 0) {
      if (first === 0) return
      moveBlocks(ids, blocks[first - 1].id)
    } else {
      if (last >= blocks.length - 1) return
      moveBlocks(ids, blocks[last + 2]?.id ?? null)
    }
    if (!ed.current) return
    // Several lines (or a page line) stay selected, to move again or delete together.
    if (ids.length > 1 || !at) selectLines(ed.current.view, ids[0], ids[ids.length - 1])
    else caretIn(ed.current.view, at.id, at.at)
  }
  /** ⌘D: the lines again, just after them; the caret goes to the copy. */
  const duplicate = (ids = pickedIds()) => {
    if (!ids.length) return
    const at = keep()
    const copies = new Map<string, string>()
    // Page lines copy their page (two lines on one page would change together); the rest copy here.
    const pageIds = docBlocks().flatMap((x) => (ids.includes(x.id) && x.type === 'page' && x.pageId ? [x.pageId] : []))
    const lineIds = docBlocks().flatMap((x) => (ids.includes(x.id) && x.type !== 'page' ? [x.id] : []))
    if (lineIds.length) edit((blocks) => {
      const picked = blocks.filter((x) => lineIds.includes(x.id))
      const lastAt = blocks.findIndex((x) => x.id === picked[picked.length - 1]?.id)
      if (lastAt < 0) return
      const made = picked.map(({ taskId: _t, ...b }) => {
        const id = newId()
        copies.set(b.id, id)
        return { ...b, id, ...(b.rows ? { rows: tableRows(b.rows) } : {}) }
      })
      blocks.splice(lastAt + 1, 0, ...made)
    })
    for (const id of pageIds) page.copyPage?.(id)
    const target = copies.get(at?.id ?? ids[0])
    if (target && ed.current) {
      caretIn(ed.current.view, target, at?.at ?? 'end')
      ed.current.view.focus()
    }
  }
  const keysRef = useRef<(e: KeyboardEvent) => boolean>(() => false)
  keysRef.current = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey
    if (!mod || e.altKey) return false
    if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      nudge(e.key === 'ArrowUp' ? -1 : 1)
      return true
    }
    if (!e.shiftKey && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault()
      duplicate()
      return true
    }
    if (e.key === '/') {
      const h = ed.current ? currentLine(ed.current.state) : null
      if (!h) return false
      e.preventDefault()
      setTurnMenu(h.node.attrs.id)
      slashRef.current.index = 0
      return true
    }
    return false
  }
  const linkOfferRef = useRef(linkOffer)
  linkOfferRef.current = linkOffer

  /* ---------- lines ---------- */

  const turnInto = (id: string, type: BlockType, clear = false) => {
    if (type === 'page') {
      // A new page inside this one, linked from this line: its words are the page's name, and
      // you stay here. A line with no words opens the new page, its name ready to type.
      if (!page.canHoldPages || !page.makePage) return
      const pageId = newId()
      let name = ''
      edit((blocks) => {
        const i = blocks.findIndex((x) => x.id === id)
        if (i < 0) return
        name = clear ? '' : plainText(blocks[i].text).trim().slice(0, 80)
        const { indent: _i, checked: _c, taskId: _t, emoji: _e, tone: _o, lang: _l, ...place } = blocks[i]
        // A line to type in after it: always at the end of the page; otherwise only for a new,
        // unnamed page (a named one leaves the lines around it as they were).
        const after = blocks[i + 1]
        const room = !after || after.group !== blocks[i].group || (!name && !(after.type === 'p' && !after.text))
        blocks.splice(i, 1, { ...place, type: 'page', text: name || 'Untitled', pageId }, ...(room ? [beside(blocks[i], { id: newId(), type: 'p', text: '' })] : []))
      })
      page.makePage(pageId)
      if (name) store.mutate((d) => {
        const p = d.projects.find((x) => x.id === pageId)
        if (p) p.name = name
      })
      if (!name) store.openProject(pageId, true)
      else toast(`“${name}” is a page now`)
      return
    }
    if (type === 'table' || type === 'toc' || type === 'bookmark') {
      // An object takes the line's place, with a line after it to keep typing in.
      const next: Block = { id: newId(), type: 'p', text: '' }
      edit((blocks) => {
        const i = blocks.findIndex((x) => x.id === id)
        if (i < 0) return
        const words = clear ? '' : plainText(blocks[i].text).trim()
        const url = type === 'bookmark' ? (safeHref(words) ?? '') : ''
        const made: Block = type === 'table' ? { id, type, text: '', rows: tableRows(null) } : { id, type, text: url }
        const { indent: _i, checked: _c, taskId: _t, ...place } = blocks[i]
        blocks.splice(i, 1, { ...place, ...made }, beside(blocks[i], next))
      })
      // A table starts in its first cell; a card without a link, in its box.
      requestAnimationFrame(() => {
        const el = host.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
        const box = el?.querySelector<HTMLElement>('textarea, input')
        if (box) box.focus()
        else if (ed.current) {
          caretIn(ed.current.view, next.id, 0)
          ed.current.view.focus()
        }
      })
      return
    }
    if (type === 'divider') {
      // A divider, with somewhere to keep typing after it.
      const next: Block = { id: newId(), type: 'p', text: '' }
      edit((blocks) => {
        const i = blocks.findIndex((x) => x.id === id)
        if (i < 0) return
        next.text = clear ? '' : blocks[i].text
        blocks.splice(i, 1, beside(blocks[i], { id, type: 'divider', text: '' }), beside(blocks[i], next))
      }, { id: next.id, at: 0 })
      return
    }
    edit((blocks) => {
      const b = blocks.find((x) => x.id === id)
      if (!b || isObject(b.type)) return
      if (clear) b.text = ''
      b.type = type
      if (type !== 'todo') delete b.checked
      if (type !== 'callout') {
        delete b.emoji
        delete b.tone
      }
    }, { id, at: 'end' })
  }

  /** Several lines at once turn into one kind (a divider is one line's choice). */
  const turnAll = (ids: string[], type: BlockType) => {
    if (type === 'code') {
      // Lines next to each other become one code block (not one block a line): what each
      // line shows is a line of code, its indent two spaces a level.
      let first: string | null = null
      edit((blocks) => {
        let k = 0
        while (k < blocks.length) {
          const b = blocks[k]
          if (!ids.includes(b.id) || isObject(b.type) || b.type === 'divider') {
            k++
            continue
          }
          let end = k + 1
          while (end < blocks.length && ids.includes(blocks[end].id) && !isObject(blocks[end].type) && blocks[end].type !== 'divider' && blocks[end].group === b.group && (blocks[end].col ?? 0) === (b.col ?? 0)) end++
          const run = blocks.slice(k, end)
          const base = Math.min(...run.map((x) => x.indent ?? 0))
          const text = run.map((x) => '  '.repeat((x.indent ?? 0) - base) + (x.type === 'code' ? x.text : plainText(x.text))).join('\n')
          const lang = run.find((x) => x.type === 'code' && x.lang)?.lang
          const { checked: _c, taskId: _t, emoji: _e, tone: _o, lang: _l, indent: _i, ...place } = b
          blocks.splice(k, run.length, { ...place, type: 'code', text, ...(lang ? { lang } : {}), ...(base ? { indent: base } : {}) })
          first ??= b.id
          k++
        }
      })
      if (first && ed.current) caretIn(ed.current.view, first, 'end')
      return
    }
    if (type === 'page') {
      // Each line with words becomes a page inside this one, named by them.
      if (!page.canHoldPages || !page.makePage) return
      const made: { pageId: string; name: string }[] = []
      const pageIds = ids.map(() => newId())
      edit((blocks) => {
        ids.forEach((id, k) => {
          const i = blocks.findIndex((x) => x.id === id)
          if (i < 0 || isObject(blocks[i].type) || blocks[i].type === 'divider') return
          const name = plainText(blocks[i].text).trim().slice(0, 80)
          if (!name) return
          const { indent: _i, checked: _c, taskId: _t, emoji: _e, tone: _o, lang: _l, ...place } = blocks[i]
          blocks.splice(i, 1, { ...place, type: 'page', text: name, pageId: pageIds[k] })
          made.push({ pageId: pageIds[k], name })
        })
      })
      for (const m of made) page.makePage(m.pageId)
      if (made.length)
        store.mutate((d) => {
          for (const m of made) {
            const p = d.projects.find((x) => x.id === m.pageId)
            if (p) p.name = m.name
          }
        })
      if (made.length) toast(`${made.length} page${made.length === 1 ? '' : 's'} made`)
      return
    }
    edit((blocks) => {
      for (const b of blocks) {
        if (!ids.includes(b.id) || isObject(b.type)) continue
        b.type = type
        if (type !== 'todo') delete b.checked
      }
    })
  }

  /** This line becomes the first of a row of columns, each of the others starting empty. */
  const makeColumns = (id: string, n: number) => {
    const group = newId()
    edit((blocks) => {
      const i = blocks.findIndex((x) => x.id === id)
      if (i < 0) return
      const x = blocks[i]
      x.text = x.text.startsWith('/') ? '' : x.text
      x.group = group
      x.col = 0
      delete x.indent
      blocks.splice(i + 1, 0, ...Array.from({ length: n - 1 }, (_, k): Block => ({ id: newId(), type: 'p', text: '', group, col: k + 1 })))
    }, { id, at: 'end' })
  }

  /** A third column at the end of the row (the widths even out again). */
  const addColumn = (group: string) => {
    const id = newId()
    edit((blocks) => {
      let last = -1
      blocks.forEach((x, k) => x.group === group && (last = k))
      if (last < 0) return
      for (const x of blocks) if (x.group === group) delete x.w
      blocks.splice(last + 1, 0, { id, type: 'p', text: '', group, col: 2 })
    }, { id, at: 'end' })
  }

  /** Back to ordinary lines: column one's, then column two's, and so on. */
  const removeColumns = (group: string) =>
    edit((blocks) => {
      for (let k = blocks.length - 1; k >= 0; k--) {
        const x = blocks[k]
        if (x.group !== group) continue
        // Empty lines that only held a column open go too.
        if (x.type === 'p' && !x.text && !x.taskId) {
          blocks.splice(k, 1)
          continue
        }
        delete x.group
        delete x.col
      }
    })

  /**
   * Lines moved (dragged by ⋮⋮, held on a phone, or the bar's arrows), landing before
   * `before`. `zone` is where they were dropped: '' for the page, `<group>:<col>` for a
   * column; without one, they join whatever they land just before.
   */
  const moveBlocks = (ids: string[], before: string | null, zone?: string) =>
    edit((blocks) => {
      const moving = blocks.filter((x) => ids.includes(x.id))
      if (!moving.length) return
      if (before && ids.includes(before)) {
        const last = blocks.findIndex((x) => x.id === moving[moving.length - 1].id)
        before = blocks.slice(last + 1).find((x) => !ids.includes(x.id))?.id ?? null
      }
      for (const m of moving) blocks.splice(blocks.indexOf(m), 1)
      let place: { group: string; col: number } | null
      if (zone !== undefined) {
        const [group, col] = zone.split(':')
        place = group ? { group, col: Number(col) || 0 } : null
      } else {
        const next = before ? blocks.find((x) => x.id === before) : undefined
        place = next?.group ? { group: next.group, col: next.col ?? 0 } : null
      }
      for (const m of moving) {
        if (place) Object.assign(m, place)
        else {
          delete m.group
          delete m.col
        }
      }
      let to = before ? blocks.findIndex((x) => x.id === before) : -1
      if (to < 0 && place) {
        const lastInCol = blocks.reduce((at, x, i) => (x.group === place!.group && (x.col ?? 0) === place!.col ? i : at), -1)
        if (lastInCol >= 0) to = lastInCol + 1
      }
      blocks.splice(to < 0 ? blocks.length : to, 0, ...moving)
    })
  const step = (id: string, by: -1 | 1) => {
    const blocks = docBlocks()
    const i = blocks.findIndex((x) => x.id === id)
    const target = blocks[i + by]
    if (!target) return
    moveBlocks([id], by < 0 ? target.id : (blocks[i + 2]?.id ?? null))
  }

  const deleteLines = (ids: string[], what = 'deleted') => {
    if (!ids.length) return
    edit((blocks) => {
      for (let k = blocks.length - 1; k >= 0; k--) if (ids.includes(blocks[k].id)) blocks.splice(k, 1)
    })
    toast(`${ids.length} line${ids.length === 1 ? '' : 's'} ${what}`, () => ed.current?.commands.undo())
  }

  /** The lines a line's menu acts on: the selection, when the line is in it, or that line alone. */
  const menuLines = (id: string) => {
    const sel = ed.current ? selectedLines(ed.current.state).map((f) => f.node.attrs.id as string) : []
    return sel.length > 1 && sel.includes(id) ? sel : [id]
  }
  /** ⌫ or Delete with a line's menu open (⋮⋮ clicked): the line goes (or the selected lines), page lines too. */
  const menuKey = (e: KeyboardEvent, id: string) => {
    if (e.key !== 'Backspace' && e.key !== 'Delete') return false
    if ((e.target as Element | null)?.closest?.('input, textarea')) return false
    deleteLines(menuLines(id))
    return true
  }

  /** A line's menu (pages are pages: a line is never made a task): turn it into another kind, columns, copy, duplicate, delete. */
  const lineMenu = (id: string, close: () => void) => {
    const all = docBlocks()
    const b = all.find((x) => x.id === id)
    if (!b) return null
    // Several lines selected, this one among them: the menu acts on all of them.
    const ids = menuLines(id)
    const picked = all.filter((x) => ids.includes(x.id))
    const many = picked.length > 1
    const turn = (t: BlockType) => (many ? turnAll(ids, t) : turnInto(b.id, t))
    const words = picked.some((x) => !isObject(x.type))
    const linked = !many && b.type === 'page' && b.pageId ? b.pageId : null
    return (
      <>
        {linked && (
          <>
            <MenuItem icon="open_in_new" label="Open page" onClick={() => (close(), store.openProject(linked))} />
            <MenuSep />
          </>
        )}
        {words &&
          turnTypes.map((t) => (
            <MenuItem key={t} icon={BLOCK_LABELS[t].icon} label={`Turn into ${BLOCK_LABELS[t].label.toLowerCase()}`} on={picked.every((x) => x.type === t)} onClick={() => (close(), turn(t))} />
          ))}
        {many ? null : b.group ? (
          <>
            {docBlocks().every((x) => x.group !== b.group || (x.col ?? 0) < 2) && <MenuItem icon="view_week" label="Add a column" onClick={() => (close(), addColumn(b.group!))} />}
            <MenuItem icon="view_agenda" label="Remove columns" onClick={() => (close(), removeColumns(b.group!))} />
          </>
        ) : (
          !isObject(b.type) && (
            <>
              <MenuItem icon="view_column_2" label="Turn into 2 columns" onClick={() => (close(), makeColumns(b.id, 2))} />
              <MenuItem icon="view_week" label="Turn into 3 columns" onClick={() => (close(), makeColumns(b.id, 3))} />
            </>
          )
        )}
        <MenuSep />
        {many ? (
          <MenuItem icon="delete" label={`Delete ${picked.length} lines`} hint="⌫" danger onClick={() => (close(), deleteLines(ids))} />
        ) : (
          <>
            <MenuItem
              icon="content_copy"
              label={isObject(b.type) ? 'Copy as markdown' : 'Copy text'}
              onClick={async () => {
                close()
                try {
                  await navigator.clipboard.writeText(isObject(b.type) ? blockToMarkdown(b) : plainText(b.text))
                  toast('Copied.')
                } catch {
                  toast('Couldn’t copy here.')
                }
              }}
            />
            <MenuItem
              icon="control_point_duplicate"
              label="Duplicate"
              hint="⌘D"
              onClick={() => {
                close()
                duplicate([b.id])
              }}
            />
            <MenuItem icon="delete" label="Delete line" hint="⌫" danger onClick={() => (close(), deleteLines([b.id]))} />
          </>
        )}
      </>
    )
  }

  /* ---------- ⋮⋮ beside the line under the pointer, and dragging by it ---------- */

  const [hover, setHover] = useState<Hover | null>(null)
  const hideGutter = useRef(() => {})
  hideGutter.current = () => !menuOpen && setHover(null)
  const [menuOpen, setMenuOpen] = useState(false)
  // While a line's menu is open, the lines it acts on show as selected.
  useEffect(() => {
    if (!menuOpen || !hover) return
    const els = menuLines(hover.id).flatMap((id) => [...(host.current?.querySelectorAll<HTMLElement>(`[data-id="${CSS.escape(id)}"]`) ?? [])])
    for (const el of els) el.classList.add('pd-menu-line')
    return () => els.forEach((el) => el.classList.remove('pd-menu-line'))
  }, [menuOpen, hover?.id])
  const hoverLine = (el: HTMLElement) => {
    const box = wrap.current?.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const text = el.querySelector('.pd-block-text') ?? el
    const tr = text.getBoundingClientRect()
    // Level with the line's first row of text (headings sit lower).
    const top = (el.classList.contains('divider') ? r.top + r.height / 2 - 14 : tr.top + Math.max(0, (Math.min(tr.height, 40) - 28) / 2)) - (box?.top ?? 0)
    // Beside the line, wherever its indent puts it.
    const space = el.querySelector('.pd-gutter-space')?.getBoundingClientRect()
    const left = (space ? space.left : r.left) - (box?.left ?? 0)
    setHover((h) => (h && h.id === el.dataset.dragId && Math.abs(h.top - top) < 1 && Math.abs(h.left - left) < 1 ? h : { id: el.dataset.dragId!, top, left }))
  }
  const [drop, setDrop] = useState<Drop | null>(null)
  /**
   * What's in hand while dragging: the lines picked up are marked where they are, and a
   * copy of them follows the pointer, so it's clear what's moving, not only where to.
   */
  const ghost = useRef<HTMLElement | null>(null)
  const pickUp = (ids: string[], x: number, y: number) => {
    const els = [...(host.current?.querySelectorAll<HTMLElement>('[data-drag-id]') ?? [])].filter((el) => ids.includes(el.dataset.dragId!))
    for (const el of els) el.classList.add('pd-gripped')
    const g = document.createElement('div')
    g.className = 'pd-drag-ghost'
    g.setAttribute('aria-hidden', 'true')
    for (const el of els.slice(0, 4)) {
      const copy = el.cloneNode(true) as HTMLElement
      copy.classList.remove('pd-gripped')
      copy.removeAttribute('data-drag-id')
      copy.removeAttribute('data-id')
      copy.querySelectorAll('[contenteditable]').forEach((c) => c.removeAttribute('contenteditable'))
      g.append(copy)
    }
    if (els.length > 4) g.append(Object.assign(document.createElement('div'), { className: 'pd-drag-more', textContent: `+${els.length - 4} more` }))
    const w = els[0]?.getBoundingClientRect().width
    if (w) g.style.width = `${Math.min(w, 560)}px`
    document.body.append(g)
    ghost.current = g
    follow(x, y)
  }
  const follow = (x: number, y: number) => {
    if (ghost.current) ghost.current.style.transform = `translate(${x + 14}px, ${y + 10}px)`
  }
  const putDown = () => {
    ghost.current?.remove()
    ghost.current = null
    host.current?.querySelectorAll('.pd-gripped').forEach((el) => el.classList.remove('pd-gripped'))
  }
  useEffect(() => () => ghost.current?.remove(), [])
  const dragging = useRef<{ ids: string[]; x: number; y: number; moved: boolean; before: string | null; zone: string; pointer: number; into?: string | null } | null>(null)

  /**
   * A page line held over the middle of another page line, one that can hold it: it goes
   * inside that page (rather than before or after its line). Returns the target's line id.
   */
  const nestOver = (lineId: string, target: HTMLElement | null, y: number): string | null => {
    if (!target || !page.canNest || target.dataset.dragId === lineId) return null
    const all = docBlocks()
    const from = all.find((x) => x.id === lineId)
    const to = all.find((x) => x.id === target.dataset.dragId)
    if (from?.type !== 'page' || !from.pageId || to?.type !== 'page' || !to.pageId) return null
    const r = target.getBoundingClientRect()
    if (y < r.top + r.height * 0.2 || y > r.bottom - r.height * 0.2) return null
    return page.canNest(from.pageId, to.pageId) ? to.id : null
  }
  const nestLine = (lineId: string, intoLine: string) => {
    const all = docBlocks()
    const from = all.find((x) => x.id === lineId)?.pageId
    const to = all.find((x) => x.id === intoLine)?.pageId
    if (from && to) page.nestPage?.(from, to)
  }
  const markInto = (lineId: string | null) => {
    host.current?.querySelectorAll('.pd-drop-into').forEach((el) => el.classList.remove('pd-drop-into'))
    if (lineId) host.current?.querySelector(`[data-drag-id="${CSS.escape(lineId)}"]`)?.classList.add('pd-drop-into')
  }

  /** Where a drag at (x, y) lands: before which line, and in which column (or the page). */
  const landing = (x: number, y: number, ids: string[]) => {
    const root = host.current!
    const col = (document.elementFromPoint(x, y) as Element | null)?.closest<HTMLElement>('.pd-col')
    const scope: HTMLElement = col && root.contains(col) ? col : (root.querySelector('.ProseMirror') as HTMLElement)
    const zone = col && root.contains(col) ? `${col.parentElement!.dataset.group}:${[...col.parentElement!.children].indexOf(col)}` : ''
    // On the page: its lines and its rows of columns, each as one place to land.
    const items = [...scope.children].filter((c): c is HTMLElement => c instanceof HTMLElement && (c.matches('[data-drag-id]') || c.matches('.pd-cols')) && !ids.includes(c.dataset.dragId ?? ''))
    let before: string | null = null
    let line: number | null = null
    for (const it of items) {
      const r = it.getBoundingClientRect()
      if (y < r.top + r.height / 2) {
        before = it.dataset.dragId ?? it.querySelector<HTMLElement>('[data-drag-id]')?.dataset.dragId ?? null
        line = r.top
        break
      }
    }
    const sr = scope.getBoundingClientRect()
    if (line === null) {
      const last = items[items.length - 1]
      line = last ? last.getBoundingClientRect().bottom : sr.top
    }
    const box = wrap.current!.getBoundingClientRect()
    setDrop({ top: line - box.top - 1, left: sr.left - box.left + 24, width: sr.width - 24 })
    return { before, zone }
  }

  const gripDown = (e: PointerEvent) => {
    if ((e.target as Element).closest('.menu-pop') || !hover) return
    const sel = ed.current ? selectedLines(ed.current.state).map((f) => f.node.attrs.id as string) : []
    dragging.current = { ids: sel.length > 1 && sel.includes(hover.id) ? sel : [hover.id], x: e.clientX, y: e.clientY, moved: false, before: null, zone: '', pointer: e.pointerId }
  }
  const gripMove = (e: PointerEvent) => {
    const d = dragging.current
    if (!d || e.pointerId !== d.pointer || !(e.buttons & 1)) return
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return
      d.moved = true
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      document.body.classList.add('dragging')
      pickUp(d.ids, e.clientX, e.clientY)
    }
    e.preventDefault()
    follow(e.clientX, e.clientY)
    const over = d.ids.length === 1 ? (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.closest<HTMLElement>('.pd-block.object.page[data-drag-id]') ?? null : null
    d.into = d.ids.length === 1 ? nestOver(d.ids[0], over, e.clientY) : null
    markInto(d.into)
    if (d.into) setDrop(null)
    else Object.assign(d, landing(e.clientX, e.clientY, d.ids))
    // Near the top or bottom of the screen, the page scrolls along.
    if (e.clientY < 70) window.scrollBy(0, -12)
    else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 12)
  }
  const gripUp = (e: PointerEvent) => {
    const d = dragging.current
    if (!d || e.pointerId !== d.pointer) return
    if (d.moved) {
      if (d.into) nestLine(d.ids[0], d.into)
      else moveBlocks(d.ids, d.before, d.zone)
      // The click that ends a drag doesn't open the menu as well.
      const swallow = (c: Event) => {
        c.stopPropagation()
        c.preventDefault()
      }
      window.addEventListener('click', swallow, { capture: true, once: true })
      window.setTimeout(() => window.removeEventListener('click', swallow, true), 300)
    }
    dragging.current = null
    markInto(null)
    putDown()
    setDrop(null)
    document.body.classList.remove('dragging')
  }

  /* ---------- column widths: drag the gap between two columns ---------- */

  const [cols, setCols] = useState<ColHandles | null>(null)
  const resizing = useRef<{ i: number; x: number; start: number[]; total: number; pointer: number } | null>(null)
  /** The handles for the row of columns `row` (side by side only: on phones they stack). */
  const measureCols = (row: HTMLElement | null) => {
    if (!row || !wrap.current || getComputedStyle(row).flexDirection !== 'row') return setCols((c) => (resizing.current ? c : null))
    const box = wrap.current.getBoundingClientRect()
    const r = row.getBoundingClientRect()
    const els = [...row.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.matches('.pd-col'))
    const rects = els.map((c) => c.getBoundingClientRect())
    // Wrapped onto two lines (three columns on a tablet): no widths to drag.
    if (rects.some((x) => Math.abs(x.top - rects[0].top) > 1)) return setCols((c) => (resizing.current ? c : null))
    const total = rects.reduce((a, x) => a + x.width, 0)
    const handles = rects.slice(0, -1).map((x, i) => ({ x: (x.right + rects[i + 1].left) / 2 - box.left, pct: Math.round((x.width / total) * 100) }))
    const group = row.dataset.group ?? ''
    setCols((c) => (c && c.group === group && c.top === r.top - box.top && c.height === r.height && c.handles.every((h, i) => Math.abs(h.x - (handles[i]?.x ?? -1)) < 0.5) && c.handles.length === handles.length ? c : { group, top: r.top - box.top, height: r.height, handles }))
  }
  /** Sets every column of the row `group` to these widths (null: even). */
  const setWidths = (group: string, widths: (number | null)[]) => {
    const editor = ed.current
    if (!editor) return
    const { state: st } = editor
    let at = -1
    st.doc.forEach((n, pos) => {
      if (n.type.name === 'columns' && n.attrs.group === group) at = pos
    })
    if (at < 0) return
    const row = st.doc.nodeAt(at)!
    const tr = st.tr
    let pos = at + 1
    row.forEach((col, _o, i) => {
      if (col.attrs.width !== widths[i]) tr.setNodeMarkup(pos, undefined, { ...col.attrs, width: widths[i] ?? null })
      pos += col.nodeSize
    })
    if (tr.docChanged) editor.view.dispatch(tr)
  }
  const rowEl = (group: string) => host.current?.querySelector<HTMLElement>(`.pd-cols[data-group="${CSS.escape(group)}"]`) ?? null
  const colShares = (group: string) => {
    const els = [...(rowEl(group)?.children ?? [])].filter((c): c is HTMLElement => c instanceof HTMLElement && c.matches('.pd-col'))
    const ws = els.map((c) => c.getBoundingClientRect().width)
    const total = ws.reduce((a, w) => a + w, 0) || 1
    return { shares: ws.map((w) => (w / total) * 100), total }
  }
  /** Column i and i+1 trade `by` percent of the row, neither going under MIN_COL_W. */
  const shift = (start: number[], i: number, by: number) => {
    const pair = start[i] + start[i + 1]
    const left = Math.min(pair - MIN_COL_W, Math.max(MIN_COL_W, start[i] + by))
    const next = start.map((w) => Math.round(w * 10) / 10)
    next[i] = Math.round(left * 10) / 10
    next[i + 1] = Math.round((pair - left) * 10) / 10
    return next
  }
  const resizeDown = (e: PointerEvent, i: number) => {
    if (!cols || e.button !== 0) return
    e.preventDefault()
    const { shares, total } = colShares(cols.group)
    resizing.current = { i, x: e.clientX, start: shares, total, pointer: e.pointerId }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    document.body.classList.add('resizing-cols')
  }
  const resizeMove = (e: PointerEvent) => {
    const r = resizing.current
    if (!r || e.pointerId !== r.pointer || !cols) return
    setWidths(cols.group, shift(r.start, r.i, ((e.clientX - r.x) / r.total) * 100))
    requestAnimationFrame(() => measureCols(rowEl(cols.group)))
  }
  const resizeUp = (e: PointerEvent) => {
    const r = resizing.current
    if (!r || e.pointerId !== r.pointer) return
    resizing.current = null
    document.body.classList.remove('resizing-cols')
  }
  const resizeKey = (e: KeyboardEvent, i: number) => {
    if (!cols) return
    const by = e.key === 'ArrowLeft' ? -5 : e.key === 'ArrowRight' ? 5 : 0
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setWidths(cols.group, cols.handles.map(() => null).concat(null))
    } else if (by) {
      e.preventDefault()
      setWidths(cols.group, shift(colShares(cols.group).shares, i, by))
    } else return
    requestAnimationFrame(() => measureCols(rowEl(cols.group)))
  }

  // Phones and tablets: hold a line (while you're not typing) to pick it up and drag it.
  const moveRef = useRef({ move: moveBlocks, nestOver, nestLine })
  moveRef.current = { move: moveBlocks, nestOver, nestLine }
  useEffect(() => {
    if (!host.current) return
    return holdDrag(host.current, (id, before) => moveRef.current.move([id], before), {
      into: (id, row, y) => (row.matches('.object.page') ? moveRef.current.nestOver(id, row, y) !== null : false),
      onInto: (id, into) => moveRef.current.nestLine(id, into),
    })
  }, [])

  /* ---------- several lines selected ---------- */

  const lines = state ? selectedLines(state) : []
  const many = !TOUCH && lines.length > 1 && focused
  const selIds = lines.map((f) => f.node.attrs.id as string)
  const copySelection = async (cut = false) => {
    const editor = ed.current
    if (!editor) return
    try {
      await navigator.clipboard.writeText(clipboardText(editor.state.selection.content()))
      if (!cut) toast('Copied.')
    } catch {
      if (!cut) return toast('Couldn’t copy here.')
    }
    if (cut) deleteLines(selIds, 'cut')
  }
  const typeSelected = (type: BlockType) => {
    const editor = ed.current
    if (!editor) return
    const tr = editor.state.tr
    for (const f of selectedLines(editor.state)) if (f.node.type.name === 'line') tr.setNodeMarkup(f.pos, undefined, { ...f.node.attrs, kind: type, ...(type !== 'todo' ? { checked: false } : {}) })
    editor.view.dispatch(tr)
  }

  /* ---------- words selected in one line: bold, italic, code, link ---------- */

  const editor = ed.current
  let bubble: Bubble | null = null
  if (!TOUCH && editor && state && focused && !selecting && !state.selection.empty && lines.length === 1 && lines[0].node.type.name === 'line' && !dragging.current) {
    const box = wrap.current?.getBoundingClientRect()
    try {
      const from = editor.view.coordsAtPos(state.selection.from)
      const to = editor.view.coordsAtPos(state.selection.to, -1)
      const top = Math.min(from.top, to.top) - (box?.top ?? 0)
      const bottom = Math.max(from.bottom, to.bottom) - (box?.top ?? 0)
      // Above the words (over the page's title if need be), or under them only when the
      // window has no room above, under the top bar.
      const bar = document.querySelector('.top-bar')?.getBoundingClientRect().bottom ?? 0
      const roomAbove = Math.min(from.top, to.top) - Math.max(0, bar) >= BUBBLE_H + 12
      const width = box?.width ?? 0
      const mid = (from.left + (to.top > from.top ? from.left : to.left)) / 2 - (box?.left ?? 0)
      bubble = {
        top: roomAbove ? top - BUBBLE_H - 8 : bottom + 8,
        left: width ? Math.min(Math.max(mid, BUBBLE_W / 2), Math.max(BUBBLE_W / 2, width - BUBBLE_W / 2)) : mid,
      }
    } catch {
      bubble = null
    }
  }
  const markOn = (name: string) => Boolean(editor?.isActive(name))
  const toggleMark = (name: 'bold' | 'italic' | 'highlight' | 'code') => editor?.chain().focus().toggleMark(name).run()

  /* ---------- the phone's keyboard bar ---------- */

  const activeId = here?.node.attrs.id as string | undefined
  const activeBlock = activeId ? docBlocks().find((x) => x.id === activeId) : undefined
  const keep = () => {
    const editor = ed.current
    const h = editor ? currentLine(editor.state) : null
    return h && editor ? { id: h.node.attrs.id as string, at: editor.state.selection.$from.pos - h.pos - 1 } : undefined
  }

  /* ---------- the page around the lines: empty page, outline, where you were ---------- */

  const nowBlocks = docBlocks()
  const blank = nowBlocks.length === 1 && nowBlocks[0].type === 'p' && !nowBlocks[0].text && !nowBlocks[0].group
  const outline = TOUCH || db.settings.outline === false ? [] : nowBlocks.filter((b) => /^h[1-3]$/.test(b.type) && plainText(b.text).trim()).map((b) => ({ id: b.id, level: Number(b.type[1]), text: plainText(b.text).trim() }))
  const outlineTop = outline.length ? Math.min(...outline.map((h) => h.level)) : 1

  return (
    <div
      class={`pd-editor${outline.length >= 3 ? ' with-outline' : ''}`}
      ref={wrap}
      onMouseMove={(e) => {
        if (TOUCH || dragging.current || menuOpen) return
        const t = e.target as Element
        if (!resizing.current && !t.closest('.pd-col-resize')) measureCols(t.closest<HTMLElement>('.pd-cols'))
        if (t.closest('.pd-gutter')) return
        const el = t.closest<HTMLElement>('[data-drag-id]')
        if (el && host.current?.contains(el)) hoverLine(el)
      }}
      onMouseLeave={() => {
        if (!menuOpen && !dragging.current) setHover(null)
        if (!resizing.current) setCols(null)
      }}
    >
      {many && (
        <div class="pd-sel-bar" role="toolbar" aria-label="Selected lines" onMouseDown={(e) => e.preventDefault()}>
          <span class="pd-sel-count">
            {lines.length} lines
          </span>
          <button type="button" title="Copy (⌘C)" onClick={() => copySelection()}>
            <Icon name="content_copy" size={17} />
            Copy
          </button>
          <button type="button" title="Cut (⌘X)" onClick={() => copySelection(true)}>
            <Icon name="content_cut" size={17} />
            Cut
          </button>
          <button type="button" title="Make them to-dos" onClick={() => typeSelected('todo')}>
            <Icon name="check_box" size={17} />
            To-dos
          </button>
          <button type="button" title="Make them one code block" onClick={() => turnAll(selIds, 'code')}>
            <Icon name="code_blocks" size={17} />
            Code
          </button>
          <button type="button" title="Indent (Tab)" aria-label="Indent" onClick={() => ed.current && indentLines(ed.current.state, 1, ed.current.view.dispatch)}>
            <Icon name="format_indent_increase" size={17} />
          </button>
          <button type="button" title="Outdent (⇧Tab)" aria-label="Outdent" onClick={() => ed.current && indentLines(ed.current.state, -1, ed.current.view.dispatch)}>
            <Icon name="format_indent_decrease" size={17} />
          </button>
          <button type="button" class="danger" title="Delete (⌫)" onClick={() => deleteLines(selIds)}>
            <Icon name="delete" size={17} />
            Delete
          </button>
          <button type="button" class="pd-sel-clear" aria-label="Clear the selection (Esc)" title="Done (Esc)" onClick={() => ed.current?.commands.setTextSelection(ed.current.state.selection.head)}>
            <Icon name="close" size={17} />
          </button>
        </div>
      )}

      <div ref={host} class="pd-editor-host" />

      {bubble && editor && (
        <div class="pd-format" role="toolbar" aria-label="Format" style={{ top: `${bubble.top}px`, left: `${bubble.left}px` }} onMouseDown={(e) => e.preventDefault()}>
          <button type="button" class={markOn('bold') ? 'on' : ''} aria-pressed={markOn('bold')} title="Bold (⌘B)" onClick={() => toggleMark('bold')}>
            <Icon name="format_bold" size={18} />
          </button>
          <button type="button" class={markOn('italic') ? 'on' : ''} aria-pressed={markOn('italic')} title="Italic (⌘I)" onClick={() => toggleMark('italic')}>
            <Icon name="format_italic" size={18} />
          </button>
          <button type="button" class={markOn('highlight') ? 'on' : ''} aria-pressed={markOn('highlight')} title="Highlight (⌘⇧H)" onClick={() => toggleMark('highlight')}>
            <Icon name="ink_highlighter" size={18} />
          </button>
          <button type="button" class={markOn('code') ? 'on' : ''} aria-pressed={markOn('code')} title="Code (⌘E)" onClick={() => toggleMark('code')}>
            <Icon name="code" size={18} />
          </button>
          <button type="button" class={markOn('link') ? 'on' : ''} aria-pressed={markOn('link')} title="Link (⌘K)" onClick={() => linkCtl.current?.edit() || askLink(editor)}>
            <Icon name="link" size={18} />
          </button>
        </div>
      )}

      {!TOUCH && cols && !dragging.current &&
        cols.handles.map((h, i) => (
          <div
            key={`${cols.group}-${i}`}
            class={`pd-col-resize${resizing.current?.i === i ? ' on' : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Column width: drag, or use the arrow keys; Enter evens the columns"
            aria-valuenow={h.pct}
            aria-valuemin={MIN_COL_W}
            aria-valuemax={100 - MIN_COL_W}
            tabIndex={0}
            title="Drag to resize · double-click to even out"
            style={{ left: `${h.x}px`, top: `${cols.top}px`, height: `${cols.height}px` }}
            onPointerDown={(e) => resizeDown(e, i)}
            onPointerMove={resizeMove}
            onPointerUp={resizeUp}
            onPointerCancel={resizeUp}
            onDblClick={() => {
              setWidths(cols.group, [null, null, null])
              requestAnimationFrame(() => measureCols(rowEl(cols.group)))
            }}
            onKeyDown={(e) => resizeKey(e, i)}
          >
            {resizing.current?.i === i && <span class="pd-col-pct">{h.pct}%</span>}
          </div>
        ))}

      {!TOUCH && hover && (
        <div class="pd-gutter" style={{ top: `${hover.top}px`, left: `${hover.left}px` }} onPointerDown={gripDown} onPointerMove={gripMove} onPointerUp={gripUp} onPointerCancel={gripUp}>
          <Menu label="Drag to move, or click for this line’s options (or right-click it)" icon="drag_indicator" class="pd-block-handle" align="left" onOpenChange={setMenuOpen} onKey={(e) => menuKey(e, hover.id)}>
            {(close) => lineMenu(hover.id, close)}
          </Menu>
        </div>
      )}
      {drop && <div class="pd-drop-line" style={{ top: `${drop.top}px`, left: `${drop.left}px`, width: `${drop.width}px` }} />}

      {slash && (
        <div class="menu-pop left pd-slash" role="listbox" aria-label="Turn this line into" style={{ top: `${slash.top}px`, left: `${Math.max(0, slash.left - 8)}px` }}>
          {choices.map((t, n) => (
            <button
              key={t}
              type="button"
              role="option"
              aria-selected={n === slashRef.current.index}
              class={`menu-item${n === slashRef.current.index ? ' on' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault()
                pickSlash(slash!.id, t)
              }}
            >
              <Icon name={CHOICE_LABELS[t].icon} size={18} />
              <span class="menu-label">{CHOICE_LABELS[t].label}</span>
              {CHOICE_LABELS[t].hint && <kbd class="menu-hint">{CHOICE_LABELS[t].hint}</kbd>}
            </button>
          ))}
          {!choices.length && <div class="menu-item" aria-disabled="true">No block by that name</div>}
        </div>
      )}

      {callout && (
        <CalloutPicker
          at={callout}
          block={docBlocks().find((x) => x.id === callout.id)}
          onClose={() => setCallout(null)}
          onPick={(change) =>
            edit((blocks) => {
              const b = blocks.find((x) => x.id === callout.id)
              if (!b) return
              if (change.emoji !== undefined) {
                if (change.emoji && change.emoji !== '💡') b.emoji = change.emoji
                else delete b.emoji
              }
              if (change.tone !== undefined) {
                if (change.tone && change.tone !== 'accent') b.tone = change.tone
                else delete b.tone
              }
            })
          }
        />
      )}

      {editor && wrap.current && !dragging.current && <LinkPop editor={editor} wrap={wrap.current} preview={previewOf} control={linkCtl} touch={TOUCH} />}

      {linkOffer && (
        <div class="menu-pop left pd-link-offer" role="menu" aria-label="Pasted link" style={{ top: `${linkOffer.top}px`, left: `${Math.max(0, linkOffer.left - 8)}px` }} onMouseDown={(e) => e.preventDefault()}>
          <button
            type="button"
            role="menuitem"
            class="menu-item"
            onClick={() => {
              const { id, url } = linkOffer
              setLinkOffer(null)
              edit((blocks) => {
                const i = blocks.findIndex((x) => x.id === id)
                if (i < 0) return
                const { indent: _i, checked: _c, taskId: _t, ...place } = blocks[i]
                blocks.splice(i, 1, { ...place, type: 'bookmark', text: url }, beside(blocks[i], { id: newId(), type: 'p', text: '' }))
              })
            }}
          >
            <Icon name="bookmark" size={18} />
            <span class="menu-label">Show as card</span>
          </button>
          <button type="button" role="menuitem" class="menu-item" onClick={() => setLinkOffer(null)}>
            <Icon name="link" size={18} />
            <span class="menu-label">Keep as link</span>
          </button>
        </div>
      )}

      {blank && (
        <div class="pd-start">
          <p class="pd-start-words">Start writing, or pick a template</p>
          <div class="pd-start-list">
            {PAGE_TEMPLATES.map((t) => (
              <button
                key={t.id}
                type="button"
                class="pd-start-item"
                onClick={() => {
                  const lines = templateBlocks(t)
                  edit((blocks) => blocks.splice(0, blocks.length, ...lines))
                  const first = lines.find((b) => !isObject(b.type) && b.type !== 'divider')
                  if (first && ed.current) {
                    caretIn(ed.current.view, first.id, 'end')
                    ed.current.view.focus()
                  }
                }}
              >
                <Icon name={t.icon} size={18} />
                {t.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {outline.length >= 3 && (
        <nav class="pd-outline" aria-label="On this page">
          <div class="pd-outline-inner">
            {outline.map((h) => (
              <button
                key={h.id}
                type="button"
                class={`pd-outline-item l${h.level - outlineTop}${h.id === activeHead ? ' on' : ''}`}
                aria-current={h.id === activeHead ? 'location' : undefined}
                onClick={() => {
                  const target = host.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(h.id)}"]`)
                  target?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                }}
              >
                {h.text}
              </button>
            ))}
          </div>
        </nav>
      )}

      <button
        type="button"
        class="pd-editor-tail"
        aria-label="New line"
        onClick={() => {
          const blocks = docBlocks()
          const last = blocks[blocks.length - 1]
          if (last && last.type === 'p' && !last.text && !last.group) {
            ed.current && caretIn(ed.current.view, last.id, 0)
            ed.current?.view.focus()
            return
          }
          const block: Block = { id: newId(), type: 'p', text: '' }
          edit((b) => b.push(block), { id: block.id, at: 0 })
        }}
      />

      {TOUCH && focused && activeBlock && (
        <KeyboardBar
          block={activeBlock}
          first={docBlocks()[0]?.id === activeBlock.id}
          last={docBlocks()[docBlocks().length - 1]?.id === activeBlock.id}
          canUndo={Boolean(ed.current?.can().undo())}
          onUndo={() => ed.current?.commands.undo()}
          onLink={ed.current && (!ed.current.state.selection.empty || ed.current.isActive('link')) ? () => void linkCtl.current?.edit() : null}
          onIndent={(by) => ed.current && indentLines(ed.current.state, by, ed.current.view.dispatch)}
          onTodo={() => {
            const editor = ed.current
            const h = editor ? currentLine(editor.state) : null
            if (!editor || !h) return
            editor.view.dispatch(editor.state.tr.setNodeMarkup(h.pos, undefined, { ...h.node.attrs, kind: h.node.attrs.kind === 'todo' ? 'p' : 'todo', checked: false }))
          }}
          onMove={(by) => {
            const at = keep()
            step(activeBlock.id, by)
            if (at && ed.current) caretIn(ed.current.view, at.id, at.at)
          }}
          onDone={() => ed.current?.commands.blur()}
          menu={(close) => lineMenu(activeBlock.id, close)}
        />
      )}
    </div>
  )
}

/** Links the selected words (or takes the link off them). */
export function askLink(editor: TipTap) {
  if (editor.isActive('link')) return editor.chain().focus().extendMarkRange('link').unsetMark('link').run()
  if (editor.state.selection.empty) return
  const raw = window.prompt('Link to (a web address)')
  if (!raw) return editor.commands.focus()
  const href = safeHref(raw)
  if (!href) return editor.commands.focus()
  editor.chain().focus().setMark('link', { href }).run()
}

/** A caret near a position (inside the nearest line). */
function TextSelectionNear(tr: Transaction, pos: number) {
  return Selection.near(tr.doc.resolve(Math.max(0, Math.min(pos, tr.doc.content.size))))
}
