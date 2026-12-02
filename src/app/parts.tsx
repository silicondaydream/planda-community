import { useEffect, useRef, useState } from 'preact/hooks'
import { useDragSort } from '../shared/drag'
import { Menu, MenuItem, MenuSep } from '../shared/Menu'
import { openPicker, Group, Icon, Row, Seg, SelectField, Sheet, TextField } from '../shared/ui'
import { addDays, formatCountdown, formatDue, formatTimeRange, fromISODate, longDate, timeAgo, todayISO } from './dates'
import { msUntilFlush } from './flush'
import { iconTile, PRIORITY_META, PROJECT_COLORS, PROJECT_ICONS, REPEATS, makeRepeat, newId, repeatLabel, repeatParts, type Priority, type Project, type ProjectColor, type Repeat, type RepeatUnit, type Task } from './model'
import { moveTask, toggleSubtask } from './ops'
import { childPages, restorePage, trashPage, sharedRoot } from './pages'
import { parseQuickAdd } from './quickadd'
import { findProject, userProjects } from './selectors'
import { useStore } from './store'
import { EMOJIS, firstEmoji, isEmoji } from './emoji'

/* ---------- a task in a list ---------- */

/** The round (or square) check, in the task's priority color. */
export function Check({ task, onToggle }: { task: Task; onToggle: () => void }) {
  const done = Boolean(task.completedAt)
  return (
    <button
      type="button"
      class={`pd-check p${task.priority}${done ? ' done' : ''}`}
      style={`--pri:${PRIORITY_META[task.priority].color}`}
      role="checkbox"
      aria-checked={done}
      aria-label={`${done ? 'Not done' : 'Done'}: “${task.content}”`}
      title={done ? 'Not done after all' : 'Done (x)'}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
    >
      <Icon name="check" size={15} />
    </button>
  )
}

/** Which tasks have their checklist open, for as long as the tab is open. */
const openChecklists = new Set<string>()

export function TaskRow({ task, showProject = true, grip }: { task: Task; showProject?: boolean; grip?: Record<string, unknown> }) {
  const { db, mutate, complete, editTask, focused, setFocused } = useStore()
  const [expanded, setExpanded] = useState(() => openChecklists.has(task.id))
  const toggleList = () => {
    if (expanded) openChecklists.delete(task.id)
    else openChecklists.add(task.id)
    setExpanded(!expanded)
  }
  const project = findProject(db, task.projectId)
  const due = task.due ? formatDue(task.due) : null
  const done = Boolean(task.completedAt)
  const subs = task.subtasks ?? []
  const subsDone = subs.filter((s) => s.done).length
  const showList = expanded && subs.length > 0
  return (
    <>
    <div
      class={`lrow pd-task${done ? ' crossed' : ''}${focused === task.id ? ' focused' : ''}${showList ? ' has-list' : ''}`}
      data-task={task.id}
      data-drag-id={grip ? task.id : undefined}
      tabIndex={-1}
      onFocus={() => setFocused(task.id)}
    >
      {grip && (
        <span class="pd-grip" {...grip}>
          <Icon name="drag_indicator" size={18} />
        </span>
      )}
      <Check task={task} onToggle={() => complete(task.id)} />
      <button type="button" class="lrow-body as-button pd-task-body" onClick={() => editTask({ id: task.id })}>
        <span class="lrow-main">
          <span class="pd-task-title">{task.content}</span>
          {task.description && <span class="lrow-sub faint pd-desc">{task.description}</span>}
          {(due || task.time || task.place || task.repeat || task.noteRef || (showProject && project && project.id !== 'inbox')) && (
            <span class="pd-meta">
              {due && (
                <span class={`pd-due ${done ? '' : due.tone}`}>
                  <Icon name="event" size={14} />
                  {due.label}
                </span>
              )}
              {task.time && (
                <span class="pd-meta-item pd-time">
                  <Icon name="schedule" size={14} />
                  {formatTimeRange(task.time, task.end)}
                </span>
              )}
              {task.place && (
                <span class="pd-meta-item pd-place">
                  <Icon name="location_on" size={14} />
                  <span class="ellipsis">{task.place}</span>
                </span>
              )}
              {task.repeat && (
                <span class="pd-meta-item" title={repeatLabel(task.repeat)}>
                  <Icon name="repeat" size={14} />
                </span>
              )}
              {task.noteRef && (
                <span class="pd-meta-item" title="From a note">
                  <Icon name="sticky_note_2" size={14} />
                </span>
              )}
              {showProject && project && project.id !== 'inbox' && (
                <span class="pd-project">
                  <span class="dot" style={{ background: PROJECT_COLORS[project.color] }} />
                  {project.name}
                  {project.shareId && <Icon name="group" size={13} />}
                </span>
              )}
            </span>
          )}
        </span>
      </button>
      {subs.length > 0 && (
        <button
          type="button"
          class={`pd-subs-toggle${subsDone === subs.length ? ' all' : ''}`}
          aria-expanded={showList}
          title={showList ? 'Hide the checklist' : 'Show the checklist'}
          onClick={toggleList}
        >
          <Icon name="checklist" size={15} />
          {/* Named by what it shows: "2/5", read as "2/5 checklist done". */}
          {subsDone}/{subs.length}
          <span class="sr-only"> checklist done</span>
          <Icon name="expand_more" size={16} class="pd-subs-chev" />
        </button>
      )}
    </div>
    {showList && (
      <ul class="pd-subs-inline" aria-label={`Checklist for “${task.content}”`}>
        {subs.map((s) => (
          <li key={s.id} class={s.done ? 'done' : ''}>
            <button
              type="button"
              class={`pd-check p4 small${s.done ? ' done' : ''}`}
              role="checkbox"
              aria-checked={s.done}
              aria-label={s.text || 'Step'}
              onClick={() => mutate((d) => toggleSubtask(d, task.id, s.id))}
            >
              <Icon name="check" size={13} />
            </button>
            <span>{s.text}</span>
          </li>
        ))}
      </ul>
    )}
    </>
  )
}

