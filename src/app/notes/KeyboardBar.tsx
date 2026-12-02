import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../../shared/ui'
import type { Block } from '../model'

/**
 * Phones have no Tab key: a slim bar on top of the keyboard while you type, to undo,
 * indent and outdent (for nested to-dos), make a line a to-do and back, move it up or
 * down, open its menu, and put the keyboard away. Its buttons never take the focus, so
 * the keyboard stays up.
 *
 * It's placed from the visual viewport (what's left above the keyboard) every frame,
 * not with `bottom: 0`, which iOS measures against the whole page, keyboard and all.
 */
export function KeyboardBar({
  block,
  first,
  last,
  canUndo,
  onUndo,
  onIndent,
  onTodo,
  onMove,
  onDone,
  onLink,
  menu,
}: {
  block: Block
  first: boolean
  last: boolean
  canUndo: boolean
  onUndo: () => void
  onIndent: (by: -1 | 1) => void
  onTodo: () => void
  onMove: (by: -1 | 1) => void
  onDone: () => void
  /** Link the selected words, or edit the link the caret is in (LinkPop); null when there's neither. */
  onLink: (() => void) | null
  /** The line's menu, opened upward from the bar. */
  menu: (close: () => void) => ComponentChildren
}) {
  const bar = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [room, setRoom] = useState(300)

  useLayoutEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    let frame = 0
    let shown = 0
    let held = 0
    let roomNow = 0
    const place = () => {
      const el = bar.current
      if (el) {
        let bottom = vv.offsetTop + vv.height
        // Moving to the next line, iOS can say the keyboard's gone for a frame or two:
        // while you're still typing, hold the bar where it was for a moment.
        const typing = Boolean(document.activeElement?.closest('.ProseMirror'))
        if (typing && shown && bottom - shown > 120 && held < 20) {
          bottom = shown
          held++
        } else {
          shown = bottom
          held = 0
        }
        el.style.transform = `translate3d(${vv.offsetLeft}px, ${bottom - el.offsetHeight}px, 0)`
        el.style.width = `${vv.width}px`
        const nextRoom = Math.max(160, Math.round(vv.height - el.offsetHeight - 16))
        if (Math.abs(nextRoom - roomNow) > 8) setRoom((roomNow = nextRoom))
      }
      frame = requestAnimationFrame(place)
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [])

  const keep = (fn: () => void) => ({
    onPointerDown: (e: PointerEvent) => e.preventDefault(),
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
    onClick: fn,
  })
  const indent = block.indent ?? 0
  return (
    <div class="pd-kbd-bar" ref={bar} role="toolbar" aria-label="Line tools">
      {open && (
        <div class="menu-pop pd-kbd-menu" role="menu" style={{ maxHeight: `${room}px` }} onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => e.preventDefault()}>
          {menu(() => setOpen(false))}
        </div>
      )}
      <button type="button" aria-label="Undo" disabled={!canUndo} {...keep(onUndo)}>
        <Icon name="undo" size={20} />
      </button>
      <button type="button" aria-label="Outdent" disabled={!indent} {...keep(() => onIndent(-1))}>
        <Icon name="format_indent_decrease" size={20} />
      </button>
      <button type="button" aria-label="Indent" disabled={indent >= 4} {...keep(() => onIndent(1))}>
        <Icon name="format_indent_increase" size={20} />
      </button>
      <button type="button" aria-label={block.type === 'todo' ? 'Make it a plain line' : 'Make it a to-do'} class={block.type === 'todo' ? 'on' : ''} {...keep(onTodo)}>
        <Icon name="check_box" size={20} />
      </button>
      <button type="button" aria-label="Link" disabled={!onLink} {...keep(() => onLink?.())}>
        <Icon name="link" size={20} />
      </button>
      <button type="button" aria-label="Move up" disabled={first} {...keep(() => onMove(-1))}>
        <Icon name="arrow_upward" size={20} />
      </button>
      <button type="button" aria-label="Move down" disabled={last} {...keep(() => onMove(1))}>
        <Icon name="arrow_downward" size={20} />
      </button>
      <button type="button" aria-label="More for this line" aria-expanded={open} class={open ? 'on' : ''} {...keep(() => setOpen(!open))}>
        <Icon name="more_horiz" size={20} />
      </button>
      <button type="button" class="pd-kbd-done" aria-label="Hide the keyboard" {...keep(onDone)}>
        <Icon name="keyboard_hide" size={22} />
      </button>
    </div>
  )
}
