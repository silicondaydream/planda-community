import type { Db, Project, Task, ViewId } from './model'
import { addDays, daysFromToday, todayISO } from './dates'

/** Pure read helpers shared by every view. */

/** Not in the trash: open and crossed-off tasks. */
export function activeTasks(db: Db): Task[] {
  return db.tasks.filter((t) => !t.trashedAt)
}

/** Still to do. */
export function openTasks(db: Db): Task[] {
  return db.tasks.filter((t) => !t.trashedAt && !t.completedAt)
}

/** Crossed off and waiting for the clean-up, newest first. */
export function crossedTasks(db: Db): Task[] {
  return db.tasks
    .filter((t) => !t.trashedAt && t.completedAt)
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
}

/** What a view showed before it was crossed off, for its Done fold. */
export function doneForView(db: Db, view: ViewId): Task[] {
  const today = todayISO()
  const done = crossedTasks(db)
  switch (view) {
    case 'today':
      return done.filter((t) => (t.due !== null && t.due <= today) || t.completedAt?.slice(0, 10) === today)
    case 'upcoming':
      return done.filter((t) => t.due !== null && t.due >= today && t.due <= addDays(today, 6))
    case 'inbox':
      return done.filter((t) => t.projectId === 'inbox')
    default: {
      const id = projectId(view)
      return id ? done.filter((t) => t.projectId === id) : []
    }
  }
}

export function trashedTasks(db: Db): Task[] {
  return db.tasks
    .filter((t) => t.trashedAt)
    .sort((a, b) => (b.trashedAt ?? '').localeCompare(a.trashedAt ?? ''))
}

/** Manual drag order wins; priority breaks ties so urgent work floats up. */
export function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => a.order - b.order || a.priority - b.priority)
}

/** Date-led views ignore manual order — the date is the organizing idea. */
export function sortByDue(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) =>
      (a.due ?? '9999').localeCompare(b.due ?? '9999') ||
      // On a day: what's all day first, then by the clock.
      (a.time ?? '').localeCompare(b.time ?? '') ||
      a.priority - b.priority ||
      a.order - b.order,
  )
}

export function projectId(view: ViewId): string | null {
  return view.startsWith('project:') ? view.slice('project:'.length) : null
}

export function findProject(db: Db, id: string): Project | undefined {
  return db.projects.find((p) => p.id === id)
}

export function userProjects(db: Db): Project[] {
  // Not those in the trash (pages.ts: inTrash), nor pages inside one that is.
  return db.projects.filter((p) => p.id !== 'inbox' && !p.trashedAt && !(p.parentId && db.projects.find((x) => x.id === p.parentId)?.trashedAt)).sort((a, b) => a.order - b.order)
}

export function tasksForView(db: Db, view: ViewId): Task[] {
  const live = openTasks(db)
  const today = todayISO()

  switch (view) {
    case 'today':
      // Overdue counts as today's problem, which is how Todoist frames it.
      return sortByDue(live.filter((t) => t.due !== null && t.due <= today))
    case 'upcoming': {
      const horizon = addDays(today, 6)
      return sortByDue(live.filter((t) => t.due !== null && t.due >= today && t.due <= horizon))
    }
    case 'inbox':
      return sortTasks(live.filter((t) => t.projectId === 'inbox'))
    case 'trash':
      return trashedTasks(db)
    default: {
      const id = projectId(view)
      return id ? sortTasks(live.filter((t) => t.projectId === id)) : []
    }
  }
}

/** Groups Upcoming into day buckets, with anything overdue pulled to the front. */
export function groupByDay(tasks: Task[]): Array<{ iso: string; tasks: Task[] }> {
  const groups = new Map<string, Task[]>()
  for (const task of tasks) {
    if (!task.due) continue
    const bucket = groups.get(task.due) ?? []
    bucket.push(task)
    groups.set(task.due, bucket)
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([iso, list]) => ({ iso, tasks: list }))
}

export function splitOverdue(tasks: Task[]): { overdue: Task[]; rest: Task[] } {
  const overdue: Task[] = []
  const rest: Task[] = []
  for (const task of tasks) {
    if (task.due && daysFromToday(task.due) < 0) overdue.push(task)
    else rest.push(task)
  }
  return { overdue, rest }
}

export function viewCounts(db: Db): Record<string, number> {
  const live = openTasks(db)
  const today = todayISO()
  const horizon = addDays(today, 6)

  const counts: Record<string, number> = {
    today: live.filter((t) => t.due !== null && t.due <= today).length,
    upcoming: live.filter((t) => t.due !== null && t.due >= today && t.due <= horizon).length,
    inbox: live.filter((t) => t.projectId === 'inbox').length,
    trash: db.tasks.filter((t) => t.trashedAt).length,
  }
  for (const project of db.projects) {
    counts[`project:${project.id}`] = live.filter((t) => t.projectId === project.id).length
  }
  return counts
}

export function searchTasks(db: Db, query: string): Task[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  return openTasks(db)
    .filter(
      (t) =>
        t.content.toLowerCase().includes(needle) ||
        t.description.toLowerCase().includes(needle) ||
        (t.place ?? '').toLowerCase().includes(needle),
    )
    .slice(0, 50)
}
