import { existsSync, mkdirSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../main/database'

export const WHISPER_MODEL_FILENAME = 'ggml-large-v3-turbo.bin'

/**
 * The editor's database in `userData`, created (with its tables) when the
 * app hasn't been opened yet, so Claude can start before the person does.
 * The app later opens the same file and finds its tables already there.
 */
export function openEditorDatabase(userData: string): DatabaseSync {
  mkdirSync(userData, { recursive: true })

  return openDatabase(join(userData, 'editor.sqlite'))
}

/**
 * Where the whisper model is: `override` when given, else the copy the
 * installer put in one of the data folders (a development copy can borrow
 * the installed app's), else one in the folder an earlier hand-made setup
 * used. With none there, the first data folder's place, so a "missing"
 * message points where the file belongs.
 */
export function whisperModelPath(userDataFolders: string[], override?: string): string {
  if (override) {
    return override
  }

  const installed = userDataFolders.map((folder) => join(folder, 'models', WHISPER_MODEL_FILENAME))
  const handMade = join(
    homedir(),
    'Library',
    'Application Support',
    'whisper-models',
    WHISPER_MODEL_FILENAME
  )

  return [...installed, handMade].find((path) => existsSync(path)) ?? installed[0]
}
