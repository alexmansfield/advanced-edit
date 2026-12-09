import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The app's name, which is also the name of its data folder. */
export const APP_NAME = 'Advanced Edit'

/** The app's name before the rename, so its data can be found and moved. */
export const LEGACY_APP_NAME = 'Advanced Evaluations Video Editor'

/** A data folder in `~/Library/Application Support`, where Electron puts them on a Mac. */
export function applicationSupportFolder(name: string): string {
  return join(homedir(), 'Library', 'Application Support', name)
}

/**
 * Move everything from the data folder under the app's old name into the
 * current one, unless the current one already has a database. Safe to run
 * from the app and the MCP server at once: an entry the other process has
 * just moved is skipped.
 */
export function moveLegacyUserData(current: string, legacy: string): void {
  if (!existsSync(legacy) || existsSync(join(current, 'editor.sqlite'))) {
    return
  }

  mkdirSync(current, { recursive: true })

  for (const name of readdirSync(legacy)) {
    const target = join(current, name)

    if (!existsSync(target)) {
      try {
        renameSync(join(legacy, name), target)
      } catch {
        // Moved by the other process in the meantime.
      }
    }
  }

  try {
    rmdirSync(legacy)
  } catch {
    // Something stayed behind because the new folder already had it.
  }
}
