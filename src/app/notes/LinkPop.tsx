import { getMarkRange, type Editor as TipTap } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../../shared/ui'
import { safeHref } from './inline'
import type { LinkCard } from './schema'

/**
 * A link on a page, up close: hover one (desktop), or put the caret in it, and a small
 * card shows where it goes (its preview, from worker/preview.ts) with Open, Copy, Edit
 * and Remove. Edit (and ⌘K, and the format bar's link button) opens a little form for
 * the words and the address, used for new links too. Words are changed in the editor,
 * so ⌘Z undoes them like typing.
 */

export interface LinkRange {
  from: number
  to: number
  href: string
  text: string
}

/** The link around a position in the page, if there is one. */
export function linkAt(view: EditorView, pos: number, inside = false): LinkRange | null {
  const type = view.state.schema.marks.link
  if (!type) return null
  const $pos = view.state.doc.resolve(Math.max(0, Math.min(pos, view.state.doc.content.size)))
  // At the very end of a link the mark is on the character before.
  // `inside`: only within its words (a caret just after a link, typing on, isn't in it).
  const near = $pos.marks().find((m) => m.type === type) ?? (inside ? undefined : ($pos.nodeBefore?.marks.find((m) => m.type === type) ?? $pos.nodeAfter?.marks.find((m) => m.type === type)))
  if (!near) return null
  const range = getMarkRange($pos, type, near.attrs) ?? ($pos.pos > 0 ? getMarkRange(view.state.doc.resolve($pos.pos - 1), type, near.attrs) : undefined)
  if (!range) return null
  return { from: range.from, to: range.to, href: String(near.attrs.href ?? ''), text: view.state.doc.textBetween(range.from, range.to) }
}

/** The words from..to become `text`, linked to `href` (null: no link), keeping their other marks. */
export function writeLink(view: EditorView, from: number, to: number, text: string, href: string | null) {
  const { state } = view
  const type = state.schema.marks.link
  const words = text || (href ?? '')
  if (!words) return
  const others = state.doc.resolve(from + (to > from ? 1 : 0)).marks().filter((m) => m.type !== type)
  const marks = href ? [...others, type.create({ href })] : others
  const tr = state.tr.replaceWith(from, to, state.schema.text(words, marks))
  tr.removeStoredMark(type)
  view.dispatch(tr.scrollIntoView())
}

type Pop =
  | { mode: 'card'; link: LinkRange; top: number; left: number; by: 'hover' | 'caret' }
  | { mode: 'form'; link: LinkRange | null; from: number; to: number; text: string; href: string; top: number; left: number }

export interface LinkControl {
  /** ⌘K / the link button: edit the link here, or link the selected words. */
  edit: () => boolean
}

const HOVER_IN = 350
const HOVER_OUT = 250

