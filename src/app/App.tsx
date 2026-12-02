import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { AppShell, usePage, type Page } from '../shared/AppShell'
import { BrandContext, type Brand } from '../shared/brand'
import { Menu, MenuItem, MenuSep } from '../shared/Menu'
import { useAppData } from '../shared/useAppData'
import { crossedBefore, dueCleanup, expiredTrashIds } from './flush'
import { useHotkeys } from './keys'
import { emptyDb, newId, normalise, type Db } from './model'
import { Notes, NotesIcon, NotesMenuItems, notesEdited, PageLayoutItems } from './notes/Notes'
import { cleanUp, toggleDone } from './ops'
import { ProjectEditor, TaskEditor } from './parts'
import { sampleDb } from './sample'
import { Inbox, markFresh, newProject, openProjectPage, ProjectActions, ProjectHead, ProjectMenuItems, Projects, Today, Trash, Upcoming } from './screens/Lists'
import { Settings } from './screens/Settings'
import { KeysSheet, SearchSheet } from './sheets'
import { openTarget } from '../shared/open'
import { crossedTasks } from './selectors'
import { StoreContext, type PageId, type Store } from './store'
import { addPage, expiredPages, purgePages } from './pages'
import { readRoute, routeFor } from './route'

export const BRAND: Brand = {
  id: 'planda',
  name: 'Planda',
  wordmark: ['Plan', 'da'],
  logo: '/planda.png',
  mascot: '/planda.png',
}

