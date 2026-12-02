import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import type { Db, Priority, Repeat, Task } from './model'

import type { PageId } from './route'
export type { PageId }

/** What a new task starts with. */
export interface NewTask {
  content: string
  projectId: string
  due: string | null
  priority: Priority
  description?: string
  repeat?: Repeat
  noteRef?: Task['noteRef']
  sectionId?: string
  /** An appointment's time (HH:MM), end and place. */
  time?: string
  end?: string
  place?: string
}

export interface Store {
  db: Db
  mutate: (edit: (draft: Db) => void) => void
  replace: (next: Db) => void
  toast: (message: string, undo?: () => void) => void
  demo: boolean
  /** How full Planda's one document is (useAppData): Settings › Data shows it. */
  size: { bytes: number; limit: number }
  setDemo: (on: boolean) => void
  page: PageId
  go: (page: PageId) => void
  /** The project open on the Projects page, or null for the list of them. */
  project: string | null
  /** Opens a project (a page); `fresh`: just made, its name ready to type; `block`: a line on it to go to (search). */
  openProject: (id: string | null, fresh?: boolean, block?: string) => void
  /** The note page open on Notes, or null for the list (phones). */
  notePage: string | null
  /** A line to jump to on the open page, Notes or a project (from search, or a task's "Open note"). */
  noteBlock: string | null
  /** When it was asked for: going to the same line again goes there again. */
  noteAt: number
  openNote: (id: string | null, blockId?: string) => void
  /** Adds a task at the end of its project. Returns its id. */
  addTask: (task: NewTask, quiet?: boolean) => string
  /** Check a task: crosses it off (or trashes it, per Settings); again un-crosses. */
  complete: (id: string) => void
  /** Crossed-off tasks (all, or just these) to the trash, with Undo. */
  cleanUp: (ids?: string[]) => void
  restore: (id: string) => void
  trash: (id: string) => void
  /** Open the task sheet: an existing task, or a new one with these defaults. */
  editTask: (target: { id: string } | { projectId?: string; due?: string | null }) => void
  editProject: (id: string | null) => void
  /** Keyboard focus in a list of tasks. */
  focused: string | null
  setFocused: (id: string | null) => void
  /** Sheets: search, and the keyboard cheat sheet. */
  openSearch: () => void
  openKeys: () => void
}

export const StoreContext = createContext<Store | null>(null)

export function useStore(): Store {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useStore outside StoreContext')
  return store
}