export function LinkPop({ editor, wrap, preview, control, touch }: { editor: TipTap; wrap: HTMLElement; preview: (url: string) => Promise<LinkCard | null>; control: { current: LinkControl | null }; touch: boolean }) {
  const [pop, setPop] = useState<Pop | null>(null)
  const [card, setCard] = useState<LinkCard | null>(null)
  const [copied, setCopied] = useState(false)
  const box = useRef<HTMLElement>(null)
  const timer = useRef(0)
  // The caret's link you dismissed (Esc): not shown again until the caret leaves it.
  const dismissed = useRef<number | null>(null)
  const popRef = useRef(pop)
  popRef.current = pop

  const where = (from: number, to: number) => {
    const r = wrap.getBoundingClientRect()
    const a = editor.view.coordsAtPos(from)
    const b = editor.view.coordsAtPos(to, -1)
    return { top: Math.max(a.bottom, b.bottom) - r.top + 6, left: Math.max(0, Math.min(a.left - r.left, r.width - 300)) }
  }

  const openForm = (link: LinkRange | null, from: number, to: number) => {
    const text = link ? link.text : editor.state.doc.textBetween(from, to)
    setPop({ mode: 'form', link, from, to, text, href: link?.href ?? '', ...where(from, to) })
  }

  control.current = {
    edit: () => {
      const { from, to, empty } = editor.state.selection
      const link = linkAt(editor.view, from)
      if (link) return openForm(link, link.from, link.to), true
      if (empty) return false
      // Words across lines can't be one link.
      if (editor.state.doc.resolve(from).parent !== editor.state.doc.resolve(to).parent) return false
      openForm(null, from, to)
      return true
    },
  }

  // Hovering a link (desktop): its card, after a moment; it stays while you're on either.
  useEffect(() => {
    if (touch) return
    const dom = editor.view.dom as HTMLElement
    const over = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a.pd-link') as HTMLAnchorElement | null
      if (!a || popRef.current?.mode === 'form') return
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        let pos: number
        try {
          pos = editor.view.posAtDOM(a, 0)
        } catch {
          return
        }
        const link = linkAt(editor.view, pos + 1)
        if (link) setPop({ mode: 'card', link, by: 'hover', ...where(link.from, link.to) })
      }, popRef.current?.mode === 'card' ? 0 : HOVER_IN)
    }
    const out = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a.pd-link')
      if (!a) return
      window.clearTimeout(timer.current)
      if (popRef.current?.mode === 'card' && popRef.current.by === 'hover') timer.current = window.setTimeout(() => setPop((p) => (p?.mode === 'card' && p.by === 'hover' ? null : p)), HOVER_OUT)
    }
    dom.addEventListener('mouseover', over)
    dom.addEventListener('mouseout', out)
    return () => {
      dom.removeEventListener('mouseover', over)
      dom.removeEventListener('mouseout', out)
      window.clearTimeout(timer.current)
    }
  }, [editor])

  // The caret in a link (a click, or the arrow keys): its card, until the caret leaves.
  const sel = editor.state.selection
  const caretLink = editor.isFocused && sel.empty ? linkAt(editor.view, sel.from, true) : null
  useEffect(() => {
    if (pop?.mode === 'form') return
    if (!caretLink) {
      dismissed.current = null
      if (pop?.mode === 'card' && pop.by === 'caret') setPop(null)
      return
    }
    if (dismissed.current === caretLink.from) return
    if (pop?.mode === 'card' && pop.link.from === caretLink.from && pop.link.href === caretLink.href) return
    try {
      setPop({ mode: 'card', link: caretLink, by: 'caret', ...where(caretLink.from, caretLink.to) })
    } catch {
      // The view is between states: next time.
    }
  }, [caretLink?.from, caretLink?.to, caretLink?.href])

  // The card's preview: the page's title and site.
  const href = pop?.mode === 'card' ? pop.link.href : null
  useEffect(() => {
    setCard(null)
    setCopied(false)
    if (!href || !/^https?:/i.test(href)) return
    let live = true
    preview(href).then((c) => live && setCard(c), () => undefined)
    return () => {
      live = false
    }
  }, [href])

  // Esc closes it; a click elsewhere closes the form.
  useEffect(() => {
    if (!pop) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      close(true)
    }
    const down = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return
      if (popRef.current?.mode === 'form') close(false)
    }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', down, true)
    return () => {
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', down, true)
    }
  }, [pop?.mode])

  function close(refocus: boolean) {
    const p = popRef.current
    if (p?.mode === 'card' && p.by === 'caret') dismissed.current = p.link.from
    setPop(null)
    if (refocus) editor.view.focus()
  }

  if (!pop) return null

  if (pop.mode === 'form') {
    const ok = safeHref(pop.href)
    const save = (e: Event) => {
      e.preventDefault()
      if (!ok) return
      writeLink(editor.view, pop.from, pop.to, pop.text.replace(/\s*\n\s*/g, ' '), ok)
      setPop(null)
      editor.view.focus()
    }
    return (
      <form ref={box as { current: HTMLFormElement | null }} class="pd-link-pop form" style={{ top: `${pop.top}px`, left: `${pop.left}px` }} onSubmit={save} aria-label={pop.link ? 'Edit link' : 'Add a link'}>
        <label class="pd-link-field">
          <span>Text</span>
          <input name="text" value={pop.text} autoComplete="off" autoFocus={!pop.text} onInput={(e) => {
              const text = e.currentTarget.value
              setPop((p) => (p?.mode === 'form' ? { ...p, text } : p))
            }} />
        </label>
        <label class="pd-link-field">
          <span>Link</span>
          <input name="href" value={pop.href} autoFocus={!!pop.text} placeholder="https://…" autoComplete="off" inputMode="url" onInput={(e) => {
              const href = e.currentTarget.value
              setPop((p) => (p?.mode === 'form' ? { ...p, href } : p))
            }} />
        </label>
        {pop.href.trim() && !ok && <p class="pd-link-bad">That isn’t a web or email address.</p>}
        <div class="pd-link-actions">
          {pop.link && (
            <button type="button" class="ui-btn ghost sm" onClick={() => (writeLink(editor.view, pop.from, pop.to, pop.text || pop.link!.text, null), setPop(null), editor.view.focus())}>
              Remove link
            </button>
          )}
          <span class="pd-link-gap" />
          <button type="button" class="ui-btn ghost sm" onClick={() => close(true)}>
            Cancel
          </button>
          <button type="submit" class="ui-btn primary sm" disabled={!ok}>
            Save
          </button>
        </div>
      </form>
    )
  }

  const { link } = pop
  const safe = safeHref(link.href)
  const shown = link.href.replace(/^mailto:/i, '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')
  return (
    <div
      ref={box as { current: HTMLDivElement | null }}
      class="pd-link-pop"
      role="dialog"
      aria-label="Link"
      style={{ top: `${pop.top}px`, left: `${pop.left}px` }}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => window.clearTimeout(timer.current)}
      onMouseLeave={() => {
        if (pop.by === 'hover') timer.current = window.setTimeout(() => setPop((p) => (p?.mode === 'card' && p.by === 'hover' ? null : p)), HOVER_OUT)
      }}
    >
      <div class="pd-link-head">
        {card?.image ? <img class="pd-link-thumb" src={card.image} alt="" loading="lazy" referrerpolicy="no-referrer" /> : <Icon name={link.href.startsWith('mailto:') ? 'mail' : 'public'} size={18} class="faint" />}
        <span class="pd-link-words">
          {card?.title && <strong class="ellipsis">{card.title}</strong>}
          <span class="pd-link-url ellipsis" title={link.href}>
            {card?.site && card.site !== shown ? `${card.site} · ` : ''}
            {shown}
          </span>
        </span>
      </div>
      <div class="pd-link-actions">
        {safe && (
          <a class="ui-btn ghost sm" href={safe} target="_blank" rel="noopener noreferrer nofollow" onClick={() => setPop(null)}>
            <Icon name="open_in_new" size={16} /> Open
          </a>
        )}
        <button
          type="button"
          class="ui-btn ghost sm"
          onClick={() => {
            navigator.clipboard?.writeText(link.href).then(() => setCopied(true), () => undefined)
          }}
        >
          <Icon name={copied ? 'check' : 'content_copy'} size={16} /> {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" class="ui-btn ghost sm" onClick={() => openForm(link, link.from, link.to)}>
          <Icon name="edit" size={16} /> Edit
        </button>
        <button type="button" class="ui-btn ghost sm" onClick={() => (writeLink(editor.view, link.from, link.to, link.text, null), setPop(null))}>
          <Icon name="link_off" size={16} /> Remove
        </button>
      </div>
    </div>
  )
}