/**
 * A list of tasks. `reorder` (a project's id) turns on drag to rearrange (and the
 * arrow keys on a focused grip).
 */
export function TaskList({
  tasks,
  showProject,
  empty,
  reorder,
  section,
}: {
  tasks: Task[]
  showProject?: boolean
  empty?: string
  reorder?: string
  /** In a project with sections: which one this list is ('' for the top). Tasks can be dragged between them. */
  section?: string
}) {
  const { mutate } = useStore()
  const grip = useDragSort({
    enabled: Boolean(reorder),
    // Dropped into a list: that list's section ('' is the top of the project).
    onDrop: (id, at) => reorder && mutate((d) => moveTask(d, id, reorder, at.before, section === undefined ? undefined : at.section || null)),
    onStep: (id, by) => {
      if (!reorder) return
      const i = tasks.findIndex((t) => t.id === id)
      const target = tasks[i + by]
      if (!target) return
      const before = by < 0 ? target.id : (tasks[i + 2]?.id ?? null)
      mutate((d) => moveTask(d, id, reorder, before))
    },
  })
  return (
    <div class="list pd-list" data-drop-section={reorder ? (section ?? '') : undefined}>
      {tasks.map((t) => (
        <TaskRow key={t.id} task={t} showProject={showProject} grip={reorder ? grip(t.id) : undefined} />
      ))}
      {!tasks.length && empty && <div class="empty">{empty}</div>}
    </div>
  )
}

/**
 * Crossed-off tasks at the bottom of a list, until the clean-up moves them to the
 * trash (by hand here, or at 1 am).
 */
export function DoneFold({ tasks, showProject }: { tasks: Task[]; showProject?: boolean }) {
  const { db, cleanUp } = useStore()
  const [open, setOpen] = useState(true)
  if (!tasks.length || !db.settings.showDone) return null
  return (
    <section class={`pd-done-fold${open ? ' open' : ''}`}>
      <div class="pd-done-head">
        <button type="button" class="pd-done-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="chevron_right" size={18} />
          Done <span class="pd-done-count">{tasks.length}</span>
        </button>
        <button type="button" class="pd-cleanup" onClick={() => cleanUp(tasks.map((t) => t.id))} title="Move these to the trash (Shift+C)">
          <Icon name="mop" size={16} />
          Clean up
        </button>
      </div>
      {open && (
        <div class="list pd-list">
          {tasks.map((t) => (
            <TaskRow key={t.id} task={t} showProject={showProject} />
          ))}
        </div>
      )}
    </section>
  )
}

/* ---------- the composer: the one place to add a task ---------- */

