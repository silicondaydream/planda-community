import { useEffect, useRef } from 'preact/hooks'
import { addDays, todayISO } from './dates'
import type { Priority } from './model'
import type { PageId, Store } from './store'

/** The cheat sheet (`?`), and what the handler below does. */
export const KEYS: { keys: string[]; label: string; sep?: string }[] = [
  { keys: ['q'], label: 'Add an appointment (or a line, on Notes)' },
  { keys: ['/'], label: 'Search pages, appointments and notes' },
  { keys: ['g', 't'], label: 'Go to Today' },
  { keys: ['g', 'u'], label: 'Go to Upcoming' },
  { keys: ['g', 'i'], label: 'Go to Inbox' },
  { keys: ['g', 'p'], label: 'Go to Projects' },
  { keys: ['g', 'n'], label: 'Go to Notes' },
  { keys: ['g', 's'], label: 'Go to Settings' },
  { keys: ['j', 'k'], label: 'Next / previous task', sep: '/' },
  { keys: ['x'], label: 'Cross off (again to undo)' },
  { keys: ['e'], label: 'Open the task' },
  { keys: ['1', '4'], label: 'Priority 1–4', sep: '–' },
  { keys: ['t'], label: 'Due today' },
  { keys: ['m'], label: 'Due tomorrow' },
  { keys: ['⌫'], label: 'Move to the trash' },
  { keys: ['⇧', 'C'], label: 'Clean up: crossed-off tasks to the trash', sep: '+' },
  { keys: ['?'], label: 'These shortcuts' },
]

const GO: Record<string, PageId> = { t: 'today', u: 'upcoming', i: 'inbox', p: 'projects', n: 'notes', s: 'settings' }

const typing = (el: EventTarget | null) => {
  const t = el as HTMLElement | null
  return Boolean(t?.closest('input, textarea, select, [contenteditable="true"]'))
}

/** The visible tasks, in the order they're on screen. */
const rows = () => [...document.querySelectorAll<HTMLElement>('.content [data-task]')].filter((r) => r.offsetParent !== null)

function focusRow(el: HTMLElement | undefined, store: Store) {
  if (!el) return
  el.focus({ preventScroll: true })
  el.scrollIntoView({ block: 'nearest' })
  store.setFocused(el.dataset.task ?? null)
}

/** Planda's keyboard: never while you're typing, never over an open sheet. */
export function useHotkeys(store: Store | null) {
  const ref = useRef(store)
  ref.current = store
  const pendingG = useRef(0)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = ref.current
      if (!s || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      if (typing(e.target) || document.body.classList.contains('sheet-open')) return
      const k = e.key

      // "g" then a letter: go somewhere.
      if (pendingG.current && Date.now() - pendingG.current < 1500) {
        pendingG.current = 0
        const page = GO[k.toLowerCase()]
        if (page) {
          e.preventDefault()
          s.go(page)
        }
        return
      }
      if (k === 'g') {
        pendingG.current = Date.now()
        return
      }
      if (k === '?') return (e.preventDefault(), s.openKeys())
      if (k === '/') return (e.preventDefault(), s.openSearch())
      // N is the + button's, where there is one (the app shell listens for it).
      if (k === 'n' && document.querySelector('.fab')) return
      if (k === 'q' || k === 'n') {
        e.preventDefault()
        if (s.page === 'notes') return document.querySelector<HTMLElement>('.pd-editor-tail')?.click()
        const composer = document.getElementById('pd-composer')
        if (composer) return composer.focus()
        s.go('inbox')
        window.setTimeout(() => document.getElementById('pd-composer')?.focus(), 60)
        return
      }
      if (k === 'C' && e.shiftKey) return (e.preventDefault(), s.cleanUp())

      // Moving between tasks.
      const list = rows()
      const at = list.findIndex((r) => r.dataset.task === s.focused)
      if (k === 'j' || k === 'ArrowDown') {
        if (!list.length) return
        e.preventDefault()
        return focusRow(list[Math.min(list.length - 1, at + 1)], s)
      }
      if (k === 'k' || k === 'ArrowUp') {
        if (!list.length) return
        e.preventDefault()
        return focusRow(list[Math.max(0, at - 1)], s)
      }

      // Acting on the focused task.
      const id = at >= 0 ? s.focused : null
      if (!id) return
      if (k === 'x' || k === ' ') {
        e.preventDefault()
        s.complete(id)
        return
      }
      if (k === 'e' || k === 'Enter') return (e.preventDefault(), s.editTask({ id }))
      if (k === 'Delete' || k === 'Backspace') {
        e.preventDefault()
        const next = list[at + 1] ?? list[at - 1]
        s.trash(id)
        if (next) window.setTimeout(() => focusRow(rows().find((r) => r.dataset.task === next.dataset.task), s), 30)
        return
      }
      const set = (patch: { priority?: Priority; due?: string }) =>
        s.mutate((d) => {
          const t = d.tasks.find((x) => x.id === id)
          if (t) Object.assign(t, patch)
        })
      if (/^[1-4]$/.test(k)) return (e.preventDefault(), set({ priority: Number(k) as Priority }))
      if (k === 't') return (e.preventDefault(), set({ due: todayISO() }), s.toast('Due today'))
      if (k === 'm') return (e.preventDefault(), set({ due: addDays(todayISO(), 1) }), s.toast('Due tomorrow'))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
