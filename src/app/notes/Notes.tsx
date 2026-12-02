import { useEffect, useMemo, useState } from 'preact/hooks'
import { addPage, canNest, copyPage, movePage, notesBlocks, pagesToCopy, restorePage, syncPageLines } from '../pages'
import { Menu, MenuItem } from '../../shared/Menu'
import { Icon } from '../../shared/ui'
import { timeAgo } from '../dates'
import { newId, type Block, type NotePage } from '../model'
import { setBlockChecked } from '../ops'
import { useStore, type Store } from '../store'
import { pageToMarkdown } from './markdown'
import type { PageSource } from './NoteEditor'
import { EMOJIS, firstEmoji } from '../emoji'

/**
 * Notes: one free page for jotting things down, no dates or tags needed. With pages
 * inside pages (flag planda-tree), it's also the home page: the pages right under it
 * are its "page" lines, and "/" › Page makes one.
 */
export function Notes() {
  const { db, noteBlock, noteAt, mutate, toast } = useStore()
  // Pages inside pages: Notes is the home page, its pages linked from it (pages.ts).
  const nested = true
  const page = db.pages[0]
  const blocks = useMemo(() => notesBlocks(db, nested), [db.pages, db.projects, nested])
  if (!page) return null
  const source: PageSource = {
    id: page.id,
    blocks,
    label: 'Notes',
    canHoldPages: nested,
    makePage: (id) => mutate((d) => void addPage(d, null, id)),
    canNest: (id, into) => nested && canNest(db, id, into),
    nestPage: (id, into) => nestPage({ db, mutate, toast }, id, into),
    copyPage: (id) => duplicatePage({ db, mutate, toast }, id),
    save: (next: Block[]) => {
      const now = new Date().toISOString()
      let gone: TrashedLine[] = []
      mutate((d) => {
        const p = d.pages.find((x) => x.id === page.id)
        if (!p) return
        // What Notes shows right now (not what this render had: the editor may be a step ahead).
        const shown = notesBlocks(d, nested)
        p.blocks = next
        p.updatedAt = now
        // A page line deleted: its page goes to the trash (and comes back with the line).
        gone = syncPageLines(d, null, shown, next, now)
      })
      pagesTrashed({ mutate, toast }, null, gone)
    },
    toggle: (line) => mutate((d) => setBlockChecked(d, page.id, line.id, !line.checked)),
  }
  return (
    <div class="pd-notebook">
      <PageView key={page.id} page={source} focusBlock={noteBlock ?? null} focusAt={noteAt} />
    </div>
  )
}

/** A page dropped onto another page's line: it goes inside that page (undo puts it back as it was). */
export function nestPage({ db, mutate, toast }: Pick<Store, 'db' | 'mutate' | 'toast'>, id: string, into: string) {
  if (!canNest(db, id, into)) return
  const before = structuredClone(db)
  const name = db.projects.find((p) => p.id === into)?.name || 'Untitled'
  mutate((d) => void movePage(d, id, into))
  toast(`Moved into ${name}`, () => mutate((d) => Object.assign(d, structuredClone(before))))
}

type TrashedLine = { id: string; name: string; at: number }

/** Pages whose lines were deleted went to the trash: say so, with Undo (⌘Z too) to bring them back where they were. */
export function pagesTrashed({ mutate, toast }: Pick<Store, 'mutate' | 'toast'>, _parent: string | null, gone: TrashedLine[]) {
  if (!gone.length) return
  toast(gone.length === 1 ? `${gone[0].name || 'Untitled'} moved to the trash` : `${gone.length} pages moved to the trash`, () =>
    mutate((d) => {
      for (const g of [...gone].reverse()) restorePage(d, g.id, g.at)
    }),
  )
}

/** A page line duplicated: a copy of the page (and the pages inside it) of its own. */
export function duplicatePage({ db, mutate, toast }: Pick<Store, 'db' | 'mutate' | 'toast'>, id: string) {
  const ids = Object.fromEntries(pagesToCopy(db, id).map((x) => [x, newId()]))
  let made = ''
  mutate((d) => void (made = copyPage(d, id, ids)?.name ?? made))
  if (made) toast(`Made ${made}`)
}

/** The editor (TipTap) arrives with Notes or a project's page, so the rest of Planda stays light. */
type EditorT = typeof import('./NoteEditor').Editor
let loaded: EditorT | null = null