const DATE_CHOICES = (today: string) => [
  { id: 'today', label: 'Today', icon: 'today', due: today },
  { id: 'tomorrow', label: 'Tomorrow', icon: 'wb_sunny', due: addDays(today, 1) },
  { id: 'weekend', label: 'This weekend', icon: 'weekend', due: nextSaturday(today) },
  { id: 'week', label: 'Next week', icon: 'date_range', due: addDays(today, 7) },
  { id: 'none', label: 'No date', icon: 'block', due: null },
]

function nextSaturday(today: string) {
  const d = fromISODate(today).getDay()
  return addDays(today, d === 6 ? 7 : 6 - d)
}

/**
 * Type a task and press Return. "Pay rent tomorrow p1 #home" sets the date, priority
 * and project as you type (shown as chips); the chips below set the same things with a
 * tap. `q` (or `n`) jumps here from anywhere.
 */
/**
 * Runs `fn` once the pointer that's down (if any) has come up and its click has landed.
 * The composer folds its options away when you leave it; doing that mid-click would
 * shift the list under the pointer, and the click would miss what you tapped.
 */
let pointerIsDown = false
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (pointerIsDown = true), true)
  window.addEventListener('pointerup', () => setTimeout(() => (pointerIsDown = false)), true)
  window.addEventListener('pointercancel', () => (pointerIsDown = false), true)
}
function afterPointer(fn: () => void) {
  if (!pointerIsDown) return fn()
  window.addEventListener('pointerup', () => setTimeout(fn), { once: true, capture: true })
}

