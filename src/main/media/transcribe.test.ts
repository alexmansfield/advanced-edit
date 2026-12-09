import { utimes, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { temporaryDirectory } from '../test-support'
import { parseWhisperJson, pruneTranscripts, TranscriptCache, type Transcript } from './transcribe'

const segment = (from: number, to: number, text: string): object => ({
  offsets: { from, to },
  text
})

describe('parseWhisperJson', () => {
  it('reads one word per segment and drops markers and blanks', () => {
    const json = JSON.stringify({
      transcription: [
        segment(0, 0, ''),
        segment(0, 320, ' Hi,'),
        segment(320, 700, ' there.'),
        segment(900, 2000, ' [BLANK_AUDIO]')
      ]
    })

    expect(parseWhisperJson(json)).toEqual([
      { startMs: 0, endMs: 320, text: 'Hi,' },
      { startMs: 320, endMs: 700, text: 'there.' }
    ])
  })
})

describe('TranscriptCache', () => {
  const transcript: Transcript = { model: 'test', words: [{ startMs: 0, endMs: 100, text: 'Hi' }] }

  it('hears a file once, and again when it changes', async () => {
    const compute = vi.fn(async () => transcript)
    const cache = new TranscriptCache(temporaryDirectory(), 'model', compute)

    await expect(cache.get('/a.mov', '1:1')).resolves.toEqual(transcript)
    await expect(cache.get('/a.mov', '1:1')).resolves.toEqual(transcript)
    expect(compute).toHaveBeenCalledTimes(1)

    await cache.get('/a.mov', '2:2')
    expect(compute).toHaveBeenCalledTimes(2)
  })

  it('keeps nothing for a file without sound', async () => {
    const compute = vi.fn(async () => null)
    const cache = new TranscriptCache(temporaryDirectory(), 'model', compute)

    await cache.get('/silent.mov', '1:1')
    await cache.get('/silent.mov', '1:1')
    expect(compute).toHaveBeenCalledTimes(2)
  })
})

describe('pruneTranscripts', () => {
  const daysAgo = (days: number): Date => new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  it('deletes old transcripts and abandoned writes, and keeps the rest', async () => {
    const directory = temporaryDirectory()
    const file = (name: string): string => join(directory, name)
    const write = async (name: string, age: Date): Promise<void> => {
      await writeFile(file(name), '{}')
      await utimes(file(name), age, age)
    }

    await write('old.json', daysAgo(31))
    await write('recent.json', daysAgo(1))
    await write('abandoned.json.1.1.partial', daysAgo(1))
    await write('writing.json.1.2.partial', new Date())

    await expect(pruneTranscripts(directory, 30)).resolves.toBe(2)
    expect(existsSync(file('old.json'))).toBe(false)
    expect(existsSync(file('abandoned.json.1.1.partial'))).toBe(false)
    expect(existsSync(file('recent.json'))).toBe(true)
    expect(existsSync(file('writing.json.1.2.partial'))).toBe(true)
  })

  it('does nothing when no transcript was ever made', async () => {
    await expect(pruneTranscripts(join(temporaryDirectory(), 'missing'), 30)).resolves.toBe(0)
  })
})
