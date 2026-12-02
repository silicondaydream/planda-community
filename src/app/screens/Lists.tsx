import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { addPage, canHoldPages, canNest, canTrash, childPages, inTrash, movePage, moveTargets, restorePage, sharedRoot, syncPageLines, trailOf, trashedPages, trashPage, purgePages } from '../pages'
import { duplicatePage, nestPage, PageView, pagesTrashed } from '../notes/Notes'
import type { PageSource } from '../notes/NoteEditor'
import { Menu, MenuItem, MenuSep } from '../../shared/Menu'
import { Icon, SectionHead } from '../../shared/ui'
import { addDays, formatCountdown, formatDayHeader, timeAgo, todayISO } from '../dates'
import { msUntilFlush } from '../flush'
import { iconTile, newId, PROJECT_COLORS, type Project, type ProjectView, type Section, type Task } from '../model'
import { addSection, deleteSection, moveSection, projectBlocks, renameSection, saveProjectPage, tasksToTodos } from '../ops'
import { Composer, DoneFold, ProjectIcon, TaskList } from '../parts'
import { doneForView, findProject, groupByDay, openTasks, sortTasks, splitOverdue, tasksForView, trashedTasks, userProjects } from '../selectors'
import { useStore, type Store } from '../store'
import { ProjectBoard } from './ProjectBoard'
import { Button } from '../../shared/kit'

/** Today: anything overdue first, then today's, then what's done today. */
export function Today() {
  const { db } = useStore()
  const { overdue, rest } = splitOverdue(tasksForView(db, 'today'))
  const done = doneForView(db, 'today')
  return (
    <div class="layout two">
      <div class="col stack">
        <Composer due={todayISO()} />
        {overdue.length > 0 && (
          <div class="stack-sm">
            <SectionHead title="Overdue" aside={`${overdue.length}`} />
            <TaskList tasks={overdue} />
          </div>
        )}
        <div class="stack-sm">
          <SectionHead title="Today" aside={rest.length ? `${rest.length}` : undefined} />
          <TaskList tasks={rest} empty={overdue.length ? 'Nothing else today.' : done.length ? 'All done for today. Nice.' : 'All clear for today. Enjoy it.'} />
        </div>
        <DoneFold tasks={done} />
      </div>
      <div class="col stack">
        <NextFewDays />
      </div>
    </div>
  )
}

/** A peek at what's coming, beside Today on wider screens. */
function NextFewDays() {
  const { db, go } = useStore()
  const today = todayISO()
  const soon = openTasks(db).filter((t) => t.due && t.due > today && t.due <= addDays(today, 3))
  if (!soon.length) return null
  return (
    <div class="stack-sm">
      <SectionHead title="Next few days" action={{ label: 'Upcoming', onClick: () => go('upcoming') }} />
      <TaskList tasks={soon.sort((a, b) => (a.due ?? '').localeCompare(b.due ?? '') || a.priority - b.priority)} />
    </div>
  )
}

/** Upcoming: the next seven days. Days with nothing on are a single quiet line. */
export function Upcoming() {
  const { db } = useStore()
  const today = todayISO()
  const groups = groupByDay(tasksForView(db, 'upcoming'))
  const byDay = new Map(groups.map((g) => [g.iso, g.tasks]))
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const half = Math.ceil(days.length / 2)
  const column = (list: string[]) =>
    list.map((iso) => {
      const tasks = byDay.get(iso) ?? []
      return tasks.length ? (
        <div class="stack-sm" key={iso}>
          <SectionHead title={formatDayHeader(iso)} aside={`${tasks.length}`} />
          <TaskList tasks={tasks} />
        </div>
      ) : (
        <div class="pd-free-day" key={iso}>
          <span>{formatDayHeader(iso)}</span>
          <span class="faint">Nothing planned</span>
        </div>
      )
    })
  return (
    <div class="stack">
      <Composer due={addDays(today, 1)} />
      <div class="layout two">
        <div class="col stack">{column(days.slice(0, half))}</div>
        <div class="col stack">{column(days.slice(half))}</div>
      </div>
      <DoneFold tasks={doneForView(db, 'upcoming')} />
    </div>
  )
}