export function Composer({ projectId = 'inbox', due = null }: { projectId?: string; due?: string | null }) {
  const { db, addTask } = useStore()
  const today = todayISO()
  const [text, setText] = useState('')
  const [chosen, setChosen] = useState<{ due: string | null; priority: Priority; projectId: string; repeat?: Repeat; time?: string }>({ due, priority: 4, projectId })
  const [active, setActive] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => setChosen((c) => ({ ...c, due, projectId })), [due, projectId])

  const parsed = parseQuickAdd(text, [db.projects.find((p) => p.id === 'inbox')!, ...userProjects(db)])
  const eff = {
    due: parsed.due ?? chosen.due,
    priority: parsed.priority !== 4 ? parsed.priority : chosen.priority,
    projectId: parsed.projectId ?? chosen.projectId,
    repeat: parsed.repeat ?? chosen.repeat,
    time: parsed.time ?? chosen.time,
    end: parsed.time ? parsed.end : null,
  }
  const ready = parsed.content.trim().length > 0
  const project = findProject(db, eff.projectId)
  const projects = [db.projects.find((p) => p.id === 'inbox')!, ...userProjects(db)]

  const submit = () => {
    if (!ready) return
    addTask({ content: parsed.content.trim(), projectId: eff.projectId, due: eff.due, priority: eff.priority, ...(eff.repeat ? { repeat: eff.repeat } : {}), ...(eff.time ? { time: eff.time } : {}), ...(eff.time && eff.end ? { end: eff.end } : {}) })
    setText('')
    // Keep the project and date for the next one; the time, priority and repeat are per appointment.
    setChosen((c) => ({ ...c, priority: 4, repeat: undefined, time: undefined }))
  }

  const dueLabel = eff.due ? formatDue(eff.due).label : 'Date'
  const showOpts = active || text.length > 0

  return (
    <div class={`pd-composer${showOpts ? ' active' : ''}`} onFocusIn={() => setActive(true)} onFocusOut={(e) => {
        const box = e.currentTarget
        if (box.contains(e.relatedTarget as Node) || text) return
        afterPointer(() => !box.contains(document.activeElement) && setActive(false))
      }}
    >
      <div class="pd-composer-line">
        <span class="pd-composer-plus" aria-hidden="true">
          <Icon name="add" size={22} />
        </span>
        <input
          ref={input}
          id="pd-composer"
          type="text"
          value={text}
          placeholder="Add an appointment"
          aria-label="Add an appointment. Try: Dentist tomorrow 3pm"
          enterKeyHint="done"
          autoComplete="off"
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              submit()
            } else if (e.key === 'Escape') {
              if (text) setText('')
              else e.currentTarget.blur()
            }
          }}
        />
        {ready && (
          <button type="button" class="pd-composer-go" aria-label="Add appointment" onClick={submit}>
            <Icon name="arrow_upward" size={18} />
          </button>
        )}
      </div>
      {showOpts && (
        <div class="pd-composer-opts">
          <Menu label="Date" align="left" class={`pd-opt${eff.due ? ' set' : ''}`} face={<><Icon name="event" size={16} />{dueLabel}</>}>
            {(close) => (
              <>
                {DATE_CHOICES(today).map((c) => (
                  <MenuItem key={c.id} icon={c.icon} label={c.label} hint={c.due ? formatDue(c.due).label : undefined} on={eff.due === c.due} onClick={() => (setChosen((x) => ({ ...x, due: c.due })), close(), input.current?.focus())} />
                ))}
                <MenuSep />
                <label class="menu-item pd-pick-date">
                  <Icon name="calendar_month" size={18} />
                  <span class="menu-label">Pick a date</span>
                  <input type="date" value={eff.due ?? ''} onInput={(e) => (setChosen((x) => ({ ...x, due: e.currentTarget.value || null })), close())} />
                </label>
              </>
            )}
          </Menu>
          <Menu label="Time" align="left" class={`pd-opt${eff.time ? ' set' : ''}`} face={<><Icon name="schedule" size={16} />{eff.time ? formatTimeRange(eff.time, eff.end ?? undefined) : 'Time'}</>}>
            {(close) => (
              <>
                <label class="menu-item pd-pick-date">
                  <Icon name="schedule" size={18} />
                  <span class="menu-label">Pick a time</span>
                  <input type="time" value={eff.time ?? ''} onChange={(e) => (setChosen((x) => ({ ...x, time: e.currentTarget.value || undefined })), close())} />
                </label>
                <MenuItem icon="block" label="All day" on={!eff.time} onClick={() => (setChosen((x) => ({ ...x, time: undefined })), close(), input.current?.focus())} />
              </>
            )}
          </Menu>
          <Menu label="Priority" align="left" class={`pd-opt${eff.priority !== 4 ? ' set' : ''}`} face={<><Icon name="flag" size={16} fill={eff.priority !== 4} />{PRIORITY_META[eff.priority].short === 'P4' ? 'Priority' : PRIORITY_META[eff.priority].short}</>}>
            {(close) =>
              ([1, 2, 3, 4] as Priority[]).map((p) => (
                <MenuItem key={p} icon="flag" label={PRIORITY_META[p].label} hint={`p${p}`} on={eff.priority === p} onClick={() => (setChosen((x) => ({ ...x, priority: p })), close(), input.current?.focus())} />
              ))
            }
          </Menu>
          <Menu label="Project" align="left" class="pd-opt set" face={eff.projectId === 'inbox' ? <><Icon name="inbox" size={16} />Inbox</> : <><span class="dot" style={{ background: PROJECT_COLORS[project?.color ?? 'blue'] }} />{project?.name ?? 'Inbox'}</>}>
            {(close) =>
              projects.map((p) => (
                <MenuItem key={p.id} icon={p.id === 'inbox' ? 'inbox' : (p.icon ?? 'tag')} label={p.id === 'inbox' ? 'Inbox (no project)' : p.name} on={eff.projectId === p.id} onClick={() => (setChosen((x) => ({ ...x, projectId: p.id })), close(), input.current?.focus())} />
              ))
            }
          </Menu>
          <Menu label="Repeat" align="left" class={`pd-opt${eff.repeat ? ' set' : ''}`} face={<><Icon name="repeat" size={16} />{eff.repeat ? repeatLabel(eff.repeat) : 'Repeat'}</>}>
            {(close) => (
              <>
                {REPEATS.map((r) => (
                  <MenuItem key={r.id} icon="repeat" label={r.label} on={eff.repeat === r.id} onClick={() => (setChosen((x) => ({ ...x, repeat: r.id })), close(), input.current?.focus())} />
                ))}
                <MenuItem icon="block" label="Doesn’t repeat" on={!eff.repeat} onClick={() => (setChosen((x) => ({ ...x, repeat: undefined })), close(), input.current?.focus())} />
              </>
            )}
          </Menu>
          <span class="pd-composer-hint">Return to add · try “dentist tomorrow 3pm” or “standup every monday 9:30”</span>
        </div>
      )}
    </div>
  )
}

/* ---------- the task sheet ---------- */

