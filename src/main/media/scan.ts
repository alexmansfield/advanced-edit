import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Range } from '../../shared/cuts'

const run = promisify(execFile)

export interface ScanOptions {
  /** Only this stretch of the file is read; times stay the file's own. */
  window: Range
  /** Stretches shorter than this are ignored. */
  shortestMs: number
}

/**
 * Stretches of the file where the sound stays below `noiseDb` (ffmpeg's
 * silencedetect), in milliseconds from the file's start. A file without sound
 * is quiet throughout.
 */
export async function findQuietStretches(
  ffmpegPath: string,
  path: string,
  options: ScanOptions & { noiseDb: number; hasAudio: boolean }
): Promise<Range[]> {
  const { window } = options

  if (!options.hasAudio) {
    return window.endMs - window.startMs >= options.shortestMs ? [{ ...window }] : []
  }

  const log = await runFilter(ffmpegPath, path, window, [
    '-vn',
    '-af',
    `silencedetect=noise=${options.noiseDb}dB:d=${options.shortestMs / 1000}`
  ])

  return parseDetections(log, 'silence_start', 'silence_end', window)
}

/**
 * Stretches where the picture doesn't change (ffmpeg's freezedetect), in
 * milliseconds from the file's start. The picture is shrunk first: a still
 * screen is still at any size, and it reads many times faster.
 */
export async function findStillStretches(
  ffmpegPath: string,
  path: string,
  options: ScanOptions
): Promise<Range[]> {
  const log = await runFilter(ffmpegPath, path, options.window, [
    '-an',
    '-vf',
    `scale=320:-2,freezedetect=n=-50dB:d=${options.shortestMs / 1000}`
  ])

  return parseDetections(
    log,
    'lavfi.freezedetect.freeze_start',
    'lavfi.freezedetect.freeze_end',
    options.window
  )
}

/** One still of the file at `atMs` as a JPEG, `width` pixels wide, turned the way it displays. */
export async function grabFrame(
  ffmpegPath: string,
  path: string,
  atMs: number,
  width: number
): Promise<Buffer> {
  const { stdout } = await run(
    ffmpegPath,
    [
      '-nostdin',
      '-v',
      'error',
      '-ss',
      (Math.max(0, atMs) / 1000).toFixed(3),
      '-i',
      path,
      '-frames:v',
      '1',
      '-vf',
      `scale=${width}:-2`,
      '-q:v',
      '5',
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      'pipe:1'
    ],
    { encoding: 'buffer', timeout: 60_000, maxBuffer: 32 * 1024 * 1024 }
  )

  if (stdout.length === 0) {
    throw new Error(`No frame at ${atMs} ms`)
  }

  return stdout
}

/**
 * Run one detection filter over `window` and return ffmpeg's log, where the
 * filters write what they find. Seeking before the input restarts the
 * clock at the window's start, which `parseDetections` adds back.
 */
async function runFilter(
  ffmpegPath: string,
  path: string,
  window: Range,
  filter: string[]
): Promise<string> {
  const { stderr } = await run(
    ffmpegPath,
    [
      '-nostdin',
      '-hide_banner',
      '-ss',
      (window.startMs / 1000).toFixed(3),
      '-t',
      ((window.endMs - window.startMs) / 1000).toFixed(3),
      '-i',
      path,
      ...filter,
      '-f',
      'null',
      '-'
    ],
    { timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024 }
  )

  return stderr
}

/**
 * Pair up `startKey: <seconds>` and `endKey: <seconds>` lines from ffmpeg's
 * log into ranges in the file's time. A stretch still open when the window
 * ends runs to the window's end.
 */
export function parseDetections(
  log: string,
  startKey: string,
  endKey: string,
  window: Range
): Range[] {
  const pattern = new RegExp(`(${escape(startKey)}|${escape(endKey)}):\\s*(-?[\\d.]+)`, 'g')
  const ranges: Range[] = []
  let openAt: number | null = null

  for (const match of log.matchAll(pattern)) {
    const ms = window.startMs + Math.round(Number(match[2]) * 1000)

    if (match[1] === startKey) {
      openAt = Math.max(window.startMs, ms)
    } else if (openAt !== null) {
      ranges.push({ startMs: openAt, endMs: Math.min(window.endMs, ms) })
      openAt = null
    }
  }

  if (openAt !== null && openAt < window.endMs) {
    ranges.push({ startMs: openAt, endMs: window.endMs })
  }

  return ranges.filter((range) => range.endMs > range.startMs)
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
