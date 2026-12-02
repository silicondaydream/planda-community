import type { Store } from '../server/store'

/** The one row in D1. Kept as a key so the table could hold more later. */
const KEY = 'planda'

let made: Promise<unknown> | null = null

export function d1Store(db: D1Database): Store {
  const schema = () =>
    (made ??= db
      .prepare('CREATE TABLE IF NOT EXISTS docs (key TEXT PRIMARY KEY, value TEXT NOT NULL, rev INTEGER NOT NULL, updated_at INTEGER NOT NULL)')
      .run()
      .catch((err) => {
        made = null
        throw err
      }))
  return {
    async get() {
      await schema()
      const row = await db.prepare('SELECT value, rev FROM docs WHERE key = ?').bind(KEY).first<{ value: string; rev: number }>()
      return row ? { value: JSON.parse(row.value), rev: row.rev } : null
    },
    async put(value, expectedRev) {
      await schema()
      const text = JSON.stringify(value)
      const now = Date.now()
      if (expectedRev === 0) {
        const res = await db.prepare('INSERT INTO docs (key, value, rev, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(key) DO NOTHING').bind(KEY, text, now).run()
        return res.meta.changes ? 1 : null
      }
      const res = await db
        .prepare('UPDATE docs SET value = ?, rev = rev + 1, updated_at = ? WHERE key = ? AND rev = ?')
        .bind(text, now, KEY, expectedRev)
        .run()
      return res.meta.changes ? expectedRev + 1 : null
    },
  }
}
