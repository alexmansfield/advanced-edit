import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ffprobe } from '../media/probe'
import { binaries, makeVideo, temporaryDirectory } from '../test-support'
import { ExportCancelled, ExportFailed, ffmpegEncoder, playableRanges } from './ffmpeg'
import type { Part } from './recipe'
import { EXPORT_SETTINGS } from './settings'

const canvas = { width: 320, height: 180 }
/** The part playing `ranges` of the file (all of it when none are given). */
const part = (
  path: string,
  durationMs: number,
  ranges: [number, number][] = [[0, durationMs]]
): Part => ({
  path,
  fingerprint: '',
  ranges: ranges.map(([startMs, endMs]) => ({ startMs, endMs })),
  durationMs: ranges.reduce((total, [start, end]) => total + end - start, 0)
})

/** Streams of a finished file, as ffprobe sees them. */
function streams(path: string): {
  codec_type: string
  width?: number
  height?: number
  r_frame_rate?: string
  channels?: number
}[] {
  const json = execFileSync(binaries.ffprobe!, [
    '-v',
    'error',
    '-show_streams',
    '-of',
    'json',
    path
  ]).toString()

  return JSON.parse(json).streams
}

describe.skipIf(!binaries.ffmpeg || !binaries.ffprobe)('ffmpeg encoder', () => {
  const probe = ffprobe(binaries.ffprobe!)
  const encoder = ffmpegEncoder(binaries.ffmpeg!, probe, { ...EXPORT_SETTINGS, maxLongEdge: 320 })

  it('turns landscape, portrait and silent clips into one video of the canvas with sound', async () => {
    const directory = temporaryDirectory()
    const landscape = makeVideo(join(directory, 'landscape.mp4'), { seconds: 2, size: '640x360' })
    const portrait = makeVideo(join(directory, 'portrait.mp4'), { seconds: 2, size: '180x320' })
    const silent = makeVideo(join(directory, 'silent.mp4'), {
      seconds: 2,
      size: '640x360',
      withAudio: false
    })
    const pieces = [join(directory, 'a.mp4'), join(directory, 'b.mp4'), join(directory, 'c.mp4')]

    await encoder.normalize(part(landscape, 2000, [[500, 2000]]), pieces[0], canvas, 'blur')
    await encoder.normalize(part(portrait, 2000), pieces[1], canvas, 'bars')
    await encoder.normalize(part(silent, 2000), pieces[2], canvas, 'crop')
    const output = join(directory, 'joined.mp4')
    await encoder.concat(pieces, output)

    const video = streams(output).find((stream) => stream.codec_type === 'video')!
    const audio = streams(output).find((stream) => stream.codec_type === 'audio')!
    expect(video).toMatchObject({ width: 320, height: 180, r_frame_rate: '30/1' })
    expect(audio.channels).toBe(2)
    expect((await probe(output))!.durationMs).toBeGreaterThan(5_300)
    expect((await probe(output))!.durationMs).toBeLessThan(5_800)
  })

  it('leaves cuts out, with and without sound', async () => {
    const directory = temporaryDirectory()
    const spoken = makeVideo(join(directory, 'spoken.mp4'), { seconds: 6, size: '640x360' })
    const silent = makeVideo(join(directory, 'silent.mp4'), {
      seconds: 6,
      size: '640x360',
      withAudio: false
    })

    for (const [name, clip] of [
      ['a.mp4', spoken],
      ['b.mp4', silent]
    ]) {
      const output = join(directory, name)
      await encoder.normalize(
        part(clip, 6000, [
          [0, 1500],
          [2500, 4000],
          [5000, 6000]
        ]),
        output,
        canvas,
        'blur'
      )

      const facts = (await probe(output))!
      expect(facts.hasAudio).toBe(true)
      expect(facts.durationMs).toBeGreaterThan(3_850)
      expect(facts.durationMs).toBeLessThan(4_150)
    }
  })

  it('reports progress up to 1', async () => {
    const directory = temporaryDirectory()
    const clip = makeVideo(join(directory, 'clip.mp4'), { seconds: 3 })
    const fractions: number[] = []

    await encoder.normalize(part(clip, 3000), join(directory, 'piece.mp4'), canvas, 'blur', {
      onProgress: (fraction) => fractions.push(fraction)
    })

    expect(fractions.at(-1)).toBe(1)
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions)
  })

  it('stops when cancelled', async () => {
    const directory = temporaryDirectory()
    const clip = makeVideo(join(directory, 'long.mp4'), { seconds: 20, size: '1280x720' })
    const controller = new AbortController()
    const output = join(directory, 'piece.mp4')

    const run = encoder.normalize(
      part(clip, 20_000),
      output,
      { width: 1920, height: 1080 },
      'blur',
      {
        signal: controller.signal,
        onProgress: () => controller.abort()
      }
    )

    await expect(run).rejects.toBeInstanceOf(ExportCancelled)
  })

  it('fails with a message for the person when a file is not a video', async () => {
    const directory = temporaryDirectory()

    await expect(
      encoder.normalize(
        part(join(directory, 'gone.mov'), 1000),
        join(directory, 'x.mp4'),
        canvas,
        'blur'
      )
    ).rejects.toBeInstanceOf(ExportFailed)
    expect(existsSync(join(directory, 'x.mp4'))).toBe(false)
  })
})

describe('playableRanges', () => {
  it('clamps the ranges to the file as it is', () => {
    expect(
      playableRanges(
        part('/take.mov', 10_000, [
          [0, 4_000],
          [6_000, 12_000]
        ]),
        9_000
      )
    ).toEqual([
      { startMs: 0, endMs: 4_000 },
      { startMs: 6_000, endMs: 9_000 }
    ])
  })

  it('refuses, rather than playing the whole file, when nothing of the part is left', () => {
    expect(() => playableRanges(part('/take.mov', 10_000, [[8_000, 10_000]]), 7_000)).toThrow(
      ExportFailed
    )
  })
})
