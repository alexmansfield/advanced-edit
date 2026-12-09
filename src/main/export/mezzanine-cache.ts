import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Normalized pieces kept between exports, keyed by `partKey()`. Exporting
 * again after one section changed finds every other piece here and encodes
 * only the new one. The concat step reads pieces straight from this folder.
 */
export class MezzanineCache {
  constructor(private readonly directory: string) {}

  /** The cached piece for `key`, or null. Using it counts as fresh for pruning. */
  async find(key: string): Promise<string | null> {
    const path = this.pathFor(key)

    if (!existsSync(path)) {
      return null
    }

    const now = new Date()
    await utimes(path, now, now).catch(() => {})

    return path
  }

  /**
   * Make the piece for `key` with `write`, which is given a temporary path.
   * Only a finished piece gets the real name, so a cancelled or failed
   * encode never leaves a broken piece behind to be reused.
   */
  async create(key: string, write: (temporaryPath: string) => Promise<void>): Promise<string> {
    await mkdir(this.directory, { recursive: true })
    const path = this.pathFor(key)
    const temporary = join(this.directory, `${key}.${process.pid}.${Date.now()}.partial.mp4`)

    try {
      await write(temporary)
      await rename(temporary, path)
    } finally {
      await rm(temporary, { force: true })
    }

    return path
  }

  /** Delete pieces unused for `days` days, and leftovers of interrupted encodes. */
  async prune(days: number): Promise<number> {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
    let deleted = 0

    for (const name of await readdir(this.directory).catch(() => [] as string[])) {
      const path = join(this.directory, name)
      const stats = await stat(path).catch(() => null)

      if (stats && (name.endsWith('.partial.mp4') || stats.mtimeMs < cutoff)) {
        await rm(path, { force: true })
        deleted++
      }
    }

    return deleted
  }

  private pathFor(key: string): string {
    return join(this.directory, `${key}.mp4`)
  }
}
