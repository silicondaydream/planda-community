import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'
import { defineConfig, type Plugin } from 'vite'

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }

/**
 * `npm run dev`: the API runs inside Vite's dev server, with the same handler and the
 * same JSON-file store as `npm start` (data/planda.json), so there's one process to run.
 */
function api(): Plugin {
  return {
    name: 'planda-api',
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res, next) => {
        const path = (req.url ?? '/').split('?')[0]
        if (!path.startsWith('/api/') && !path.startsWith('/cal/')) return next()
        try {
          // Loaded through Vite so edits to server/ apply without a restart.
          const { handle } = (await server.ssrLoadModule('/server/handler.ts')) as typeof import('./server/handler')
          const { fileStore } = (await server.ssrLoadModule('/server/fileStore.ts')) as typeof import('./server/fileStore')
          const store = fileStore(resolve(process.env.PLANDA_DATA_DIR || 'data'))
          const headers = new Headers()
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
          const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
          const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url}`, {
            method: req.method,
            headers,
            body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
            // @ts-expect-error Node needs this for a streamed body.
            duplex: 'half',
          })
          const out = await handle(request, { store, password: process.env.PLANDA_PASSWORD, secret: process.env.PLANDA_SECRET })
          if (!out) return next()
          const cookies = out.headers.getSetCookie()
          out.headers.forEach((v, k) => k !== 'set-cookie' && res.setHeader(k, v))
          if (cookies.length) res.setHeader('set-cookie', cookies)
          res.statusCode = out.status
          res.end(Buffer.from(await out.arrayBuffer()))
        } catch (err) {
          next(err)
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [api()],
  define: {
    __PLANDA_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
  server: {
    port: 5173,
  },
})
