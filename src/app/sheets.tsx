import { Fragment } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Toggle } from '../shared/kit'
import { Icon, Sheet } from '../shared/ui'
import { formatDue } from './dates'
import { KEYS } from './keys'
import type { Db } from './model'
import { marked, searchPlanda, type HitKind, type SearchHit } from './search'
import { useStore } from './store'

/** What the search sheet shows: everything, or one kind. */
const SCOPES: { id: 'all' | HitKind; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'page', label: 'Pages' },
  { id: 'task', label: 'Appointments' },
  { id: 'line', label: 'On pages' },
]
const GROUP: Record<HitKind, string> = { page: 'Pages', task: 'Appointments', line: 'On pages' }

/** Searches that found something you opened, on this device (newest first). */
const RECENT_KEY = 'planda:searches'
function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 6) : []
  } catch {
    return []
  }
}
function keepRecent(q: string) {
  const words = q.trim()
  if (!words) return
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([words, ...readRecent().filter((x) => x.toLowerCase() !== words.toLowerCase())].slice(0, 6)))
  } catch {
    // Private mode: just not remembered.
  }
}

/** Words with what was searched for marked. */
function Marked({ text, marks }: { text: string; marks: [number, number][] }) {
  return (
    <>
      {marked(text, marks).map((p, i) => (p.hit ? <mark key={i} class="pd-hit">{p.text}</mark> : <Fragment key={i}>{p.text}</Fragment>))}
    </>
  )
}

/**
 * `/`: one box that finds pages (by name, or its letters in order), the words on every
 * page, and appointments (search.ts). ↑ ↓ pick a result, Return opens it.
 */