/** The Inbox: tasks that aren't in a project yet, in your own order. */
export function Inbox() {
  const { db } = useStore()
  const tasks = tasksForView(db, 'inbox')
  return (
    <div class="layout two">
      <div class="col stack">
        <Composer projectId="inbox" />
        <TaskList tasks={tasks} showProject={false} reorder="inbox" empty="Appointments to set up, and anything you don’t want to forget. Give one a date and time and it shows on Today and Upcoming." />
        <DoneFold tasks={doneForView(db, 'inbox')} showProject={false} />
      </div>
    </div>
  )
}

/** A section just added: its name field takes the focus. */
let freshSection: string | null = null

/** A section of a project: its name (edit in place), a menu, its tasks and an add line. */
function SectionBlock({ projectId, section, tasks, first, last }: { projectId: string; section: Section; tasks: Task[]; first: boolean; last: boolean }) {
  const { mutate, addTask, toast } = useStore()
  const [name, setName] = useState(section.name)
  const [adding, setAdding] = useState('')
  useEffect(() => setName(section.name), [section.name])
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (freshSection !== section.id) return
    freshSection = null
    input.current?.focus()
  }, [])
  const save = () => name.trim() !== section.name && mutate((d) => renameSection(d, projectId, section.id, name.trim()))
  return (
    <section class="pd-section" aria-label={section.name || 'Section'}>
      <div class="pd-section-head">
        <input
          ref={input}
          class="pd-section-name"
          value={name}
          placeholder="Section name"
          aria-label="Section name"
          maxLength={80}
          onInput={(e) => setName(e.currentTarget.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <span class="pd-section-count">{tasks.length}</span>
        <Menu label="Section options">
          {(close) => (
            <>
              <MenuItem icon="arrow_upward" label="Move up" disabled={first} onClick={() => (close(), mutate((d) => moveSection(d, projectId, section.id, -1)))} />
              <MenuItem icon="arrow_downward" label="Move down" disabled={last} onClick={() => (close(), mutate((d) => moveSection(d, projectId, section.id, 1)))} />
              <MenuSep />
              <MenuItem
                icon="delete"
                label="Delete section"
                hint={tasks.length ? 'tasks stay' : undefined}
                danger
                onClick={() => {
                  close()
                  let before: Section[] = []
                  const ids = tasks.map((t) => t.id)
                  mutate((d) => {
                    before = structuredClone(d.projects.find((p) => p.id === projectId)?.sections ?? [])
                    deleteSection(d, projectId, section.id)
                  })
                  toast(tasks.length ? 'Section deleted. Its tasks moved to the top.' : 'Section deleted', () =>
                    mutate((d) => {
                      const p = d.projects.find((x) => x.id === projectId)
                      if (p) p.sections = before
                      for (const t of d.tasks) if (ids.includes(t.id)) t.sectionId = section.id
                    }),
                  )
                }}
              />
            </>
          )}
        </Menu>
      </div>
      <TaskList tasks={tasks} showProject={false} reorder={projectId} section={section.id} empty="Drag tasks here, or add one below." />
      <form
        class="pd-section-add"
        onSubmit={(e) => {
          e.preventDefault()
          const text = adding.trim()
          if (!text) return
          addTask({ content: text, projectId, due: null, priority: 4, sectionId: section.id }, true)
          setAdding('')
        }}
      >
        <Icon name="add" size={18} />
        <input value={adding} placeholder="Add a task" aria-label={`Add a task to ${section.name || 'this section'}`} enterKeyHint="done" onInput={(e) => setAdding(e.currentTarget.value)} />
      </form>
    </section>
  )
}

/** A project just made from the Projects page: its name takes the focus when it opens. */
let freshProject: string | null = null
/** A page just made elsewhere (a "/" › Page line): its name is ready to type when it opens. */
export const markFresh = (id: string) => (freshProject = id)

/**
 * A project as a page, like Notes: its name as the title, then headings, text and
 * to-dos. A to-do is a checkbox on the page; a line made into a task (its menu) is one
 * of the project's tasks and stays in step with it (ops.ts: projectBlocks,
 * saveProjectPage). The page can also show as a board, its headings as columns.
 */
/**
 * The top of a project's page, in the app's heading (App.tsx hands it to the shell): the
 * trail of pages above it, then its icon and its name to edit in place.
 */
export function ProjectHead({ project }: { project: Project }) {
  const { db, mutate, editProject, openProject, go } = useStore()
  const nested = true
  const [name, setName] = useState(project.name)
  // Only when the name changes (another device, an undo): run on mount too, it would
  // undo what was typed in the moment before it ran.
  const shownName = useRef(project.name)
  useEffect(() => {
    if (shownName.current === project.name) return
    shownName.current = project.name
    setName(project.name)
  }, [project.name])
  const nameInput = useRef<HTMLInputElement>(null)
  // Before the page is drawn, so nothing clicked meanwhile has its focus taken away.
  useLayoutEffect(() => {
    if (freshProject !== project.id) return
    freshProject = null
    nameInput.current?.select()
  }, [])
  const rename = () => {
    const next = name.trim().slice(0, 80)
    if (!next) return setName(project.name)
    if (next !== project.name)
      mutate((d) => {
        const p = d.projects.find((x) => x.id === project.id)
        if (p) p.name = next
      })
  }
  // Without pages inside pages, the trail goes back to the list of projects.
  const trail = nested ? trailOf(db, project.id) : [{ id: null, name: 'Projects' }]
  return (
    <div class="pd-head">
      <nav class="pd-trail" aria-label="Where this page is">
        {trail.map((t) => (
          <span key={t.id ?? 'top'} class="pd-trail-step">
            <button type="button" class="pd-trail-link" onClick={() => (t.id ? openProject(t.id) : (openProject(null), go(nested ? 'notes' : 'projects')))}>
              {t.name}
            </button>
            <Icon name="chevron_right" size={16} class="faint" />
          </span>
        ))}
        <span class="pd-trail-here" aria-current="page">
          {project.name}
        </span>
      </nav>
      <h1 class="pd-project-title">
        <span class="sr-only">{project.name}</span>
        <button type="button" class="sq-icon pd-project-icon" style={iconTile(project)} aria-label="Icon and color" title="Icon and color" onClick={() => editProject(project.id)}>
          <ProjectIcon icon={project.icon ?? (project.shareId ? 'group' : 'tag')} size={22} />
        </button>
        <input
          ref={nameInput}
          class="pd-project-name-input"
          value={name}
          aria-label="Project name"
          placeholder="Untitled"
          maxLength={80}
          onInput={(e) => setName(e.currentTarget.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              setName(project.name)
              e.currentTarget.blur()
            }
          }}
        />
      </h1>
    </div>
  )
}

