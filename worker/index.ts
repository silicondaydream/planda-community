/**
 * Planda on Cloudflare: one Worker. Static files (the built app in dist/) are served
 * by Workers Assets; this answers /api/* and /cal/* (see wrangler.jsonc, run_worker_first).
 */
import { handle } from '../server/handler'
import { d1Store } from './d1'

export interface Env {
  DB: D1Database
  ASSETS: Fetcher
  /** Optional: set with `npx wrangler secret put PLANDA_PASSWORD`. */
  PLANDA_PASSWORD?: string
  PLANDA_SECRET?: string
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const res = await handle(request, { store: d1Store(env.DB), password: env.PLANDA_PASSWORD, secret: env.PLANDA_SECRET })
    return res ?? env.ASSETS.fetch(request)
  },
} satisfies ExportedHandler<Env>
