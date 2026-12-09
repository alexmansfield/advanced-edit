import { accessSync, constants } from 'node:fs'
import { join } from 'node:path'

export type Binary = 'ffmpeg' | 'ffprobe' | 'whisper-cli'

export interface BinaryLocations {
  /** `EDITOR_FFMPEG` / `EDITOR_FFPROBE`, for pointing at a specific build. */
  override?: string
  /** The folder the app's own copies live in: `bin/` in dev, `Resources/bin` when packaged. */
  bundledDirectory: string
}

/**
 * Homebrew's folders, checked after the bundled copy. A packaged Mac app does
 * not see the shell's PATH, so these are spelled out.
 */
const HOMEBREW_DIRECTORIES = ['/opt/homebrew/bin', '/usr/local/bin']

/**
 * The path to run for `binary`: the override if given, then the bundled copy,
 * then Homebrew's. Null when none of them is an executable file.
 */
export function findBinary(binary: Binary, locations: BinaryLocations): string | null {
  const candidates = [
    locations.override,
    join(locations.bundledDirectory, binary),
    ...HOMEBREW_DIRECTORIES.map((directory) => join(directory, binary))
  ].filter((candidate): candidate is string => Boolean(candidate))

  return candidates.find(isExecutable) ?? null
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)

    return true
  } catch {
    return false
  }
}