/** A project page's buttons beside the app's ⋯ menu: Page or Board. */
export function ProjectActions({ project }: { project: Project }) {
  const { mutate } = useStore()
  const view = project.view ?? 'page'
  const setView = (v: ProjectView) =>
    mutate((d) => {
      const p = d.projects.find((x) => x.id === project.id)
      if (!p) return
      if (v === 'board') p.view = 'board'
      else delete p.view
    })
  return (
    <>
      <span class="seg pd-view-seg" role="radiogroup" aria-label="View">
        {(['page', 'board'] as ProjectView[]).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={view === v} class={view === v ? 'on' : ''} title={v === 'page' ? 'Page' : 'Board: headings as columns'} onClick={() => setView(v)}>
            <Icon name={v === 'page' ? 'article' : 'view_kanban'} size={17} />
            <span class="pd-view-label">{v === 'page' ? 'Page' : 'Board'}</span>
          </button>
        ))}
      </span>
    </>
  )
}

/** A project page's own options, at the top of the app's ⋯ menu while it's open. */
export function ProjectMenuItems({ project, close }: { project: Project; close: () => void }) {
  const { db, mutate, editProject, toast, openProject, go } = useStore()
  const nested = true
  const holds = nested && canHoldPages(db, project.id)
  const targets = nested ? moveTargets(db, project.id) : []
  // Pages hold lines, not tasks: older tasks here (or ones filed here) can become to-dos.
  const taskCount = db.tasks.filter((t) => t.projectId === project.id && !t.trashedAt).length
  return (
    <>
      <MenuItem icon="edit" label="Icon, color and name" onClick={() => (close(), editProject(project.id))} />
      {holds && (
        <MenuItem
          icon="note_stack_add"
          label="New page inside"
          onClick={() => {
            close()
            const id = newId()
            mutate((d) => void addPage(d, project.id, id))
            openProject(id, true)
          }}
        />
      )}
      {targets.map((t) => (
        <MenuItem
          key={t.id ?? 'notes'}
          icon="drive_file_move"
          label={`Move to ${t.name}`}
          onClick={() => {
            close()
            mutate((d) => void movePage(d, project.id, t.id))
            toast(`Moved to ${t.name}`)
          }}
        />
      ))}
      {taskCount > 0 && (
        <MenuItem
          icon="check_box"
          label={`Turn its ${taskCount === 1 ? 'task' : `${taskCount} tasks`} into to-dos`}
          onClick={() => {
            close()
            mutate((d) => void tasksToTodos(d, project.id))
            toast(`${taskCount === 1 ? 'Its task is' : `Its ${taskCount} tasks are`} to-dos on the page now`)
          }}
        />
      )}
      <MenuItem
        icon="delete"
        label={nested ? 'Move page to trash' : 'Move project to trash'}
        hint={canTrash(project) ? undefined : 'stop sharing first'}
        disabled={!canTrash(project)}
        danger
        onClick={() => {
          close()
          const up = project.parentId
          const lines = up ? (db.projects.find((p) => p.id === up)?.blocks ?? []) : (db.pages[0]?.blocks ?? [])
          const at = lines.findIndex((b) => b.type === 'page' && b.pageId === project.id)
          mutate((d) => void trashPage(d, project.id, new Date().toISOString()))
          // Back to the page it was inside (or Notes, or the list of projects).
          if (nested && up) openProject(up)
          else {
            openProject(null)
            if (nested) go('notes')
          }
          toast(`${project.name || 'Untitled'} moved to the trash`, () => mutate((d) => void restorePage(d, project.id, at < 0 ? undefined : at)))
        }}
      />
    </>
  )
}

