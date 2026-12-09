import { spawn } from 'node:child_process'
import { unlink, writeFile } from 'node:fs/promises'
import type { Fit } from '../../shared/api'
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

      const startS = (part.trimStartMs ?? 0) / 1000
      const endS = Math.min((part.trimEndMs ?? facts.durationMs) / 1000, facts.durationMs / 1000)
      const lengthS = Math.max(0.1, endS - startS)
      const audio = facts.hasAudio
        ? `[0:a:0]aformat=channel_layouts=stereo,loudnorm=I=${settings.loudness}:TP=-1.5:LRA=11,aresample=48000[a]`
        : 'anullsrc=channel_layout=stereo:sample_rate=48000[a]'

      await run(
        ffmpegPath,
        [
          '-ss',
          seconds(startS),
          '-i',
          part.path,
          '-filter_complex',
          `${filterGraph(fit, canvas, settings.fps)};${audio}`,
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
