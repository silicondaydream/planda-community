import { useEffect, useRef } from 'preact/hooks'
import { CALLOUT_TONES, type Block, type CalloutTone } from '../model'

/** Callout icons to pick from (any emoji can be typed at the start of one too). */
const CALLOUT_EMOJI = ['💡', '📌', '⚠️', '❗', '✅', '❌', 'ℹ️', '❓', '🔥', '🚧', '🎯', '⭐', '📝', '🗓️', '🚀', '🐼']
const TONE_LABELS: Record<CalloutTone, string> = { accent: 'Planda', gray: 'Gray', blue: 'Blue', green: 'Green', yellow: 'Yellow', orange: 'Orange', red: 'Red', purple: 'Purple' }

/** A callout's icon and tint, picked from a small panel under its icon. */
export function CalloutPicker({ at, block, onClose, onPick }: { at: { top: number; left: number }; block?: Block; onClose: () => void; onPick: (c: { emoji?: string; tone?: CalloutTone }) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // The page keeps the focus (the caret stays where it was), as with the format bubble.
    const away = (e: Event) => !box.current?.contains(e.target as Node) && onClose()
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('keydown', key)
    }
  }, [])
  if (!block) return null
  const emoji = block.emoji ?? '💡'
  const tone = block.tone ?? 'accent'
  return (
    <div ref={box} class="menu-pop left pd-callout-pick" role="toolbar" aria-label="Callout icon and color" style={{ top: `${at.top}px`, left: `${Math.max(0, at.left - 8)}px` }} onMouseDown={(e) => e.preventDefault()}>
      <div class="pd-callout-emoji" role="group" aria-label="Icon">
        {CALLOUT_EMOJI.map((e) => (
          <button key={e} type="button" class={e === emoji ? 'on' : ''} aria-pressed={e === emoji} aria-label={e} onClick={() => onPick({ emoji: e })}>
            {e}
          </button>
        ))}
      </div>
      <div class="pd-callout-tones" role="group" aria-label="Color">
        {CALLOUT_TONES.map((t) => (
          <button key={t} type="button" class={`pd-tone tone-${t}${t === tone ? ' on' : ''}`} aria-pressed={t === tone} aria-label={TONE_LABELS[t]} title={TONE_LABELS[t]} onClick={() => onPick({ tone: t })} />
        ))}
      </div>
    </div>
  )
}