export function PageView({ page, focusBlock, focusAt }: { page: PageSource; focusBlock: string | null; focusAt?: number }) {
  const [Editor, setEditor] = useState<EditorT | null>(() => loaded)
  useEffect(() => {
    if (Editor) return
    import('./NoteEditor').then((m) => setEditor(() => (loaded = m.Editor)))
  }, [])
  return <article class="pd-page">{Editor ? <Editor page={page} focusBlock={focusBlock} focusAt={focusAt} /> : <div class="pd-editor pd-editor-loading" aria-busy="true" />}</article>
}

/** When the notes page last changed, for the line under the date. */
export const notesEdited = (store: Store) => (store.db.pages[0] ? `Edited ${timeAgo(store.db.pages[0].updatedAt)}` : undefined)

/**
 * The notes page's icon, before the word Notes in its heading, like Notion: any emoji.
 * Pick one, type or paste your own, or take it away. Handed the store: the heading sits
 * outside the store's context.
 */
export function NotesIcon({ store }: { store: Store }) {
  const page = store.db.pages[0]
  const [own, setOwn] = useState('')
  if (!page) return null
  const set = (emoji: string) =>
    store.mutate((d) => {
      const p = d.pages.find((x) => x.id === page.id)
      if (p) p.emoji = emoji
    })
  return (
    <Menu
      label={page.emoji ? 'Change the icon' : 'Add an icon'}
      align="left"
      class={`pd-notes-icon${page.emoji ? '' : ' empty'}`}
      face={page.emoji ? <span>{page.emoji}</span> : <Icon name="add_reaction" size={26} />}
    >
      {(close) => (
        <div class="pd-icon-menu">
          <div class="pd-emoji-grid">
            {EMOJIS.map((e) => (
              <button key={e} type="button" class={e === page.emoji ? 'on' : ''} aria-label={e} onClick={() => (set(e), close())}>
                {e}
              </button>
            ))}
          </div>
          <form
            class="pd-icon-own"
            onSubmit={(e) => {
              e.preventDefault()
              const emoji = firstEmoji(own)
              if (!emoji) return
              set(emoji)
              setOwn('')
              close()
            }}
          >
            <input value={own} placeholder="Or type any emoji" aria-label="Any emoji" maxLength={16} onInput={(e) => setOwn(e.currentTarget.value)} />
            <button type="submit">Use</button>
          </form>
          {page.emoji && (
            <button type="button" class="pd-icon-remove" onClick={() => (set(''), close())}>
              Remove icon
            </button>
          )}
        </div>
      )}
    </Menu>
  )
}

/** The notes page's open to-dos that aren't tasks yet. */
export const openTodos = (page: NotePage | undefined) => (page?.blocks ?? []).filter((b) => b.type === 'todo' && !b.checked && !b.taskId && b.text.trim())

/**
 * For the app's ⋯ menu on Notes: make every open to-do a task (in a project), and copy
 * the page as markdown.
 */
export function NotesMenuItems({ close, store }: { close: () => void; store: Store }) {
  // Handed the store: the ⋯ menu lives in the app bar, outside the store's context.
  const { db, toast } = store
  const page = db.pages[0]
  if (!page) return null
  return (
    <MenuItem
      icon="content_copy"
      label="Copy notes as markdown"
      onClick={async () => {
        close()
        try {
          await navigator.clipboard.writeText(pageToMarkdown(page))
          toast('Copied as markdown.')
        } catch {
          toast('Couldn’t copy here.')
        }
      }}
    />
  )
}

/** Settings › Pages, from the ⋯ menu of Notes or a page: full width, and the outline beside pages. */
export function PageLayoutItems({ close, store }: { close: () => void; store: Store }) {
  const { fullWidth, outline } = store.db.settings
  const flip = (key: 'fullWidth' | 'outline') => {
    close()
    store.mutate((d) => {
      d.settings[key] = !d.settings[key]
    })
  }
  return (
    <>
      <MenuItem icon={fullWidth ? 'close_fullscreen' : 'open_in_full'} label="Full width" on={fullWidth} onClick={() => flip('fullWidth')} />
      <MenuItem icon="toc" label="Table of contents" on={outline} onClick={() => flip('outline')} />
    </>
  )
}
