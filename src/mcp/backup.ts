import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

/** Backups made by the MCP server are kept this many at a time, newest first. */
const BACKUPS_KEPT = 10

/**
 * A function that copies the database into `directory` the first time it is
 * called and does nothing after that: one backup per MCP session, taken just
 * before Claude's first change, so a session's edits can be undone as a whole.
 * The oldest backups beyond the last ten are deleted.
 */
export function backUpOnce(database: DatabaseSync, directory: string): () => void {
  let done = false

  return () => {
    if (done) {
      return
    }

    mkdirSync(directory, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const target = join(directory, `editor-${stamp}.sqlite`)
    database.prepare('vacuum into ?').run(target)
    done = true

    const backups = readdirSync(directory)
      .filter((name) => /^editor-.*\.sqlite$/.test(name))
      .sort()
      .reverse()

    for (const old of backups.slice(BACKUPS_KEPT)) {
      rmSync(join(directory, old), { force: true })
    }
  }
}