/**
 * A project as a page, like Notes: its name as the title (ProjectHead, in the app's
 * heading), then headings, text and to-dos. A to-do is a checkbox on the page; older
 * tasks here stay in step with their lines (ops.ts: projectBlocks, saveProjectPage). The
 * page can also show as a board, its headings as columns.
 */
function ProjectPage({ project }: { project: Project }) {
  const { db, mutate, complete, toast, openProject, noteBlock, noteAt } = useStore()
  const nested = true
  const holds = nested && canHoldPages(db, project.id)
  const subPages = nested ? childPages(db, project.id) : []
  const showDone = db.settings.showDone
  const blocks = useMemo(() => projectBlocks(db, project.id, showDone), [db.projects, db.tasks, project.id, showDone])
  const view = project.view ?? 'page'
  const source: PageSource = {
    id: project.id,
    blocks,
    label: project.name,
    projectId: project.id,
    canHoldPages: holds,
    makePage: (id) => mutate((d) => void addPage(d, project.id, id)),
    canNest: (id, into) => nested && canNest(db, id, into),
    nestPage: (id, into) => nestPage({ db, mutate, toast }, id, into),
    copyPage: (id) => duplicatePage({ db, mutate, toast }, id),
    save: (lines, had) => {
      const now = new Date()
      let gone: { id: string; name: string; at: number }[] = []
      mutate((d) => {
        // What the page shows right now (not what this render had: the editor may be a step ahead).
        const shown = projectBlocks(d, project.id, true)
        saveProjectPage(d, project.id, lines, had, now)
        // A page line deleted: its page goes to the trash (and comes back with the line).
        gone = syncPageLines(d, project.id, shown, lines, now.toISOString())
      })
      pagesTrashed({ mutate, toast }, project.id, gone)
    },
    toggle: (line) => {
      // A to-do that's a task ticks its task; one that isn't just ticks on the page.
      if (line.taskId) return complete(line.taskId)
      mutate((d) => {
        const p = d.projects.find((x) => x.id === project.id)
        if (!p) return
        p.blocks = blocks.map((b) => (b.id === line.id ? { ...b, checked: !b.checked || undefined } : b)).map(({ checked, ...b }) => (checked ? { ...b, checked } : b))
      })
    },
  }
  return (
    <div class={`pd-project-page${view === 'board' ? ' board' : ''}`}>
      {view === 'board' && subPages.length > 0 && (
        <nav class="pd-subpages" aria-label="Pages inside">
          {subPages.map((p) => (
            <button key={p.id} type="button" class="pd-subpage" onClick={() => openProject(p.id)}>
              <span class="sq-icon small" style={iconTile(p)}>
                <ProjectIcon icon={p.icon ?? 'description'} size={14} />
              </span>
              {p.name}
            </button>
          ))}
        </nav>
      )}
      {view === 'board' ? (
        <ProjectBoard source={source} />
      ) : (
        <div class="pd-notebook">
          <PageView key={project.id} page={source} focusBlock={noteBlock && blocks.some((b) => b.id === noteBlock) ? noteBlock : null} focusAt={noteAt} />
        </div>
      )}
    </div>
  )
}