const PRIORITIES: { id: string; label: string }[] = [1, 2, 3, 4].map((p) => ({ id: String(p), label: p === 4 ? 'None' : `P${p}` }))

export function TaskEditor({ target, onClose }: { target: { id: string } | { projectId?: string; due?: string | null }; onClose: () => void }) {
  const { db, mutate, addTask, restore, trash, openNote } = useStore()
  const existing = 'id' in target ? db.tasks.find((t) => t.id === target.id) : undefined
  const [t, setT] = useState(() =>
    existing
      ? { ...existing, subtasks: existing.subtasks ?? [] }
      : {
          content: '',
          description: '',
          projectId: ('projectId' in target && target.projectId) || 'inbox',
          due: ('due' in target ? target.due : null) ?? null,
          priority: 4 as Priority,
          repeat: undefined as Repeat | undefined,
          subtasks: [] as NonNullable<Task['subtasks']>,
          sectionId: undefined as string | undefined,
          time: undefined as string | undefined,
          end: undefined as string | undefined,
          place: undefined as string | undefined,
        },
  )
  const [newSub, setNewSub] = useState('')
  const set = <K extends keyof typeof t>(key: K, value: (typeof t)[K]) => setT((x) => ({ ...x, [key]: value }))
  const textRef = useRef<HTMLTextAreaElement>(null)
  const today = todayISO()

  useEffect(() => {
    // Grow the notes box with what's in it.
    const el = textRef.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = `${Math.min(240, el.scrollHeight)}px`
    }
  }, [t.description])

  if (existing?.trashedAt) {
    const left = msUntilFlush(existing, db.settings.autoFlushHours)
    return (
      <Sheet title="In the trash" onClose={onClose}>
        <div class="pd-trashed">
          <strong>{existing.content}</strong>
          <span class="muted small">
            {existing.completedAt ? 'Done' : 'Deleted'} {timeAgo(existing.trashedAt)}
            {left !== null && ` · gone for good ${formatCountdown(left)}`}
          </span>
        </div>
        <Group>
          <button type="button" class="frow link-row strong" onClick={() => (restore(existing.id), onClose())}>
            <span>Put it back</span>
            <Icon name="undo" size={20} />
          </button>
        </Group>
      </Sheet>
    )
  }

  const save = () => {
    const content = t.content.trim()
    if (!content) return
    const subtasks = t.subtasks.filter((s) => s.text.trim())
    // The time, when it ends (after it starts) and where: an appointment's.
    const when = {
      time: t.time || undefined,
      end: t.time && t.end && t.end > t.time ? t.end : undefined,
      place: t.place?.trim().slice(0, 200) || undefined,
    }
    if (existing) {
      mutate((d) => {
        const x = d.tasks.find((y) => y.id === existing.id)
        if (!x) return
        Object.assign(x, { content, description: t.description.trim(), projectId: t.projectId, due: t.due, priority: t.priority })
        if (t.repeat) x.repeat = t.repeat
        else delete x.repeat
        if (subtasks.length) x.subtasks = subtasks
        else delete x.subtasks
        if (t.sectionId) x.sectionId = t.sectionId
        else delete x.sectionId
        for (const k of ['time', 'end', 'place'] as const) {
          if (when[k]) x[k] = when[k]
          else delete x[k]
        }
      })
    } else {
      const id = addTask({ content, description: t.description.trim(), projectId: t.projectId, due: t.due, priority: t.priority, ...(t.repeat ? { repeat: t.repeat } : {}), ...(t.sectionId ? { sectionId: t.sectionId } : {}), ...(when.time ? { time: when.time } : {}), ...(when.end ? { end: when.end } : {}), ...(when.place ? { place: when.place } : {}) })
      if (subtasks.length)
        mutate((d) => {
          const x = d.tasks.find((y) => y.id === id)
          if (x) x.subtasks = subtasks
        })
    }
    onClose()
  }

  const projects = [db.projects.find((p) => p.id === 'inbox')!, ...userProjects(db)]
  const notePage = existing?.noteRef ? db.pages.find((p) => p.id === existing.noteRef!.pageId) : undefined

  return (
    <Sheet
      title={existing ? 'Appointment' : 'New appointment'}
      onClose={onClose}
      onSave={save}
      canSave={Boolean(t.content.trim())}
      onDelete={existing ? () => (trash(existing.id), onClose()) : undefined}
      deleteLabel="Move to trash"
      deleteConfirm="Move this appointment to the trash?"
    >
      <div
        class="pd-sheet"
        onKeyDown={(e) => {
          // ⌘/Ctrl+Return saves from anywhere in the sheet.
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            save()
          }
        }}
      >
        <Group>
          <TextField label="What" value={t.content} onChange={(v) => set('content', v)} placeholder="Required" autoFocus={!existing} />
          <label class="frow pd-notes">
            <textarea ref={textRef} rows={2} value={t.description} placeholder="Notes" onInput={(e) => set('description', e.currentTarget.value)} />
          </label>
        </Group>

        <div class="group-wrap">
          <div class="group-label">Checklist</div>
          <div class="group pd-subs">
            {t.subtasks.map((s, i) => (
              <div key={s.id} class="frow pd-sub">
                <button
                  type="button"
                  class={`pd-check p4 small${s.done ? ' done' : ''}`}
                  role="checkbox"
                  aria-checked={s.done}
                  aria-label={s.done ? 'Not done' : 'Done'}
                  onClick={() => set('subtasks', t.subtasks.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))}
                >
                  <Icon name="check" size={13} />
                </button>
                <input
                  type="text"
                  value={s.text}
                  class={s.done ? 'pd-sub-done' : ''}
                  aria-label="Checklist item"
                  onInput={(e) => set('subtasks', t.subtasks.map((x, j) => (j === i ? { ...x, text: e.currentTarget.value } : x)))}
                />
                <button type="button" class="pd-sub-x" aria-label="Remove" onClick={() => set('subtasks', t.subtasks.filter((_, j) => j !== i))}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            ))}
            <form
              class="frow pd-sub add"
              onSubmit={(e) => {
                e.preventDefault()
                if (!newSub.trim()) return
                set('subtasks', [...t.subtasks, { id: newId(), text: newSub.trim(), done: false }])
                setNewSub('')
              }}
            >
              <Icon name="add" size={18} class="faint" />
              <input type="text" value={newSub} placeholder="Add a step" aria-label="Add a checklist step" enterKeyHint="done" onInput={(e) => setNewSub(e.currentTarget.value)} />
            </form>
          </div>
        </div>

        <div class="group-wrap">
          <div class="group-label">When</div>
          <Seg
            value={t.due === today ? 'today' : t.due === addDays(today, 1) ? 'tomorrow' : t.due === addDays(today, 7) ? 'week' : t.due === null ? 'none' : ''}
            onChange={(v) => set('due', v === 'today' ? today : v === 'tomorrow' ? addDays(today, 1) : v === 'week' ? addDays(today, 7) : null)}
            options={[
              { id: 'today', label: 'Today' },
              { id: 'tomorrow', label: 'Tomorrow' },
              { id: 'week', label: 'Next week' },
              { id: 'none', label: 'None' },
            ]}
          />
        </div>
        <Group>
          <Row label="Date">
            <input type="date" value={t.due ?? ''} onClick={openPicker} onInput={(e) => set('due', e.currentTarget.value || null)} />
          </Row>
          <Row label="Time">
            <input type="time" value={t.time ?? ''} onClick={openPicker} onInput={(e) => set('time', e.currentTarget.value || undefined)} />
          </Row>
          {t.time && (
            <Row label="Ends">
              <input type="time" value={t.end ?? ''} min={t.time} onClick={openPicker} onInput={(e) => set('end', e.currentTarget.value || undefined)} />
            </Row>
          )}
          <TextField label="Where" value={t.place ?? ''} onChange={(v) => set('place', v)} placeholder="An address, a room, a link" />
          <SelectField
            label="Repeat"
            value={!t.repeat ? 'none' : REPEATS.some((r) => r.id === t.repeat) ? t.repeat : 'custom'}
            options={[{ id: 'none', label: 'Doesn’t repeat' }, ...REPEATS, { id: 'custom', label: t.repeat && !REPEATS.some((r) => r.id === t.repeat) ? repeatLabel(t.repeat) : 'Custom…' }]}
            onChange={(v) => set('repeat', v === 'none' ? undefined : v === 'custom' ? (t.repeat && !REPEATS.some((r) => r.id === t.repeat) ? t.repeat : makeRepeat(3, 'd', true)) : (v as Repeat))}
          />
          {t.repeat && !REPEATS.some((r) => r.id === t.repeat) && <CustomRepeat value={t.repeat} onChange={(r) => set('repeat', r)} />}
        </Group>
        {t.due && <p class="group-note pd-long-date">{longDate(t.due)}</p>}
        <div class="group-wrap">
          <div class="group-label">Priority</div>
          <Seg value={String(t.priority)} options={PRIORITIES} onChange={(v) => set('priority', Number(v) as Priority)} />
        </div>
        <Group>
          <SelectField label="Project" value={t.projectId} options={projects.map((p) => ({ id: p.id, label: p.id === 'inbox' ? 'None (Inbox)' : p.name }))} onChange={(v) => setT((x) => ({ ...x, projectId: v, sectionId: undefined }))} />
          {(findProject(db, t.projectId)?.sections?.length ?? 0) > 0 && (
            <SelectField
              label="Section"
              value={t.sectionId ?? ''}
              options={[{ id: '', label: 'None' }, ...findProject(db, t.projectId)!.sections!.map((x) => ({ id: x.id, label: x.name || 'Untitled section' }))]}
              onChange={(v) => setT((x) => ({ ...x, sectionId: v || undefined }))}
            />
          )}
        </Group>
        {notePage && (
          <Group>
            <button type="button" class="frow link-row" onClick={() => (onClose(), openNote(notePage.id, existing!.noteRef!.blockId))}>
              <span>
                From the note <strong>{notePage.emoji} {notePage.title || 'Untitled'}</strong>
              </span>
              <Icon name="sticky_note_2" size={20} />
            </button>
          </Group>
        )}
        <p class="group-note pd-sheet-hint">⌘/Ctrl + Return saves.</p>
      </div>
    </Sheet>
  )
}

