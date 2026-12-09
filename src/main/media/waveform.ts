import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Peaks per second of sound: one per 5 ms, fine enough to see where a word ends. */
export const BUCKETS_PER_SECOND = 200
/** The sound is read at this rate; speech needs no more to show its shape. */
const SAMPLE_RATE = 8_000
const SAMPLES_PER_BUCKET = SAMPLE_RATE / BUCKETS_PER_SECOND

/** Works out a file's peaks, or null when it has no sound. */
export type ComputePeaks = (path: string, signal?: AbortSignal) => Promise<Uint8Array | null>

/**
 * The loudest moment of each 5 ms of a file's first sound track, as 0–255.
 * Values follow a square-root curve, so quiet speech still shows.
 * Resolves to null when the file has no sound or ffmpeg can't read it.
 */
export function computePeaks(
  ffmpegPath: string,
  path: string,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const child = spawn(
      ffmpegPath,
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        path,
        '-map',
        '0:a:0',
        '-ac',
        '1',
        '-ar',
        String(SAMPLE_RATE),
        '-f',
        's16le',
        'pipe:1'
      ],
      { signal, stdio: ['ignore', 'pipe', 'ignore'] }
    )
    const peaks: number[] = []
    let loudest = 0
    let samplesInBucket = 0
    let leftover: Buffer | null = null

    child.stdout.on('data', (chunk: Buffer) => {
      const bytes: Buffer = leftover ? Buffer.concat([leftover, chunk]) : chunk
      const usable = bytes.length - (bytes.length % 2)
      leftover = usable < bytes.length ? bytes.subarray(usable) : null

      for (let offset = 0; offset < usable; offset += 2) {
        loudest = Math.max(loudest, Math.abs(bytes.readInt16LE(offset)))

        if (++samplesInBucket === SAMPLES_PER_BUCKET) {
          peaks.push(scale(loudest))
          loudest = 0
          samplesInBucket = 0
        }
      }
    })
    child.on('error', () => resolve(null))
    child.on('close', (code) => {
      if (code !== 0 || signal?.aborted) {
        resolve(null)

        return
      }

      if (samplesInBucket > 0) {
        peaks.push(scale(loudest))
      }

      resolve(peaks.length > 0 ? Uint8Array.from(peaks) : null)
    })
  })
}

function scale(sample: number): number {
  return Math.round(Math.sqrt(Math.min(sample, 32_768) / 32_768) * 255)
}

/**
 * Each file's peaks, worked out once and kept on disk under a name made from
 * its path and fingerprint, so a file that changes gets a new wave. Asking
 * again while a file is still being read shares the one ffmpeg run. A file
 * that gives no peaks isn't recorded, so a read that failed is tried again.
 */
export class WaveformCache {
  private readonly running = new Map<string, Promise<Uint8Array | null>>()

  constructor(
    private readonly directory: string,
    private readonly compute: ComputePeaks
  ) {}

  get(path: string, fingerprint: string): Promise<Uint8Array | null> {
    const key = createHash('sha1').update(`${path}\0${fingerprint}`).digest('hex')
    const existing = this.running.get(key)

    if (existing) {
      return existing
    }

    const work = this.load(key, path).finally(() => this.running.delete(key))
    this.running.set(key, work)

    return work
  }

  /** Delete entries unused for `days` days, and leftovers of interrupted writes. */
  async prune(days: number): Promise<number> {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
    let deleted = 0

    for (const name of await readdir(this.directory).catch(() => [] as string[])) {
      const path = join(this.directory, name)
      const stats = await stat(path).catch(() => null)

      if (stats && (name.endsWith('.partial') || stats.mtimeMs < cutoff)) {
        await rm(path, { force: true })
        deleted++
      }
    }

    return deleted
  }

  private async load(key: string, path: string): Promise<Uint8Array | null> {
    const stored = join(this.directory, `${key}.bin`)

    if (existsSync(stored)) {
      const now = new Date()
      await utimes(stored, now, now).catch(() => {})

      return new Uint8Array(await readFile(stored))
    }

    const peaks = await this.compute(path)

    if (!peaks) {
      return null
    }

    const temporary = `${stored}.${process.pid}.${Date.now()}.partial`

    try {
      await mkdir(this.directory, { recursive: true })
      await writeFile(temporary, peaks)
      await rename(temporary, stored)
    } catch {
      // Not keeping it only means working it out again next time.
      await rm(temporary, { force: true })
    }

    return peaks
  }
}