const PAGES: Page<PageId>[] = [
  { id: 'today', label: 'Today', icon: 'today', tab: true },
  { id: 'upcoming', label: 'Upcoming', icon: 'date_range', tab: true },
  { id: 'inbox', label: 'Inbox', icon: 'inbox', tab: true },
  { id: 'projects', label: 'Projects', icon: 'folder', tab: true },
  { id: 'notes', label: 'Notes', icon: 'sticky_note_2', tab: true },
  { id: 'trash', label: 'Trash', icon: 'delete' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
]

type TaskTarget = { id: string } | { projectId?: string; due?: string | null }

export default function Planda() {
  const app = useAppData<Db>({ id: BRAND.id, empty: emptyDb, normalise, sample: (real) => {
    // The sample week, with your own settings (they're yours, and come back untouched).
    const demo = sampleDb()
    return real ? { ...demo, settings: { ...real.settings } } : demo
  } })
  // Where the address says (/inbox, /p/<id>: route.ts), else where you were.
  const [route] = useState(() => readRoute(location.pathname))
  const [page, setPage] = usePage<PageId>(BRAND.id, 'today', PAGES.map((p) => p.id), route?.page)
  const [project, setProject] = useState<string | null>(route?.project ?? null)
  const [note, setNote] = useState<{ page: string | null; block: string | null; at?: number }>({ page: null, block: null })
  const [task, setTask] = useState<TaskTarget | null>(null)
  const [projectSheet, setProjectSheet] = useState<string | null | undefined>(undefined)
  const [sheet, setSheet] = useState<'search' | 'keys' | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  // Pages inside pages (flag planda-tree): Notes is the home page, no Projects page.
  const nested = true
  const pagesFlag = true
  useEffect(() => {
    if (nested && page === 'projects' && !project) setPage('notes')
  }, [nested, page, project])

  // Open on the view chosen in Settings, the first time this tab loads.
  const [started, setStarted] = useState(false)
  useEffect(() => {
    if (started || !app.data) return
    // Opened at one thing (a link from the calendar feed): your own data, not the sample week.
    const target = openTarget()
    if (target && app.demo) return app.setDemo(false)
    setStarted(true)
    if (openTarget(true) && target) {
      const db = app.data
      if (target.kind === 'task' && db.tasks.some((t) => t.id === target.id)) setTask({ id: target.id })
      else if (target.kind === 'project') {
        // The Inbox is a page of its own, not a project.
        if (target.id === 'inbox') setPage('inbox')
        else {
          setProject(target.id)
          setPage('projects')
        }
      } else if (target.kind === 'line') {
        // A line on a project's page: that page, at the line.
        const project = db.projects.find((p) => !p.trashedAt && p.blocks?.some((b) => b.id === target.id))
        if (project) {
          setProject(project.id)
          setPage('projects')
          setNote((n) => ({ page: n.page, block: target.id, at: Date.now() }))
        }
      } else if (target.kind === 'note') {
        const page = db.pages.find((p) => p.blocks.some((b) => b.id === target.id))
        if (page) {
          setNote({ page: page.id, block: target.id, at: Date.now() })
          setPage('notes')
        }
      }
      return
    }
    if (route) return
    try {
      if (sessionStorage.getItem('planda:page')) return
    } catch {
      // Fine: just use the setting.
    }
    const v = app.data.settings.startView
    if (v === 'today' || v === 'upcoming' || v === 'inbox' || v === 'notes') setPage(v)
  }, [app.data])

  // The address follows where you are, so a page can be linked to (and Back goes back).
  const routed = useRef(false)
  useEffect(() => {
    const want = routeFor(page, page === 'projects' ? project : null)
    if (location.pathname === want) return
    const to = want + location.search + location.hash
    // Moving between pages is a step Back can undo; until the app has opened where it
    // starts, the address only says where you landed.
    if (routed.current) history.pushState(null, '', to)
    else history.replaceState(history.state, '', to)
  }, [page, project, started])
  useEffect(() => {
    if (started) routed.current = true
  }, [started])
  useEffect(() => {
    const back = () => {
      const r = readRoute(location.pathname)
      if (!r) return
      setProject(r.project)
      setPage(r.page)
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])

  // Full-width pages: a class on the page, for the stylesheet (theme.css).
  const wide = Boolean(app.data?.settings.fullWidth)
  useEffect(() => {
    document.body.classList.toggle('pd-wide', wide)
    return () => document.body.classList.remove('pd-wide')
  }, [wide])

  // Housekeeping, on load and once a minute (app.day ticks): the 1 am clean-up, and
  // trash older than the setting goes for good.
  useEffect(() => {
    const db = app.data
    if (!db || app.demo) return
    const now = new Date()
    const cutoff = db.settings.autoCleanup ? dueCleanup(now, db.settings.lastCleanup) : null
    const crossed = cutoff ? crossedBefore(db.tasks, cutoff) : []
    const expired = expiredTrashIds(db.tasks, db.settings.autoFlushHours)
    const pagesGone = expiredPages(db, db.settings.autoFlushHours)
    if (!cutoff && !expired.length && !pagesGone.length) return
    app.mutate((d) => {
      if (cutoff) {
        cleanUp(d, crossed, now)
        d.settings.lastCleanup = now.toISOString()
      }
      if (expired.length) d.tasks = d.tasks.filter((t) => !expired.includes(t.id))
      if (pagesGone.length) purgePages(d, pagesGone)
    })
  }, [app.data, app.day])

  // The last thing that can be undone (a toast's Undo): ⌘Z / Ctrl+Z does it too, outside
  // the text you're typing in (the editor keeps its own ⌘Z), until something else replaces it.
  const lastUndo = useRef<(() => void) | null>(null)
  const toast = (message: string, undo?: () => void) => {
    if (!undo) return app.showToast(message)
    const once = () => {
      if (lastUndo.current === once) lastUndo.current = null
      undo()
    }
    lastUndo.current = once
    app.showToast(message, once)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return
      const undo = lastUndo.current
      if (!undo) return
      e.preventDefault()
      undo()
      app.showToast('Undone')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const store = useMemo<Store | null>(() => {
    const db = app.data
    if (!db) return null
    const mutate = app.mutate
    return {
      db,
      mutate,
      replace: app.replace,
      toast,
      demo: app.demo,
      size: app.size,
      setDemo: app.setDemo,
      page,
      go: (p) => {
        if (p !== 'projects') setProject(null)
        setPage(p)
      },
      project,
      openProject: (id, fresh, block) => {
        if (id && fresh) markFresh(id)
        setNote((n) => ({ page: n.page, block: block ?? null, at: Date.now() }))
        if (id === 'inbox') {
          setProject(null)
          return setPage('inbox')
        }
        setProject(id)
        if (id) setPage('projects')
      },
      notePage: note.page,
      noteBlock: note.block,
      noteAt: note.at ?? 0,
      openNote: (id, block) => {
        setNote({ page: id, block: block ?? null, at: Date.now() })
        if (id) setPage('notes')
      },
      addTask: (t, quiet) => {
        const id = newId()
        mutate((d) => {
          const order = Math.max(0, ...d.tasks.filter((x) => x.projectId === t.projectId).map((x) => x.order)) + 1
          d.tasks.push({ id, description: '', ...t, order, createdAt: new Date().toISOString(), completedAt: null, trashedAt: null })
        })
        if (!quiet)
          toast('Appointment added', () =>
            mutate((d) => {
              d.tasks = d.tasks.filter((x) => x.id !== id)
            }),
          )
        return id
      },
      complete: (id) => {
        const t = db.tasks.find((x) => x.id === id)
        if (!t) return
        const wasDone = Boolean(t.completedAt)
        let repeatId: string | null = null
        mutate((d) => {
          repeatId = toggleDone(d, id)
        })
        if (wasDone) return
        toast(`${db.settings.onComplete === 'trash' ? 'Done' : 'Crossed off'}: ${t.content}${t.repeat ? ' · next one added' : ''}`, () =>
          mutate((d) => {
            const x = d.tasks.find((y) => y.id === id)
            if (x) Object.assign(x, { completedAt: null, trashedAt: null })
            if (repeatId) d.tasks = d.tasks.filter((y) => y.id !== repeatId)
          }),
        )
      },
      cleanUp: (ids) => {
        const list = ids ?? crossedTasks(db).map((t) => t.id)
        if (!list.length) return app.showToast('Nothing crossed off to clean up.')
        const before = structuredClone(db.tasks)
        mutate((d) => {
          cleanUp(d, list)
          d.settings.lastCleanup = new Date().toISOString()
        })
        toast(`${list.length} moved to the trash`, () =>
          mutate((d) => {
            for (const t of d.tasks) {
              const was = before.find((x) => x.id === t.id)
              if (was && list.includes(t.id)) t.trashedAt = was.trashedAt
            }
          }),
        )
      },
      restore: (id) => {
        mutate((d) => {
          const t = d.tasks.find((x) => x.id === id)
          if (t) Object.assign(t, { completedAt: null, trashedAt: null })
        })
        app.showToast('Put back')
      },
      trash: (id) => {
        const now = new Date().toISOString()
        mutate((d) => {
          const x = d.tasks.find((y) => y.id === id)
          if (x) x.trashedAt = now
        })
        toast('Moved to the trash', () =>
          mutate((d) => {
            const x = d.tasks.find((y) => y.id === id)
            if (x) x.trashedAt = null
          }),
        )
      },
      editTask: setTask,
      editProject: setProjectSheet,
      focused,
      setFocused,
      openSearch: () => setSheet('search'),
      openKeys: () => setSheet('keys'),
    }
  }, [app.data, app.demo, app.day, project, note, page, focused])

  useHotkeys(store)

  // Round or square checks, everywhere (sheets included): on the page itself.
  const checkStyle = store?.db.settings.checkStyle ?? 'circle'
  useEffect(() => {
    document.documentElement.dataset.check = checkStyle
  }, [checkStyle])

  const crossedCount = store ? crossedTasks(store.db).length : 0
  // A project open as a page: its options lead the ⋯ menu, its view and Share sit beside it,
  // and its trail, icon and name are the page's heading.
  const openPage = store ? openProjectPage(store, pagesFlag) : undefined
  // Notes or a page open: the menu is about pages, not crossed-off appointments.
  const onPage = page === 'notes' || Boolean(openPage)
  const viewMenu = store && (
    <Menu label={openPage ? 'Page and view options' : 'View options'} class="bar-btn icon">
      {(close) => (
        <>
          {openPage && (
            <>
              <ProjectMenuItems project={openPage} close={close} />
              <MenuSep />
            </>
          )}
          {store.page === 'notes' && <NotesMenuItems close={close} store={store} />}
          {onPage ? (
            // Notes and pages: how pages are laid out. Crossed-off tasks are the appointment lists' business.
            <PageLayoutItems close={close} store={store} />
          ) : (
            <>
              <MenuItem icon="mop" label={crossedCount ? `Clean up ${crossedCount} crossed off` : 'Nothing to clean up'} hint="⇧C" disabled={!crossedCount} onClick={() => (close(), store.cleanUp())} />
              <MenuItem
                icon={store.db.settings.showDone ? 'visibility_off' : 'visibility'}
                label={store.db.settings.showDone ? 'Hide crossed-off appointments' : 'Show crossed-off appointments'}
                onClick={() => {
                  close()
                  store.mutate((d) => {
                    d.settings.showDone = !d.settings.showDone
                  })
                }}
              />
            </>
          )}
          <MenuSep />
          <MenuItem icon="search" label="Search" hint="/" onClick={() => (close(), setSheet('search'))} />
          <MenuItem icon="delete" label="Trash" onClick={() => (close(), store.go('trash'))} />
          <MenuItem icon="settings" label="Settings" onClick={() => (close(), store.go('settings'))} />
          <MenuItem icon="keyboard" label="Keyboard shortcuts" hint="?" onClick={() => (close(), setSheet('keys'))} />
        </>
      )}
    </Menu>
  )

  // The + button, bottom right as in every app: a task on the task pages (into the box at
  // the top, which reads dates and projects as you type), a project on the Projects list,
  // and (pages inside pages) a new page on Notes.
  const newProjectHere = page === 'projects' && !project
  const newPageHere = nested && page === 'notes'
  const add =
    store && (page === 'today' || page === 'upcoming' || page === 'inbox' || newProjectHere || newPageHere)
      ? () => {
          if (newPageHere) {
            const id = newId()
            store.mutate((d) => void addPage(d, null, id))
            return store.openProject(id, true)
          }
          if (newProjectHere) return newProject(store)
          const box = document.getElementById('pd-composer')
          box?.scrollIntoView({ block: 'center', behavior: 'smooth' })
          box?.focus({ preventScroll: true })
        }
      : undefined

  // Back from a page: up to the page it's inside (or Notes), with pages inside pages;
  // otherwise to the list of projects.
  const backFrom = (id: string) => {
    if (!nested) return { label: 'Projects', onClick: () => setProject(null) }
    const parentId = store?.db.projects.find((p) => p.id === id)?.parentId
    const parent = parentId ? store?.db.projects.find((p) => p.id === parentId) : undefined
    if (parent) return { label: parent.name, onClick: () => setProject(parent.id) }
    return {
      label: 'Notes',
      onClick: () => {
        setProject(null)
        setPage('notes')
      },
    }
  }

  return (
    <BrandContext.Provider value={BRAND}>
      <AppShell
        onAdd={add}
        addLabel={newPageHere ? 'New page' : newProjectHere ? 'New project' : 'Add an appointment'}
        app={app}
        pages={nested ? PAGES.filter((p) => p.id !== 'projects') : PAGES}
        // A page open, with pages inside pages: it's part of Notes (its heading, its place in the menu).
        page={nested && page === 'projects' ? 'notes' : page}
        onPage={(p) => {
          // Tapping Projects again (or anything else) goes back to the list of projects.
          setProject(null)
          if (p !== 'notes') setNote({ page: note.page, block: null })
          setPage(p)
        }}
        actions={
          store && (
            <StoreContext.Provider value={store}>
              {openPage && <ProjectActions project={openPage} />}
              {viewMenu}
            </StoreContext.Provider>
          )
        }
        head={
          store && openPage ? (
            <StoreContext.Provider value={store}>
              <ProjectHead key={openPage.id} project={openPage} />
            </StoreContext.Provider>
          ) : undefined
        }
        back={page === 'projects' && project ? backFrom(project) : undefined}
        titleLead={page === 'notes' && store ? <NotesIcon store={store} /> : undefined}
        dateNote={page === 'notes' && store ? notesEdited(store) : undefined}
      >
        {store && (
          <StoreContext.Provider value={store}>
            {page === 'today' && <Today />}
            {page === 'upcoming' && <Upcoming />}
            {page === 'inbox' && <Inbox />}
            {page === 'projects' && <Projects />}
            {page === 'notes' && <Notes />}
            {page === 'trash' && <Trash />}
            {page === 'settings' && <Settings />}
          </StoreContext.Provider>
        )}
      </AppShell>
      {store && (
        <StoreContext.Provider value={store}>
          {task && <TaskEditor target={task} onClose={() => setTask(null)} />}
          {projectSheet !== undefined && <ProjectEditor key={projectSheet ?? 'new'} id={projectSheet} onClose={() => setProjectSheet(undefined)} />}
          {sheet === 'search' && <SearchSheet onClose={() => setSheet(null)} />}
          {sheet === 'keys' && <KeysSheet onClose={() => setSheet(null)} />}
        </StoreContext.Provider>
      )}
    </BrandContext.Provider>
  )
}
