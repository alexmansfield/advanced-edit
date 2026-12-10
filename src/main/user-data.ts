import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** The app's name, which is also the name of its data folder. */
export const APP_NAME = 'Advanced Edit'

/**
 * The data folder's name when running from the source (`npm run dev`, or the
 * MCP server built into `out/`), so a development copy never shares a
 * database with an installed Advanced Edit.
 */
export const DEV_APP_NAME = 'Advanced Edit Dev'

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

/**
 * Give a development data folder a copy of the installed app's projects the
 * first time it is used, so the development copy has real material to work
 * on. Only the database and transcripts are copied: the other folders are
 * caches that refill themselves. Safe to run from the app and the MCP server
 * at once: whichever copies second finds the database already there.
 */
export function seedDevUserData(dev: string, installed: string): void {
  const source = join(installed, 'editor.sqlite')
  const target = join(dev, 'editor.sqlite')

  if (existsSync(target) || !existsSync(source)) {
    return
  }

  mkdirSync(dev, { recursive: true })

  try {
    // A consistent snapshot even while the installed app is writing.
    const database = new DatabaseSync(source, { readOnly: true })
    database.prepare('vacuum into ?').run(target)
    database.close()
  } catch {
    // The other process made the copy first.
    return
  }

  if (existsSync(join(installed, 'transcripts'))) {
    cpSync(join(installed, 'transcripts'), join(dev, 'transcripts'), {
      recursive: true,
      force: false
    })
  }
}

/**
 * The data folder for this copy of the app: the installed app's own, or the
 * development one (seeded from it) when running from the source.
 */
export function userDataFolder(isDevelopment: boolean): string {
  const installed = applicationSupportFolder(APP_NAME)

  if (!isDevelopment) {
    moveLegacyUserData(installed, applicationSupportFolder(LEGACY_APP_NAME))

    return installed
  }

  const dev = applicationSupportFolder(DEV_APP_NAME)
  seedDevUserData(dev, installed)

  return dev
}