/** The project page open right now, if Projects is showing one as a page (not the Inbox). */
export const openProjectPage = (store: Pick<Store, 'db' | 'page' | 'project'>, pages: boolean) => {
  if (!pages || store.page !== 'projects' || !store.project) return undefined
  const p = findProject(store.db, store.project)
  return p && !p.system && !inTrash(store.db, p) ? p : undefined
}

/** A new project at the end of the list, opened; with no name, its title waits for one. */
export function newProject(store: Pick<Store, 'mutate' | 'openProject'>, name = '') {
  const id = newId()
  const colors = Object.keys(PROJECT_COLORS) as Project['color'][]
  store.mutate((d) => {
    const order = Math.max(0, ...d.projects.map((p) => p.order)) + 1
    d.projects.push({ id, name: name.trim().slice(0, 80) || 'Untitled', color: colors[d.projects.length % colors.length], order, clear: true, blocks: [{ id: `${id}-start`, type: 'p', text: '' }] })
  })
  if (!name.trim()) freshProject = id
  store.openProject(id)
}

/**
 * The Projects page: like a notes page whose lines can only be projects. Each is its
 * icon and name, one level deep (a project's page can't hold projects). The + button
 * (the app's, bottom right, as in every app) makes one and opens it; so does the line at the end, by typing a name, or
 * "/" for its menu.
 */