export function SearchSheet({ onClose }: { onClose: () => void }) {
  const { db, editTask, openNote, openProject, go } = useStore()
  const nested = true
  const [q, setQ] = useState('')
  const [scope, setScope] = useState<'all' | HitKind>('all')
  const [at, setAt] = useState(0)
  const [recent, setRecent] = useState(readRecent)
  const list = useRef<HTMLDivElement>(null)
  const all = useMemo(() => searchPlanda(db, q), [db, q])
  const hits = scope === 'all' ? all : all.filter((h) => h.kind === scope)
  const counts = { page: 0, task: 0, line: 0 }
  for (const h of all) counts[h.kind]++
  useEffect(() => setAt(0), [q, scope])
  useEffect(() => {
    list.current?.querySelector(`[data-at="${at}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [at])

  const open = (h: SearchHit) => {
    keepRecent(q)
    onClose()
    if (h.kind === 'task') return editTask({ id: h.taskId! })
    if (h.notes) {
      go('notes')
      return openNote(h.pageId, h.blockId)
    }
    openProject(h.pageId, false, h.blockId)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (hits.length) setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length)
    } else if (e.key === 'Enter' && hits[at]) {
      e.preventDefault()
      open(hits[at])
    }
  }

  // Results in their groups, numbered in the order ↑ ↓ go through them.
  const groups: { kind: HitKind; hits: { h: SearchHit; i: number }[] }[] = []
  hits.forEach((h, i) => {
    const g = groups[groups.length - 1]
    if (g?.kind === h.kind) g.hits.push({ h, i })
    else groups.push({ kind: h.kind, hits: [{ h, i }] })
  })
  const needle = q.trim()
  const active = hits[at] ? `pd-hit-${hits[at].key}` : undefined
  return (
    <Sheet title="Search" onClose={onClose}>
      <label class="search pd-search">
        <Icon name="search" size={20} class="faint" />
        {/* A combobox is a text box (Preact's types, after ARIA in HTML); it still looks and acts like search. */}
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder="Pages, appointments and notes"
          value={q}
          autoFocus
          onInput={(e) => setQ(e.currentTarget.value)}
          onKeyDown={onKey}
          aria-label="Search pages, appointments and notes"
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls="pd-search-results"
          aria-activedescendant={active}
          aria-autocomplete="list"
        />
      </label>
      {needle && all.length > 0 && (
        <div class="pd-search-scopes" role="group" aria-label="Show">
          {SCOPES.map((s) => (
            <Toggle key={s.id} pressed={scope === s.id} onChange={() => setScope(s.id)}>
              {s.label}
              {s.id !== 'all' && counts[s.id] > 0 ? ` ${counts[s.id]}` : ''}
            </Toggle>
          ))}
        </div>
      )}
      {needle && !hits.length && <div class="empty">Nothing matches “{needle}”.</div>}
      {!needle && recent.length > 0 && (
        <div class="pd-search-recent" role="group" aria-label="Recent searches">
          {recent.map((r) => (
            <button key={r} type="button" class="ui-toggle sm" onClick={() => setQ(r)}>
              <Icon name="history" size={16} /> {r}
            </button>
          ))}
          <button
            type="button"
            class="ui-btn link sm"
            onClick={() => {
              try {
                localStorage.removeItem(RECENT_KEY)
              } catch {
                // Nothing to forget.
              }
              setRecent([])
            }}
          >
            Clear
          </button>
        </div>
      )}
      {!needle && <p class="group-note">Every word you type is looked for, in any order. Put words in quotes to find them together; a page’s letters in order find it too.</p>}
      <div id="pd-search-results" role="listbox" aria-label="Results" ref={list}>
        {groups.map((g) => (
          <div class="group-wrap" key={g.kind} role="group" aria-label={GROUP[g.kind]}>
            <div class="group-label" aria-hidden="true">{GROUP[g.kind]}</div>
            <div class="list">
              {g.hits.map(({ h, i }) => (
                <div
                  key={h.key}
                  id={`pd-hit-${h.key}`}
                  data-at={i}
                  role="option"
                  aria-selected={i === at}
                  class={`lrow pd-search-row${i === at ? ' on' : ''}`}
                  onClick={() => open(h)}
                  onMouseMove={() => i !== at && setAt(i)}
                >
                  <Icon name={h.kind === 'page' ? 'description' : h.kind === 'task' ? (h.done ? 'check_circle' : 'event') : 'notes'} size={20} class="faint" />
                  <span class="lrow-body">
                    <span class="lrow-main">
                      <span class={`lrow-title${h.done ? ' pd-done' : ''}`}>
                        <span class="ellipsis">
                          <Marked text={h.text} marks={h.marks} />
                        </span>
                      </span>
                      <span class="lrow-sub ellipsis">
                        {h.kind === 'task' && h.due ? `${formatDue(h.due).label} · ` : ''}
                        {h.kind === 'page' ? (h.notes ? 'Home page' : trailName(db, h.pageId, nested)) : h.pageName}
                      </span>
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Sheet>
  )
}

/** Where a page sits: "Notes › Trips". */
function trailName(db: Db, id: string, nested: boolean) {
  if (!nested) return 'Projects'
  const up = db.projects.find((p) => p.id === id)?.parentId
  const parent = up ? db.projects.find((p) => p.id === up) : undefined
  return parent ? `Notes › ${parent.name || 'Untitled'}` : 'Notes'
}

/** `?`: the keyboard, at a glance. */
export function KeysSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Keyboard shortcuts" onClose={onClose}>
      <div class="list pd-keys">
        {KEYS.map((k) => (
          <div key={k.label} class="lrow">
            <span class="lrow-body">
              <span class="lrow-main">
                <span class="lrow-title">{k.label}</span>
              </span>
              <span class="pd-keycaps">
                {k.keys.map((c, i) => (
                  <Fragment key={c}>
                    {i > 0 && <span class="faint">{k.sep ?? 'then'}</span>}
                    <kbd>{c}</kbd>
                  </Fragment>
                ))}
              </span>
            </span>
          </div>
        ))}
      </div>
      <p class="group-note">Shortcuts wait while you’re typing. On Notes: / for blocks, Tab to indent, ⌘/Ctrl+Return to tick a to-do.</p>
    </Sheet>
  )
}
