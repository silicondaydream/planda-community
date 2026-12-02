/**
 * Where Planda keeps its data: one JSON document (your whole list) with a revision
 * number, so a tab that's behind can't quietly overwrite what another tab saved.
 *
 * Two of these exist: D1 on Cloudflare (worker/index.ts) and a JSON file on disk for
 * Node and Docker (server/node.ts). Both do the same thing.
 */

export interface Doc {
  value: unknown
  rev: number
}

export interface Store {
  get(): Promise<Doc | null>
  /**
   * Writes only if the document is still at `expectedRev` (0 = nothing saved yet).
   * Returns the new revision, or null when something newer got there first.
   */
  put(value: unknown, expectedRev: number): Promise<number | null>
}