/* ---------- the project sheet ---------- */

export function ProjectEditor({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { db, mutate, toast, openProject } = useStore()
  const existing = id ? findProject(db, id) : undefined
  const [p, setP] = useState<Project>(() => existing ?? { id: newId(), name: '', color: 'green', order: db.projects.length, clear: true })
  const [ownEmoji, setOwnEmoji] = useState('')
  const kids = childPages(db, p.id).length

  return (
    <Sheet
      title={existing ? 'Project' : 'New project'}
      onClose={onClose}
      onSave={() => {
        mutate((d) => {
          const clean = { ...p, name: p.name.trim() }
          const i = d.projects.findIndex((x) => x.id === p.id)
          if (i >= 0) d.projects[i] = { ...d.projects[i], name: clean.name, color: clean.color, icon: clean.icon, clear: clean.clear || undefined }
          else d.projects.push(clean)
        })
        if (!existing) openProject(p.id)
        onClose()
      }}
      canSave={Boolean(p.name.trim())}
      onDelete={
        existing && !existing.system && !existing.shareId
          ? () => {
              // To the trash, with the pages inside it and its tasks: restorable from there.
              mutate((d) => void trashPage(d, p.id, new Date().toISOString()))
              openProject(null)
              toast(`${p.name} moved to the trash`, () => mutate((d) => void restorePage(d, p.id)))
              onClose()
            }
          : undefined
      }
      deleteLabel="Move to trash"
      deleteConfirm={`Move ${p.name} to the trash?${kids ? ` The ${kids} page${kids === 1 ? '' : 's'} inside it go too.` : ''} You can restore it from the trash.`}
    >
      <Group>
        <TextField label="Name" value={p.name} onChange={(v) => setP((x) => ({ ...x, name: v }))} placeholder="Home, Work, Groceries…" autoFocus={!existing} />
      </Group>
      <div class="group-wrap">
        <div class="group-label">Color</div>
        <div class="pd-colors" role="radiogroup" aria-label="Color">
          {(Object.keys(PROJECT_COLORS) as ProjectColor[]).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={p.color === c}
              aria-label={c}
              class={`pd-color${p.color === c ? ' on' : ''}`}
              style={{ background: PROJECT_COLORS[c] }}
              onClick={() => setP((x) => ({ ...x, color: c }))}
            />
          ))}
        </div>
        {!existing?.system && (
          <div class="pd-tile-pick" role="radiogroup" aria-label="Icon background">
            {([false, true] as const).map((clear) => (
              <button key={String(clear)} type="button" role="radio" aria-checked={Boolean(p.clear) === clear} class={`pd-tile-opt${Boolean(p.clear) === clear ? ' on' : ''}`} onClick={() => setP((x) => ({ ...x, clear: clear || undefined }))}>
                <span class="sq-icon small" style={iconTile({ color: p.color, clear })}>
                  <ProjectIcon icon={p.icon ?? 'tag'} size={16} />
                </span>
                {clear ? 'Clear' : 'Filled'}
              </button>
            ))}
          </div>
        )}
      </div>
      {!existing?.system && (
        <div class="group-wrap">
          <div class="group-label">Icon</div>
          <div class="pd-icons" role="radiogroup" aria-label="Icon">
            {PROJECT_ICONS.map((name) => {
              const on = (p.icon ?? 'tag') === name
              return (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={name.replace(/_/g, ' ')}
                  class={`pd-icon-pick${on ? ' on' : ''}`}
                  style={on ? { background: PROJECT_COLORS[p.color] } : undefined}
                  onClick={() => setP((x) => ({ ...x, icon: name === 'tag' ? undefined : name }))}
                >
                  <Icon name={name} size={20} />
                </button>
              )
            })}
          </div>
          <div class="group-label">Or an emoji</div>
          <div class="pd-icons pd-icons-emoji" role="radiogroup" aria-label="Emoji">
            {(p.icon && isEmoji(p.icon) && !EMOJIS.includes(p.icon) ? [p.icon, ...EMOJIS] : EMOJIS).map((e) => {
              const on = p.icon === e
              return (
                <button
                  key={e}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={e}
                  class={`pd-icon-pick${on ? ' on' : ''}`}
                  style={on ? { background: PROJECT_COLORS[p.color] } : undefined}
                  onClick={() => setP((x) => ({ ...x, icon: e }))}
                >
                  <span class="pd-emoji">{e}</span>
                </button>
              )
            })}
          </div>
          <form
            class="pd-icon-own"
            onSubmit={(e) => {
              e.preventDefault()
              const emoji = firstEmoji(ownEmoji)
              if (!isEmoji(emoji)) {
                toast('That isn’t an emoji.')
                return
              }
              setP((x) => ({ ...x, icon: emoji }))
              setOwnEmoji('')
            }}
          >
            <input value={ownEmoji} placeholder="Or type any emoji" aria-label="Any emoji" maxLength={16} onInput={(e) => setOwnEmoji(e.currentTarget.value)} />
            <button type="submit">Use</button>
          </form>
        </div>
      )}
    </Sheet>
  )
}

