import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Doc, Store } from './store'

/**
 * The Node / Docker store: one file, `planda.json` in the data folder, holding
 * `{ rev, value }`. Writes go to a temp file that's then renamed over the real one, so a
 * crash mid-write can't leave half a file. A file that won't parse is moved aside, never
 * overwritten.
 */
export function fileStore(dir: string): Store {
  const file = join(dir, 'planda.json')
  let chain: Promise<unknown> = Promise.resolve()
  // One write at a time, so two saves can't both pass the revision check.
  const queue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn)
    chain = run.catch(() => {})
    return run
  }

  const read = async (): Promise<Doc | null> => {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
    try {
      const doc = JSON.parse(text) as Doc
      if (typeof doc?.rev !== 'number') throw new Error('no rev')
      return doc
    } catch {
      let n = 1
      while (existsSync(join(dir, `planda.corrupt-${n}.json`))) n++
      await rename(file, join(dir, `planda.corrupt-${n}.json`))
      console.error(`[planda] planda.json couldn't be read; moved it to planda.corrupt-${n}.json and started fresh.`)
      return null
    }
  }

  return {
    get: () => queue(read),
    put: (value, expectedRev) =>
      queue(async () => {
        const current = await read()
        if ((current?.rev ?? 0) !== expectedRev) return null
        const rev = expectedRev + 1
        await mkdir(dir, { recursive: true })
        const tmp = `${file}.${process.pid}.tmp`
        await writeFile(tmp, JSON.stringify({ rev, savedAt: new Date().toISOString(), value }))
        await rename(tmp, file)
        return rev
      }),
  }
}
