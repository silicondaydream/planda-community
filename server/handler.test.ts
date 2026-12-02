import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fileStore } from './fileStore'
import { handle } from './handler'
import type { Store } from './store'

let dir: string
let store: Store

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'planda-'))
  store = fileStore(dir)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const req = (path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, init)
const put = (state: unknown, rev: number, headers: Record<string, string> = {}) =>
  req('/api/state', { method: 'PUT', body: JSON.stringify({ state, rev }), headers })

describe('the API', () => {
  it('leaves everything but /api and /cal to the static files', async () => {
    expect(await handle(req('/notes'), { store })).toBeNull()
  })

  it('saves with a revision and refuses a stale one with the newer copy', async () => {
    const empty = await (await handle(req('/api/state'), { store }))!.json()
    expect(empty).toEqual({ state: null, rev: 0 })
    expect(await (await handle(put({ tasks: [1] }, 0), { store }))!.json()).toMatchObject({ rev: 1 })
    const stale = (await handle(put({ tasks: [2] }, 0), { store }))!
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ state: { tasks: [1] }, rev: 1 })
    expect(await (await handle(put({ tasks: [3] }, 1), { store }))!.json()).toMatchObject({ rev: 2 })
  })

  it('refuses bad bodies and writes from other sites', async () => {
    expect((await handle(put([], 0), { store }))!.status).toBe(400)
    expect((await handle(put({}, -1), { store }))!.status).toBe(400)
    expect((await handle(put({}, 0, { origin: 'https://evil.example' }), { store }))!.status).toBe(403)
  })

  it('asks for the password when one is set', async () => {
    const opts = { store, password: 'open sesame' }
    expect((await handle(req('/api/state'), opts))!.status).toBe(401)
    const wrong = await handle(req('/api/login', { method: 'POST', body: JSON.stringify({ password: 'nope' }) }), opts)
    expect(wrong!.status).toBe(401)
    const right = await handle(req('/api/login', { method: 'POST', body: JSON.stringify({ password: 'open sesame' }) }), opts)
    const cookie = right!.headers.get('set-cookie')!.split(';')[0]
    expect((await handle(req('/api/state', { headers: { cookie } }), opts))!.status).toBe(200)
    // A new password signs every device out.
    expect((await handle(req('/api/state', { headers: { cookie } }), { store, password: 'changed' }))!.status).toBe(401)
  })

  it('serves the calendar only for the token in the data', async () => {
    const token = 'abcdefghijklmnopqrstuv'
    await handle(put({ calToken: token, tasks: [{ id: 't1', content: 'Dentist', projectId: 'inbox', due: '2026-12-03', time: '15:00' }] }, 0), { store })
    expect((await handle(req('/cal/wrongwrongwrongwrongwr.ics'), { store }))!.status).toBe(404)
    const cal = await (await handle(req(`/cal/${token}.ics`), { store }))!.text()
    expect(cal).toContain('SUMMARY:Dentist')
    expect(cal).toContain('DTSTART:20261203T150000')
  })
})

describe('the file store', () => {
  it('moves a broken file aside instead of overwriting it', async () => {
    await writeFile(join(dir, 'planda.json'), '{ not json')
    expect(await store.get()).toBeNull()
    expect(await readdir(dir)).toContain('planda.corrupt-1.json')
  })

  it('lets only one of two saves at the same revision through', async () => {
    const [a, b] = await Promise.all([store.put({ n: 1 }, 0), store.put({ n: 2 }, 0)])
    expect([a, b].sort()).toEqual([1, null].sort())
  })
})
