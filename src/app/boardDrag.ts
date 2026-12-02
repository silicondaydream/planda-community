/**
 * Dragging cards on a Planda board (a project shown as a kanban), by mouse, pen or
 * finger, with one code path (Pointer Events). Built to feel solid with a long roadmap:
 *
 *  - Pick a card up anywhere on it, not only by a handle. Mouse: once it has moved a
 *    few pixels. Touch: press and hold (a little buzz where phones allow); moving before
 *    then is an ordinary scroll or swipe between columns, never blocked. The ⋮⋮ grip
 *    picks up at once, on touch too.
 *  - While it's held, a gap opens where it will land and the other cards slide aside to
 *    make room (FLIP). The board scrolls sideways near its edges, the page up and down.
 *  - Dropped, the card glides from where you let go into its place; the page is saved
 *    once (`onDrop`), and everything that moved animates to where it ends up.
 *  - The tap that ends a drag never opens the card. Escape puts it back.
 *
 * Cards carry `data-drag-id`; each column's list of them carries `data-drop-section`.
 * The placeholder is removed before `onDrop`, so the DOM is Preact's again when it draws.
 */

import { atLeast } from '../data/breakpoints'

const HOLD_MS = 280
const SLOP_TOUCH = 8
const SLOP_MOUSE = 4
const EDGE = 64

export interface BoardDrop {
  section: string
  before: string | null
}

interface Pending {
  card: HTMLElement
  pointerId: number
  type: string
  x0: number
  y0: number
  timer: number
  /** From the grip: no hold needed. */
  grip: boolean
}

interface Active {
  card: HTMLElement
  id: string
  pointerId: number
  ghost: HTMLElement
  gap: HTMLElement
  dx: number
  dy: number
  x: number
  y: number
  left: number
  top: number
  list: HTMLElement | null
  before: HTMLElement | null
  frame: number
}

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Where each card is now, to animate from after the DOM changes. */
export function positions(root: HTMLElement): Map<string, DOMRect> {
  const out = new Map<string, DOMRect>()
  for (const el of root.querySelectorAll<HTMLElement>('[data-drag-id]')) out.set(el.dataset.dragId!, el.getBoundingClientRect())
  return out
}

/** Cards slide from where they were (`from`) to where they are now. */
export function play(root: HTMLElement, from: Map<string, DOMRect>, ms = 220) {
  if (reduced() || !from.size) return
  for (const el of root.querySelectorAll<HTMLElement>('[data-drag-id]')) {
    const was = from.get(el.dataset.dragId!)
    if (!was) continue
    const now = el.getBoundingClientRect()
    const dx = was.left - now.left
    const dy = was.top - now.top
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: ms, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }
}

