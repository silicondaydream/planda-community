import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from './ui'

/**
 * A small popover menu under a button; closes on a tap outside, Escape, or a choice.
 * `face` replaces the button's icon (a label, a chip). `align` picks which edge it
 * hangs from.
 */
export function Menu({
  label,
  icon = 'more_horiz',
  face,
  class: cls = '',
  align = 'right',
  onOpenChange,
  onKey,
  children,
}: {
  label: string
  icon?: string
  face?: ComponentChildren
  class?: string
  align?: 'left' | 'right'
  /** Told when it opens and closes. */
  onOpenChange?: (open: boolean) => void
  /** A key pressed while it's open: true when it was handled (the menu then closes). */
  onKey?: (e: KeyboardEvent) => boolean
  children: (close: () => void) => ComponentChildren
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => onOpenChange?.(open), [open])
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && onKey?.(e)) {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        return
      }
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key, true)
    }
  }, [open])
  return (
    <div class="menu" ref={ref}>
      <button type="button" class={`menu-btn ${cls}`} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {face ?? <Icon name={icon} size={20} />}
      </button>
      {open && (
        <div class={`menu-pop ${align}`} role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

export function MenuItem({ icon, label, hint, onClick, danger, on, disabled }: { icon?: string; label: string; hint?: string; onClick: () => void; danger?: boolean; on?: boolean; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" class={`menu-item${danger ? ' danger' : ''}${on ? ' on' : ''}`} disabled={disabled} onClick={onClick}>
      {/* An icon's name, or an emoji (a Planda project's own) as it is. */}
      {icon ? /^[a-z0-9_]+$/.test(icon) ? <Icon name={icon} size={18} /> : <span class="menu-emoji" aria-hidden="true">{icon}</span> : <span class="menu-noicon" />}
      <span class="menu-label">{label}</span>
      {hint && <kbd class="menu-hint">{hint}</kbd>}
      {on && <Icon name="check" size={16} class="menu-check" />}
    </button>
  )
}

export const MenuSep = () => <hr class="menu-sep" />
