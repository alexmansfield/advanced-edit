import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { findBinary } from './media/binaries'
import type { Probe, ProbeFile } from './media/probe'

/** A fresh temporary folder for one test's files. */
export function temporaryDirectory(): string {
  return mkdtempSync(join(tmpdir(), 'editor-test-'))
}

/** A file on disk with some bytes in it, standing in for a video. */
export function standInFile(
  directory: string,
  name = 'ScreenRecording.mov',
  bytes = 'video'
): string {
  const path = join(directory, name)
  writeFileSync(path, bytes)

  return path
}

/** A probe that knows the files in `durations` (path → seconds) and refuses the rest. */
export function fakeProbe(
  durations: Record<string, number>,
  overrides: Partial<Probe> = {}
): ProbeFile {
  return async (path) =>
    path in durations
      ? {
          width: 1920,
          height: 1080,
          rotation: 0,
          hasAudio: true,
          durationMs: durations[path] * 1000,
          ...overrides
        }
      : null
}

/** The project's own ffmpeg/ffprobe, if `npm run bundle-ffmpeg` has been run (or Homebrew has them). */
export const binaries = {
  ffmpeg: findBinary('ffmpeg', { bundledDirectory: join(__dirname, '..', '..', 'bin') }),
  ffprobe: findBinary('ffprobe', { bundledDirectory: join(__dirname, '..', '..', 'bin') })
}

/** Make a short real video with ffmpeg's test pattern. */
export function makeVideo(
  path: string,
  options: { seconds?: number; size?: string; withAudio?: boolean } = {}
): string {
  const { seconds = 1, size = '320x180', withAudio = true } = options
  const audio = withAudio ? ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`] : []

  execFileSync(binaries.ffmpeg!, [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc=size=${size}:rate=30:duration=${seconds}`,
    ...audio,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    ...(withAudio ? ['-c:a', 'aac', '-shortest'] : []),
    path
  ])

  return path
}

/** Put a project with one section using `libraryFileId` into the database. */
export function addSectionUsing(
  database: DatabaseSync,
  libraryFileId: number,
  trim: { startMs?: number; endMs?: number } = {}
): number {
  const project = database.prepare("insert into projects (title) values ('Product tour')").run()

  return Number(
    database
      .prepare(
        `insert into sections (project_id, position, title, library_file_id, trim_start_ms, trim_end_ms)
         values (?, 1, 'Menus', ?, ?, ?)`
      )
      .run(project.lastInsertRowid, libraryFileId, trim.startMs ?? null, trim.endMs ?? null)
      .lastInsertRowid
  )
}