export function enableBoardDrag(board: HTMLElement, { onDrop }: { onDrop: (id: string, at: BoardDrop, from: Map<string, DOMRect>) => void }) {
  let pending: Pending | null = null
  let active: Active | null = null
  let swallowClick = false

  const clearPending = () => {
    if (pending) clearTimeout(pending.timer)
    pending?.card.classList.remove('pressing')
    pending = null
  }

  /** The visible band: under the sticky top bar, above the phone's tab bar (and keyboard). */
  const band = () => {
    const vv = window.visualViewport
    const bar = document.querySelector<HTMLElement>('.top-bar')
    const tab = document.querySelector<HTMLElement>('.tabbar')
    const shown = (el: HTMLElement | null) => el && el.offsetParent !== null && getComputedStyle(el).display !== 'none'
    const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight
    return { top: shown(bar) ? bar!.getBoundingClientRect().bottom : 0, bottom: shown(tab) ? Math.min(bottom, tab!.getBoundingClientRect().top) : bottom }
  }

  const begin = (p: Pending, x: number, y: number) => {
    const card = p.card
    const r = card.getBoundingClientRect()
    const ghost = card.cloneNode(true) as HTMLElement
    ghost.classList.remove('pressing')
    ghost.classList.add('pd-kghost')
    ghost.removeAttribute('data-drag-id')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;margin:0;pointer-events:none;z-index:300`
    document.body.append(ghost)
    const gap = document.createElement('li')
    gap.className = 'pd-kgap'
    gap.setAttribute('aria-hidden', 'true')
    gap.style.height = `${r.height}px`
    // The gap stands where the card was; the card itself steps out of the flow.
    card.before(gap)
    card.classList.remove('pressing')
    card.classList.add('drag-source')
    document.body.classList.add('dragging')
    if (p.type !== 'mouse') navigator.vibrate?.(10)
    active = { card, id: card.dataset.dragId!, pointerId: p.pointerId, ghost, gap, dx: p.x0 - r.left, dy: p.y0 - r.top, x, y, left: r.left, top: r.top, list: card.parentElement, before: card.nextElementSibling as HTMLElement | null, frame: 0 }
    pending = null
    try {
      board.setPointerCapture(p.pointerId)
    } catch {
      // A pointer that's already gone: the drag ends on its own.
    }
    active.frame = requestAnimationFrame(tick)
  }

  /** The column under the pointer, and the card it goes before there. */
  const target = (a: Active) => {
    const { top, bottom } = band()
    const y = Math.min(Math.max(a.y, top + 4), bottom - 4)
    const el = document.elementFromPoint(a.x, y) as HTMLElement | null
    // Over a column, or above or below one (columns are as tall as their cards): the one
    // whose strip the pointer is in.
    const col =
      el?.closest<HTMLElement>('.pd-board-col') ??
      [...board.querySelectorAll<HTMLElement>('.pd-board-col')].find((c) => {
        const r = c.getBoundingClientRect()
        return a.x >= r.left && a.x <= r.right
      })
    const list = col?.querySelector<HTMLElement>('[data-drop-section]') ?? null
    if (!list || !board.contains(list)) return null
    const cards = [...list.querySelectorAll<HTMLElement>(':scope > [data-drag-id]')].filter((c) => c !== a.card)
    const before = cards.find((c) => {
      const r = c.getBoundingClientRect()
      return y < r.top + r.height / 2
    })
    return { list, before: before ?? null }
  }

  /** Moves the gap, the cards around it sliding to make room. */
  const place = (a: Active) => {
    const t = target(a)
    if (!t || (t.list === a.list && t.before === a.before)) return
    const lists = new Set([a.list, t.list].filter(Boolean) as HTMLElement[])
    const from = new Map<string, DOMRect>()
    for (const l of lists) for (const [k, v] of positions(l)) from.set(k, v)
    if (t.before) t.before.before(a.gap)
    else {
      const empty = t.list.querySelector(':scope > .pd-board-empty')
      if (empty) empty.before(a.gap)
      else t.list.append(a.gap)
    }
    a.list = t.list
    a.before = t.before
    for (const l of lists) play(l, from, 160)
    t.list.closest('.pd-board-col')?.classList.add('drop-over')
    for (const c of board.querySelectorAll('.pd-board-col.drop-over')) if (c !== t.list.closest('.pd-board-col')) c.classList.remove('drop-over')
  }

  const tick = () => {
    const a = active
    if (!a) return
    a.ghost.style.transform = `translate3d(${a.x - a.dx - a.left}px, ${a.y - a.dy - a.top}px, 0) rotate(1.5deg) scale(1.02)`
    // Near an edge: the board scrolls sideways, the page up and down, faster the closer.
    const box = board.getBoundingClientRect()
    const { top, bottom } = band()
    const edge = atLeast('md') ? EDGE : 40
    let dx = 0
    if (board.scrollWidth > board.clientWidth) {
      if (a.x < box.left + edge) dx = -Math.ceil((box.left + edge - a.x) / 4)
      else if (a.x > box.right - edge) dx = Math.ceil((a.x - box.right + edge) / 4)
    }
    let dy = 0
    if (a.y < top + EDGE) dy = -Math.ceil((top + EDGE - a.y) / 5)
    else if (a.y > bottom - EDGE) dy = Math.ceil((a.y - bottom + EDGE) / 5)
    if (dx) board.scrollLeft += Math.max(-24, Math.min(24, dx))
    if (dy) window.scrollBy(0, Math.max(-24, Math.min(24, dy)))
    place(a)
    a.frame = requestAnimationFrame(tick)
  }

  const finish = (drop: boolean) => {
    const a = active
    clearPending()
    if (!a) return
    active = null
    cancelAnimationFrame(a.frame)
    try {
      board.releasePointerCapture(a.pointerId)
    } catch {
      // Already released.
    }
    for (const c of board.querySelectorAll('.pd-board-col.drop-over')) c.classList.remove('drop-over')
    document.body.classList.remove('dragging')
    swallowClick = true
    window.setTimeout(() => (swallowClick = false), 350)
    const section = a.list?.dataset.dropSection
    const before = a.before?.dataset.dragId ?? null
    // Where things are now, with the gap standing in for the card: the card glides from
    // the ghost into its place once the page is drawn again.
    const from = positions(board)
    from.set(a.id, a.ghost.getBoundingClientRect())
    a.ghost.remove()
    a.gap.remove()
    a.card.classList.remove('drag-source')
    const stayed = a.list === a.card.parentElement && (a.before === a.card.nextElementSibling || (a.before === null && !a.card.nextElementSibling?.matches('[data-drag-id]')))
    if (drop && section !== undefined && !stayed) onDrop(a.id, { section, before }, from)
    else play(board, from)
  }

  const onDown = (e: PointerEvent) => {
    // A new press: only the click that ended a drag is swallowed, never the next one.
    swallowClick = false
    if (active || (e.pointerType === 'mouse' && e.button !== 0)) return
    const el = e.target as HTMLElement
    const card = el.closest<HTMLElement>('[data-drag-id]')
    if (!card || !board.contains(card)) return
    const grip = Boolean(el.closest('[data-grip]'))
    // The card's controls stay controls (its words are a button too, but pick it up from there).
    if (!grip && el.closest('input, textarea, select, a, [role="checkbox"], .menu, .menu-btn, .pd-kcard-task, .pd-kcard-chip')) return
    if (card.querySelector('textarea')) return
    clearPending()
    const p: Pending = { card, pointerId: e.pointerId, type: e.pointerType, x0: e.clientX, y0: e.clientY, timer: 0, grip }
    pending = p
    if (grip) {
      e.preventDefault()
      begin(p, e.clientX, e.clientY)
      return
    }
    if (e.pointerType !== 'mouse') {
      card.classList.add('pressing')
      p.timer = window.setTimeout(() => pending === p && begin(p, p.x0, p.y0), HOLD_MS)
    }
  }

  const onMove = (e: PointerEvent) => {
    const a = active
    if (a && e.pointerId === a.pointerId) {
      e.preventDefault()
      a.x = e.clientX
      a.y = e.clientY
      return
    }
    const p = pending
    if (!p || e.pointerId !== p.pointerId) return
    const dist = Math.hypot(e.clientX - p.x0, e.clientY - p.y0)
    if (p.type === 'mouse') {
      if (dist > SLOP_MOUSE) begin(p, e.clientX, e.clientY)
    } else if (dist > SLOP_TOUCH) clearPending()
  }

  const onUp = (e: PointerEvent) => {
    if (active && e.pointerId === active.pointerId) finish(true)
    else if (pending && e.pointerId === pending.pointerId) clearPending()
  }
  const onCancel = (e: PointerEvent) => {
    if (active && e.pointerId === active.pointerId) finish(false)
    else if (pending && e.pointerId === pending.pointerId) clearPending()
  }
  // Once a card is lifted the page mustn't scroll under the finger, and a long press
  // mustn't select words or open the phone's menu.
  const onTouchMove = (e: TouchEvent) => active && e.cancelable && e.preventDefault()
  const quiet = (e: Event) => (pending || active) && e.preventDefault()
  const onClick = (e: MouseEvent) => {
    if (!swallowClick) return
    swallowClick = false
    e.stopPropagation()
    e.preventDefault()
  }
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && active && finish(false)

  board.addEventListener('pointerdown', onDown)
  window.addEventListener('pointermove', onMove, { passive: false })
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  document.addEventListener('touchmove', onTouchMove, { passive: false })
  board.addEventListener('contextmenu', quiet)
  board.addEventListener('selectstart', quiet)
  board.addEventListener('click', onClick, true)
  window.addEventListener('keydown', onKey)
  return () => {
    finish(false)
    board.removeEventListener('pointerdown', onDown)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    document.removeEventListener('touchmove', onTouchMove)
    board.removeEventListener('contextmenu', quiet)
    board.removeEventListener('selectstart', quiet)
    board.removeEventListener('click', onClick, true)
    window.removeEventListener('keydown', onKey)
  }
}
