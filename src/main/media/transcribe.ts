import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** One spoken word, in milliseconds from the file's own start. */
export interface TranscriptWord {
  startMs: number
  endMs: number
  text: string
}

export interface Transcript {
  /** The model that heard it, such as `ggml-large-v3-turbo`. */
  model: string
  words: TranscriptWord[]
}

/** Works out a file's transcript, or null when it has no sound. */
export type ComputeTranscript = (path: string) => Promise<Transcript | null>

export interface WhisperSetup {
  ffmpegPath: string
  whisperPath: string
  modelPath: string
  /** Spoken language, as whisper names it (`en`), or `auto`. */
  language: string
}

/**
 * The file's words with their times, heard by whisper.cpp on this Mac.
 * Its sound is first read out at 16 kHz mono, which is what whisper expects.
 * Resolves to null when the file has no sound; rejects when whisper fails.
 */
export function whisperTranscriber(setup: WhisperSetup): ComputeTranscript {
  return async (path) => {
    const workDirectory = await mkdtemp(join(tmpdir(), 'editor-transcribe-'))
    const wav = join(workDirectory, 'sound.wav')
    const output = join(workDirectory, 'words')

    try {
      try {
        await run(
          setup.ffmpegPath,
          ['-nostdin', '-v', 'error', '-i', path, '-map', '0:a:0', '-ac', '1', '-ar', '16000', wav],
          { timeout: 10 * 60_000 }
        )
      } catch {
        return null
      }

      // One word per segment (-ml 1, split on words) gives each word its own times.
      await run(
        setup.whisperPath,
        [
          '-m',
          setup.modelPath,
          '-f',
          wav,
          '-l',
          setup.language,
          '-ml',
          '1',
          '-sow',
          '-ojf',
          '-of',
          output,
          '-np'
        ],
        { timeout: 60 * 60_000, maxBuffer: 64 * 1024 * 1024 }
      )

      return {
        model: basename(setup.modelPath).replace(/\.bin$/, ''),
        words: parseWhisperJson(await readFile(`${output}.json`, 'utf8'))
      }
    } finally {
      await rm(workDirectory, { recursive: true, force: true })
    }
  }
}

interface WhisperSegment {
  offsets?: { from?: number; to?: number }
  text?: string
}

/**
 * Words from whisper-cli's full JSON (`-ojf`) run with `-ml 1 -sow`, where each
 * segment is one word. Markers such as `[BLANK_AUDIO]` and empty segments are
 * dropped.
 */
export function parseWhisperJson(json: string): TranscriptWord[] {
  const data = JSON.parse(json) as { transcription?: WhisperSegment[] }

  return (data.transcription ?? []).flatMap((segment): TranscriptWord[] => {
    const text = (segment.text ?? '').trim()
    const startMs = segment.offsets?.from
    const endMs = segment.offsets?.to

    if (text === '' || /^\[[^\]]*\]$/.test(text) || startMs === undefined || endMs === undefined) {
      return []
    }

    return [{ startMs, endMs: Math.max(startMs, endMs), text }]
  })
}

/**
 * Each file's transcript, worked out once and kept on disk under a name made
 * from its path, fingerprint and the model, so a changed file or a different
 * model is heard again. Asking again while a file is still being heard shares
 * the one whisper run.
 */
export class TranscriptCache {
  private readonly running = new Map<string, Promise<Transcript | null>>()

  constructor(
    private readonly directory: string,
    private readonly modelName: string,
    private readonly compute: ComputeTranscript
  ) {}

  /** The transcript already on disk, without working one out. */
  async find(path: string, fingerprint: string): Promise<Transcript | null> {
    const stored = this.storedPath(path, fingerprint)

    if (!existsSync(stored)) {
      return null
    }

    const now = new Date()
    await utimes(stored, now, now).catch(() => {})

    // The app may prune it between the check and the read.
    const contents = await readFile(stored, 'utf8').catch(() => null)

    return contents === null ? null : (JSON.parse(contents) as Transcript)
  }

  get(path: string, fingerprint: string): Promise<Transcript | null> {
    const stored = this.storedPath(path, fingerprint)
    const existing = this.running.get(stored)

    if (existing) {
      return existing
    }

    const work = this.load(stored, path, fingerprint).finally(() => this.running.delete(stored))
    this.running.set(stored, work)

    return work
  }

  private async load(
    stored: string,
    path: string,
    fingerprint: string
  ): Promise<Transcript | null> {
    const found = await this.find(path, fingerprint)

    if (found) {
      return found
    }

    const transcript = await this.compute(path)

    if (!transcript) {
      return null
    }

    const temporary = `${stored}.${process.pid}.${Date.now()}.partial`

    try {
      await mkdir(this.directory, { recursive: true })
      await writeFile(temporary, JSON.stringify(transcript))
      await rename(temporary, stored)
    } catch {
      // Not keeping it only means hearing it again next time.
      await rm(temporary, { force: true })
    }

    return transcript
  }

  private storedPath(path: string, fingerprint: string): string {
    const key = createHash('sha1')
      .update(`${path}\0${fingerprint}\0${this.modelName}`)
      .digest('hex')

    return join(this.directory, `${key}.json`)
  }
}

/** How old a half-written transcript must be before it counts as abandoned. */
const ABANDONED_WRITE_MS = 60 * 60 * 1000

/**
 * Delete transcripts unused for `days` days, and half-written ones left by a
 * run that died. Reading a transcript counts as using it. A recent
 * half-written one is left alone, since the MCP server may be writing it now.
 */
export async function pruneTranscripts(directory: string, days: number): Promise<number> {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
  const abandoned = Date.now() - ABANDONED_WRITE_MS
  let deleted = 0

  for (const name of await readdir(directory).catch(() => [] as string[])) {
    const path = join(directory, name)
    const stats = await stat(path).catch(() => null)
    const limit = name.endsWith('.partial') ? abandoned : cutoff

    if (stats && stats.mtimeMs < limit) {
      await rm(path, { force: true })
      deleted++
    }
  }

  return deleted
}
