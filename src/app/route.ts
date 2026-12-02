/**
 * Where you are in Planda, in the address: /today, /upcoming, /inbox, /notes,
 * /projects, /trash, /settings, and /p/<id> for a page (project). Links to them can be
 * shared and bookmarked; the server answers every path with the app, and / alone opens
 * on your start view.
 */

/** Planda's pages (store.ts uses this). */
export type PageId = 'today' | 'upcoming' | 'inbox' | 'projects' | 'notes' | 'trash' | 'settings'

export const ROUTE_PAGES: PageId[] = ['today', 'upcoming', 'inbox', 'projects', 'notes', 'trash', 'settings']

export interface Route {
  page: PageId
  project: string | null
}

/** A path as a place in Planda (null: / itself, or an address that isn't one). */
export function readRoute(path: string): Route | null {
  const m = /^\/(?:p\/([A-Za-z0-9_-]{1,64})|([a-z]+))\/?$/.exec(path)
  if (!m) return null
  if (m[1]) return m[1] === 'inbox' ? { page: 'inbox', project: null } : { page: 'projects', project: m[1] }
  return ROUTE_PAGES.includes(m[2] as PageId) ? { page: m[2] as PageId, project: null } : null
}

/** The path for a place in Planda. */
export const routeFor = (page: PageId, project: string | null) => (page === 'projects' && project ? pagePath(project) : `/${page}`)

/** A page's (project's) own address. */
export const pagePath = (id: string) => `/p/${encodeURIComponent(id)}`
