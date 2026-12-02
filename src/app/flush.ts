import type { Task } from './model'

/**
 * The auto-flush policy, kept as pure functions so the countdown shown on each
 * trash row and the actual deletion can never disagree.
 */

export function isTrashed(task: Task): boolean {
  return task.trashedAt !== null
}

/** Milliseconds until a trashed task is auto-deleted. null = never (policy off). */
export function msUntilFlush(task: Task, autoFlushHours: number, now = Date.now()): number | null {
  if (!task.trashedAt || autoFlushHours <= 0) return null
  const expiresAt = new Date(task.trashedAt).getTime() + autoFlushHours * 3_600_000
  return expiresAt - now
}

export function expiredTrashIds(tasks: Task[], autoFlushHours: number, now = Date.now()): string[] {
  if (autoFlushHours <= 0) return []
  return tasks
    .filter((t) => {
      const remaining = msUntilFlush(t, autoFlushHours, now)
      return remaining !== null && remaining <= 0
    })
    .map((t) => t.id)
}

/* ---------- crossed off, and the 1 am clean-up ---------- */

/** Crossed off but still in its list (not in the trash yet). */
export const isCrossed = (task: Task) => task.completedAt !== null && task.trashedAt === null

/** The most recent 1:00 local time at or before `now`. */
export function lastOneAm(now: Date): Date {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 1, 0, 0, 0)
  if (at.getTime() > now.getTime()) at.setDate(at.getDate() - 1)
  return at
}

/**
 * The nightly clean-up: once 1 am has passed since the last one, everything crossed
 * off before that 1 am goes to the trash. Returns the cut-off to clean up to, or null
 * when nothing is due. (A first run cleans up to the last 1 am too.)
 */
export function dueCleanup(now: Date, lastCleanup: string | undefined): Date | null {
  const cutoff = lastOneAm(now)
  if (lastCleanup && new Date(lastCleanup).getTime() >= cutoff.getTime()) return null
  return cutoff
}

/** Ids of tasks crossed off before `cutoff` (all crossed tasks when it's null). */
export function crossedBefore(tasks: Task[], cutoff: Date | null): string[] {
  return tasks.filter((t) => isCrossed(t) && (!cutoff || new Date(t.completedAt!).getTime() < cutoff.getTime())).map((t) => t.id)
}
