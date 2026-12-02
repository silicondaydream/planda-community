/**
 * Planda's whole API, written against the web's Request/Response so the same code runs
 * on Cloudflare (worker/index.ts) and in Node (server/node.ts):
 *
 *   GET  /api/session        is a password set, and are you in?
 *   POST /api/login          { password } → sets the session cookie
 *   POST /api/logout
 *   GET  /api/state          your data: { state, rev }
 *   PUT  /api/state          { state, rev } → { rev }, or 409 with the newer copy
 *   GET  /api/preview?url=   a link card's title, picture and site
 *   GET  /cal/<token>.ics    the calendar feed (public, by secret link)
 *
 * Anything else returns null, and the runtime serves the built app instead.
 */

import { authOn, login, logout, signedIn, type AuthConfig } from './auth'
import { buildCalendar, calendarData } from './calendar'
import { fetchPreview } from './preview'
import type { Store } from './store'

/** A D1 row tops out at 2 MB; the file store keeps the same limit so both behave alike. */
export const MAX_BYTES = 2_000_000

export interface Options extends AuthConfig {
  store: Store
  /** For link previews (Node passes one that refuses private addresses after DNS). */
  fetch?: typeof fetch
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  })

export async function handle(req: Request, opts: Options): Promise<Response | null> {
  const url = new URL(req.url)
  const path = url.pathname
  const secure = url.protocol === 'https:'

  const cal = path.match(/^\/cal\/([A-Za-z0-9_-]+)\.ics$/)
  if (cal && (req.method === 'GET' || req.method === 'HEAD')) {
    const doc = await opts.store.get()
    const db = calendarData(doc?.value, cal[1])
    if (!db) return new Response('Not found', { status: 404 })
    return new Response(buildCalendar(db, url.origin), {
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="planda.ics"',
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  if (!path.startsWith('/api/')) return null

  try {
    if (path === '/api/session' && req.method === 'GET') {
      return json(200, { password: authOn(opts), signedIn: await signedIn(req, opts) })
    }
    if (path === '/api/login' && req.method === 'POST') {
      const body = (await req.json().catch(() => null)) as { password?: unknown } | null
      // A little wait on every try, so guessing is slow.
      await new Promise((r) => setTimeout(r, 400))
      const cookie = await login(body?.password, opts, secure)
      if (!cookie) return json(401, { error: 'That’s not the password.' })
      return json(200, { ok: true }, { 'Set-Cookie': cookie })
    }
    if (path === '/api/logout' && req.method === 'POST') {
      return json(200, { ok: true }, { 'Set-Cookie': logout(secure) })
    }

    if (!(await signedIn(req, opts))) return json(401, { error: 'Signed out.', reason: 'signed-out' })

    // Writes only from this site's own pages.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.get('origin')
      if (origin && origin !== url.origin) return json(403, { error: 'Not from this site.' })
    }

    if (path === '/api/state') {
      if (req.method === 'GET') {
        const doc = await opts.store.get()
        return json(200, { state: doc?.value ?? null, rev: doc?.rev ?? 0 })
      }
      if (req.method !== 'PUT') return json(405, { error: 'Use GET or PUT.' })
      const text = await req.text()
      if (new TextEncoder().encode(text).length > MAX_BYTES) return json(413, { error: 'Too large to save.' })
      let parsed: { state?: unknown; rev?: unknown } | null = null
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = null
      }
      const state = parsed?.state
      const rev = parsed?.rev
      if (!state || typeof state !== 'object' || Array.isArray(state) || typeof rev !== 'number' || !Number.isInteger(rev) || rev < 0) {
        return json(400, { error: 'Expected { state, rev }.' })
      }
      const saved = await opts.store.put(state, rev)
      if (saved === null) {
        const current = await opts.store.get()
        return json(409, { error: 'Changed somewhere else.', state: current?.value ?? null, rev: current?.rev ?? 0 })
      }
      return json(200, { ok: true, rev: saved })
    }

    if (path === '/api/preview' && req.method === 'GET') {
      const r = await fetchPreview(url.searchParams.get('url'), opts.fetch)
      return json(r.status, r.body)
    }

    return json(404, { error: `No route for ${req.method} ${path}` })
  } catch (err) {
    console.error('[planda] api error', err)
    return json(500, { error: 'Something went wrong on the server.' })
  }
}