function ProjectsRoot() {
  const store = useStore()
  const { db, openProject } = store
  const projects = userProjects(db)
  const make = (name = '') => newProject(store, name)
  return (
    <div class="pd-proot">
      <ul class="pd-proot-list" aria-label="Projects">
        {projects.map((p) => (
          <li key={p.id}>
            <button type="button" class="pd-proot-row" onClick={() => openProject(p.id)}>
              <span class="sq-icon small" style={iconTile(p)}>
                <ProjectIcon icon={p.icon ?? (p.shareId ? 'group' : 'tag')} size={16} />
              </span>
              <span class="pd-proot-name">{p.name}</span>
              {p.shareId && (
                <span class="pd-proot-shared" title="Shared">
                  <Icon name="group" size={16} />
                  <span class="sr-only">Shared</span>
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <NewProjectLine onMake={make} empty={!projects.length} />
    </div>
  )
}

/** The Projects page's last line: type a name and Enter for a project, or "/" for the menu. */
function NewProjectLine({ onMake, empty }: { onMake: (name?: string) => void; empty: boolean }) {
  const [v, setV] = useState('')
  const slash = v.startsWith('/')
  const query = v.slice(1).toLowerCase()
  const fits = slash && (!query || 'project page'.includes(query) || 'new project'.includes(query))
  const go = () => {
    if (slash) {
      if (!fits) return
      setV('')
      return onMake()
    }
    if (!v.trim()) return
    setV('')
    onMake(v)
  }
  return (
    <div class="pd-proot-new">
      <Icon name="add" size={18} class="faint" />
      <input
        value={v}
        aria-label="New project"
        placeholder={empty ? 'Name your first project, or type / for options' : 'New project: type a name, or / for options'}
        maxLength={80}
        enterKeyHint="go"
        onInput={(e) => setV(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            go()
          }
          if (e.key === 'Escape') setV('')
        }}
      />
      {slash && (
        <div class="menu-pop left pd-slash pd-proot-slash" role="listbox" aria-label="Add">
          {fits ? (
            <button type="button" role="option" aria-selected="true" class="menu-item on" onMouseDown={(e) => e.preventDefault()} onClick={go}>
              <Icon name="note_stack_add" size={18} />
              <span>Project page</span>
              <span class="menu-hint">↵</span>
            </button>
          ) : (
            <div class="menu-item faint">Nothing matches</div>
          )}
        </div>
      )}
    </div>
  )
}

/** Projects: the list of them, or one open. */
export function Projects() {
  const { db, mutate, project, editProject } = useStore()
  const open = project ? findProject(db, project) : undefined
  const live = openTasks(db)
  const pages = true

  // A link to a page in the trash: say so, and offer it back.
  if (open && !open.system && inTrash(db, open)) return <TrashedPage project={open} />
  if (open && pages && !open.system) return <ProjectPage key={open.id} project={open} />

  if (open) {
    const tasks = sortTasks(live.filter((t) => t.projectId === open.id))
    const secs = open.system ? [] : (open.sections ?? [])
    const done = doneForView(db, `project:${open.id}`)
    return (
      <div class="stack">
        <div class="pd-project-head">
          <span class="pd-project-name">
            <span class="sq-icon small" style={iconTile(open)}>
              <ProjectIcon icon={open.system ? 'inbox' : (open.icon ?? 'tag')} size={16} />
            </span>
            <span class="ellipsis">{open.name}</span>
          </span>
          {!open.system && (
            <span class="pd-project-actions">
              <button type="button" class="link" onClick={() => editProject(open.id)}>
                Edit
              </button>
            </span>
          )}
        </div>
        <div class="layout two">
          <div class="col stack">
            <Composer projectId={open.id} />
            {secs.length ? (
              <>
                <TaskList tasks={tasks.filter((t) => !t.sectionId)} showProject={false} reorder={open.id} section="" empty={tasks.length ? 'Drag tasks here, or into a section.' : 'Nothing here yet.'} />
                {secs.map((sec, i) => (
                  <SectionBlock key={sec.id} projectId={open.id} section={sec} first={i === 0} last={i === secs.length - 1} tasks={tasks.filter((t) => t.sectionId === sec.id)} />
                ))}
              </>
            ) : (
              <TaskList tasks={tasks} showProject={false} reorder={open.id} empty="Nothing here yet." />
            )}
            {!open.system && (
              <button type="button" class="pd-add-section" onClick={() => {
                  const id = newId()
                  freshSection = id
                  mutate((d) => addSection(d, open.id, id))
                }}
              >
                <Icon name="add" size={18} />
                Add section
              </button>
            )}
            <DoneFold tasks={done} showProject={false} />
          </div>
        </div>
      </div>
    )
  }

  // The Inbox isn't a project: it's its own page.
  return <ProjectsRoot />
}

/** A page opened while it's in the trash (an old link, Back): what it is, and a way back. */
function TrashedPage({ project }: { project: Project }) {
  const { db, mutate, toast, openProject } = useStore()
  const holder = project.trashedAt ? project : db.projects.find((p) => p.id === project.parentId)
  return (
    <section class="panel pd-trashed-page">
      <Icon name="delete" size={22} class="faint" />
      <span>
        <strong>{project.name || 'Untitled'}</strong> is in the trash{holder && holder.id !== project.id ? `, inside ${holder.name || 'Untitled'}` : ''}.
      </span>
      {holder && (
        <Button
          variant="secondary"
          size="sm"
          icon="restore_from_trash"
          onClick={() => {
            mutate((d) => void restorePage(d, holder.id))
            toast(`${holder.name || 'Untitled'} restored`)
            openProject(project.id)
          }}
        >
          Restore
        </Button>
      )}
    </section>
  )
}

/** Trash: cleaned-up and deleted tasks, until the auto-delete takes them. */
export function Trash() {
  const { db, mutate, restore, toast, editTask } = useStore()
  // A page's tasks go to the trash with it, and come back with it: shown with the page, not on their own.
  const pagesOut = trashedPages(db)
  const withPage = (t: Task) => pagesOut.some((p) => p.id === t.projectId && p.trashedAt === t.trashedAt)
  const tasks = trashedTasks(db).filter((t) => !withPage(t))
  const hours = db.settings.autoFlushHours
  return (
    <div class="layout two">
      <div class="col stack">
        <section class="panel pd-trash-note">
          <span class="muted small">
            {hours ? `Deleted pages, and cleaned-up and deleted appointments, stay here for ${hours >= 168 ? `${hours / 24} days` : `${hours} hours`}, then they’re gone for good.` : 'Deleted pages, and cleaned-up and deleted appointments, stay here until you empty the trash.'}
          </span>
          {tasks.length + pagesOut.length > 0 && (
            <button
              type="button"
              class="link strong pd-empty-trash"
              onClick={() => {
                const n = tasks.length + pagesOut.length
                if (!confirm(`Delete ${n} thing${n === 1 ? '' : 's'} in the trash for good?`)) return
                mutate((d) => {
                  purgePages(d, trashedPages(d).map((p) => p.id))
                  d.tasks = d.tasks.filter((t) => !t.trashedAt)
                })
                toast('Trash emptied.')
              }}
            >
              Empty the trash
            </button>
          )}
        </section>
      </div>
      <div class="col stack">
        {pagesOut.length > 0 && (
          <div class="list">
            {pagesOut.map((p) => {
              const left = hours > 0 ? Date.parse(p.trashedAt!) + hours * 3_600_000 - Date.now() : null
              const inside = db.projects.filter((x) => x.parentId === p.id).length
              return (
                <div key={p.id} class="lrow">
                  <span class="lrow-body">
                    <span class="sq-icon small" style={iconTile(p)}>
                      <ProjectIcon icon={p.icon ?? 'description'} size={16} />
                    </span>
                    <span class="lrow-main">
                      <span class="lrow-title ellipsis">{p.name || 'Untitled'}</span>
                      <span class="lrow-sub faint">
                        Page{inside ? ` · ${inside} page${inside === 1 ? '' : 's'} inside` : ''} · deleted {timeAgo(p.trashedAt!)}
                        {left !== null && ` · gone ${formatCountdown(left)}`}
                      </span>
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="restore_from_trash"
                      onClick={() => {
                        mutate((d) => void restorePage(d, p.id))
                        toast(`${p.name || 'Untitled'} restored`)
                      }}
                    >
                      Restore
                    </Button>
                  </span>
                </div>
              )
            })}
          </div>
        )}
        <div class="list">
          {tasks.map((t) => {
            const left = msUntilFlush(t, hours)
            return (
              <div key={t.id} class="lrow">
                <span class="lrow-body">
                  <button type="button" class="lrow-main as-button" onClick={() => editTask({ id: t.id })}>
                    <span class={`lrow-title ellipsis${t.completedAt ? ' pd-done' : ''}`}>{t.content}</span>
                    <span class="lrow-sub faint">
                      {t.completedAt ? 'Done' : 'Deleted'} {timeAgo(t.trashedAt!)}
                      {left !== null && ` · gone ${formatCountdown(left)}`}
                    </span>
                  </button>
                  <Button variant="secondary" size="sm" icon="restore_from_trash" onClick={() => restore(t.id)}>
                    Restore
                  </Button>
                </span>
              </div>
            )
          })}
          {!tasks.length && !pagesOut.length && <div class="empty">The trash is empty.</div>}
        </div>
      </div>
    </div>
  )
}