/** Every n days, weeks or months: from the due date, or from the day it's done. */
function CustomRepeat({ value, onChange }: { value: Repeat; onChange: (r: Repeat) => void }) {
  const parts = repeatParts(value)
  const unit = parts.unit === 'weekdays' ? 'd' : parts.unit
  return (
    <div class="frow pd-repeat-custom">
      <span>Every</span>
      <input
        type="number"
        min={1}
        max={999}
        inputMode="numeric"
        aria-label="How many"
        value={parts.n}
        onInput={(e) => {
          const n = Number(e.currentTarget.value)
          if (n >= 1) onChange(makeRepeat(n, unit, parts.after))
        }}
      />
      <select aria-label="Days, weeks or months" value={unit} onChange={(e) => onChange(makeRepeat(parts.n, e.currentTarget.value as RepeatUnit, parts.after))}>
        <option value="d">{parts.n === 1 ? 'day' : 'days'}</option>
        <option value="w">{parts.n === 1 ? 'week' : 'weeks'}</option>
        <option value="m">{parts.n === 1 ? 'month' : 'months'}</option>
      </select>
      <select aria-label="Counted from" value={parts.after ? 'after' : 'due'} onChange={(e) => onChange(makeRepeat(parts.n, unit, e.currentTarget.value === 'after'))}>
        <option value="due">from the due date</option>
        <option value="after">after it’s done</option>
      </select>
    </div>
  )
}

/** A project's icon: an icon by name, or its emoji. */
export function ProjectIcon({ icon, size }: { icon: string; size: number }) {
  return isEmoji(icon) ? (
    <span class="pd-emoji" aria-hidden="true" style={{ fontSize: `${Math.round(size * 0.9)}px` }}>
      {icon}
    </span>
  ) : (
    <Icon name={icon} size={size} />
  )
}
