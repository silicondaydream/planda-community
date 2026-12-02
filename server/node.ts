/**
 * Planda on your own machine or in Docker: a plain Node server. It serves the built app
 * from dist/, answers the API with the same code the Worker uses (server/handler.ts),
 * and keeps your data in a JSON file.
 *
 *   PORT              default 8080
 *   HOST              default 0.0.0.0
 *   PLANDA_DATA_DIR   default ./data   (in Docker: /data, a volume)
 *   PLANDA_PASSWORD   optional; without it there's no sign-in
 *   PLANDA_SECRET     optional; mixed into the session signature
 */

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { lookup } from 'node:dns/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileStore } from './fileStore'
import { handle, MAX_BYTES } from './handler'
import { isPrivateHost } from './preview'

const PORT = Number(process.env.PORT) || 8080
const HOST = process.env.HOST || '0.0.0.0'
const DATA_DIR = resolve(process.env.PLANDA_DATA_DIR || 'data')
const DIST = resolve(process.env.PLANDA_DIST || 'dist')

const store = fileStore(DATA_DIR)

/** Link previews: also refuse names that resolve to a private address. */
const guardedFetch: typeof fetch = async (input, init) => {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  const addrs = await lookup(u.hostname, { all: true }).catch(() => [])
  if (!addrs.length || addrs.some((a) => isPrivateHost(a.address))) throw new Error('private address')
  return fetch(input, init)
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

/** The same headers as public/_headers on Cloudflare. */
const SECURITY: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
}

async function serveFile(res: ServerResponse, path: string, method: string): Promise<boolean> {
  const rel = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, '')
  const file = join(DIST, rel)
  if (file !== DIST && !file.startsWith(DIST + sep)) return false
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return false
  const cache = rel.startsWith('assets' + sep) || rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size, 'Cache-Control': cache, ...SECURITY })
  if (method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
  return true
}

function toRequest(req: IncomingMessage): Request {
  // Behind a proxy that says it was https, the cookie is marked Secure too.
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
  const url = `${proto}://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
  return new Request(url, {
    method: req.method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
    // @ts-expect-error Node needs this for a streamed body.
    duplex: 'half',
  })
}

async function send(res: ServerResponse, out: Response) {
  const headers: Record<string, string | string[]> = {}
  out.headers.forEach((v, k) => (headers[k] = v))
  const cookies = out.headers.getSetCookie()
  if (cookies.length) headers['set-cookie'] = cookies
  res.writeHead(out.status, headers)
  res.end(Buffer.from(await out.arrayBuffer()))
}

const server = createServer(async (req, res) => {
  try {
    const path = (req.url ?? '/').split('?')[0]
    if (path.startsWith('/api/') || path.startsWith('/cal/')) {
      if (Number(req.headers['content-length'] ?? 0) > MAX_BYTES + 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ error: 'Too large to save.' }))
      }
      const out = await handle(toRequest(req), { store, password: process.env.PLANDA_PASSWORD, secret: process.env.PLANDA_SECRET, fetch: guardedFetch })
      if (out) return await send(res, out)
    }
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405)
      return res.end()
    }
    if (path !== '/' && (await serveFile(res, path, method))) return
    // Everything else is the app (it reads where you are from the address).
    if (!(await serveFile(res, '/index.html', method))) {
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end('dist/ is missing: run `npm run build` first.')
    }
  } catch (err) {
    console.error('[planda]', err)
    if (!res.headersSent) res.writeHead(500)
    res.end()
  }
})

server.listen(PORT, HOST, () => {
  console.log(`Planda is up on http://localhost:${PORT}`)
  console.log(`  data: ${join(DATA_DIR, 'planda.json')}`)
  console.log(`  password: ${process.env.PLANDA_PASSWORD ? 'on' : 'off (set PLANDA_PASSWORD to turn it on)'}`)
})

const stop = () => server.close(() => process.exit(0))
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
