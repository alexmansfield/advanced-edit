import { spawn } from 'node:child_process'
import { unlink, writeFile } from 'node:fs/promises'
import type { Fit } from '../../shared/api'
import type { Range } from '../../shared/cuts'
import type { ProbeFile } from '../media/probe'
import { filterGraph } from './filter-graph'
import type { Canvas, Part } from './recipe'
import type { ExportSettings } from './settings'

/** An export step failed. `message` is for the person; `detail` (ffmpeg's own words) is for the log. */
export class ExportFailed extends Error {
  override name = 'ExportFailed'

  constructor(
    message: string,
    readonly detail = ''
  ) {
    super(message)
  }
}

/** The export was cancelled while ffmpeg was running. */
export class ExportCancelled extends Error {
  override name = 'ExportCancelled'
}

export interface RunOptions {
  signal?: AbortSignal
  /** Called with 0–1 as ffmpeg works through the output. */
  onProgress?: (fraction: number) => void
}

/** The two ffmpeg commands an export needs. */
export interface Encoder {
  normalize(
    part: Part,
    output: string,
    canvas: Canvas,
    fit: Fit,
    options?: RunOptions
  ): Promise<void>
  concat(pieces: string[], output: string, options?: RunOptions): Promise<void>
}

/**
 * ffmpeg as the exporter uses it. `normalize()` turns one section into a
 * piece every other piece matches exactly (canvas, frame rate, codec, audio
 * layout and loudness), which lets `concat()` join them by copying rather
 * than re-encoding.
 */
export function ffmpegEncoder(
  ffmpegPath: string,
  probe: ProbeFile,
  settings: ExportSettings
): Encoder {
  return {
    async normalize(part, output, canvas, fit, options = {}) {
      const facts = await probe(part.path)

      if (!facts) {
        throw new ExportFailed(
          `A file could not be read. Check that it is still there: ${part.path}`
        )
      }

      const ranges = playableRanges(part, facts.durationMs)
      const firstS = ranges[0].startMs / 1000
      const lengthS = Math.max(
        0.1,
        ranges.reduce((total, range) => total + range.endMs - range.startMs, 0) / 1000
      )
      const loudness = `aformat=channel_layouts=stereo,loudnorm=I=${settings.loudness}:TP=-1.5:LRA=11,aresample=48000[a]`
      const graph =
        ranges.length === 1
          ? `${filterGraph(fit, canvas, settings.fps)};` +
            (facts.hasAudio ? `[0:a:0]${loudness}` : SILENCE)
          : joinedGraph(ranges, facts.hasAudio, loudness, (input) =>
              filterGraph(fit, canvas, settings.fps, input)
            )

      await run(
        ffmpegPath,
        [
          '-ss',
          seconds(firstS),
          '-i',
          part.path,
          '-filter_complex',
          graph,
          '-map',
          '[v]',
          '-map',
          '[a]',
          '-t',
          seconds(lengthS),
          '-c:v',
          'libx264',
          '-preset',
          'medium',
          '-crf',
          String(settings.crf),
          '-profile:v',
          'high',
          '-g',
          String(settings.fps * 2),
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          '-ar',
          '48000',
          '-ac',
          '2',
          '-video_track_timescale',
          '15360',
          '-movflags',
          '+faststart',
          output
        ],
        lengthS,
        'A section could not be prepared.',
        options
      )
    },

    async concat(pieces, output, options = {}) {
      const list = `${output}.txt`
      await writeFile(
        list,
        pieces.map((piece) => `file '${piece.replaceAll("'", "'\\''")}'`).join('\n') + '\n'
      )

      try {
        await run(
          ffmpegPath,
          [
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            list,
            '-c',
            'copy',
            '-movflags',
            '+faststart',
            '-f',
            'mp4',
            output
          ],
          null,
          'The sections could not be joined.',
          options
        )
      } finally {
        await unlink(list).catch(() => {})
      }
    }
  }
}

const SILENCE = 'anullsrc=channel_layout=stereo:sample_rate=48000[a]'
/** Each join gets this short fade out and in, so the sound doesn't click. */
const JOIN_FADE_S = 0.015

/**
 * The stretches of the file the part plays, clamped to the file as it
 * actually is (it may be a little shorter than the library remembers).
 * Never falls back to the whole file: a part with nothing left to play
 * would otherwise put back everything its trim and cuts left out.
 */
export function playableRanges(part: Part, fileDurationMs: number): Range[] {
  const ranges = part.ranges
    .map((range) => ({ startMs: range.startMs, endMs: Math.min(range.endMs, fileDurationMs) }))
    .filter((range) => range.endMs > range.startMs)

  if (ranges.length === 0) {
    throw new ExportFailed(
      `A file is shorter than the part of it this project plays. Check that it hasn't changed: ${part.path}`
    )
  }

  return ranges
}

/**
 * The filter graph for a part with cuts: each kept range is trimmed out
 * (times relative to the first, since the input is seeked there), the
 * pieces are joined with hard cuts, and the result is fitted and levelled
 * like any other part. Ends in `[v]` and `[a]`.
 */
function joinedGraph(
  ranges: Range[],
  hasAudio: boolean,
  loudness: string,
  fit: (input: string) => string
): string {
  const originS = ranges[0].startMs / 1000
  const filters: string[] = []
  const inputs: string[] = []

  ranges.forEach((range, index) => {
    const startS = range.startMs / 1000 - originS
    const endS = range.endMs / 1000 - originS
    filters.push(
      `[0:v]trim=start=${seconds(startS)}:end=${seconds(endS)},setpts=PTS-STARTPTS[v${index}]`
    )
    inputs.push(`[v${index}]`)

    if (hasAudio) {
      const fades = [
        index > 0 ? `afade=t=in:d=${JOIN_FADE_S}` : null,
        index < ranges.length - 1
          ? `afade=t=out:st=${seconds(Math.max(0, endS - startS - JOIN_FADE_S))}:d=${JOIN_FADE_S}`
          : null
      ].filter(Boolean)
      filters.push(
        `[0:a:0]atrim=start=${seconds(startS)}:end=${seconds(endS)},asetpts=PTS-STARTPTS` +
          fades.map((fade) => `,${fade}`).join('') +
          `[a${index}]`
      )
      inputs.push(`[a${index}]`)
    }
  })

  filters.push(
    `${inputs.join('')}concat=n=${ranges.length}:v=1:a=${hasAudio ? 1 : 0}[joined]` +
      (hasAudio ? '[joinedaudio]' : '')
  )
  filters.push(fit('[joined]'))
  filters.push(hasAudio ? `[joinedaudio]${loudness}` : SILENCE)

  return filters.join(';')
}

/**
 * Run ffmpeg, reporting progress from `-progress pipe:1` against
 * `expectedSeconds` and killing it if `signal` aborts.
 */
function run(
  ffmpegPath: string,
  args: string[],
  expectedSeconds: number | null,
  failure: string,
  { signal, onProgress }: RunOptions
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new ExportCancelled())
  }

  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpegPath,
      [
        '-nostdin',
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-progress',
        'pipe:1',
        '-nostats',
        ...args
      ],
      { signal, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let errorOutput = ''
    let pending = ''

    child.stdout.on('data', (chunk: Buffer) => {
      pending += chunk.toString()
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''

      for (const line of lines) {
        const match = /^out_time_us=(\d+)/.exec(line)

        if (match && expectedSeconds && onProgress) {
          onProgress(Math.min(1, Number(match[1]) / 1_000_000 / expectedSeconds))
        }
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      errorOutput = (errorOutput + chunk.toString()).slice(-4000)
    })
    child.on('error', (error) => {
      reject(
        error.name === 'AbortError'
          ? new ExportCancelled()
          : new ExportFailed(failure, error.message)
      )
    })
    child.on('close', (code) => {
      if (signal?.aborted) {
        reject(new ExportCancelled())
      } else if (code === 0) {
        onProgress?.(1)
        resolve()
      } else {
        reject(new ExportFailed(failure, errorOutput.trim()))
      }
    })
  })
}

function seconds(value: number): string {
  return value.toFixed(3)
}
