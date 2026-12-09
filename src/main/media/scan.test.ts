import { describe, expect, it } from 'vitest'
import { binaries, makeVideo, temporaryDirectory } from '../test-support'
import { findQuietStretches, grabFrame, parseDetections } from './scan'
import { join } from 'node:path'

describe('parseDetections', () => {
  const window = { startMs: 10_000, endMs: 40_000 }

  it('pairs starts and ends into ranges in the file’s time', () => {
    const log = [
      '[silencedetect @ 0x1] silence_start: 1.5',
      '[silencedetect @ 0x1] silence_end: 2.75 | silence_duration: 1.25',
      '[silencedetect @ 0x1] silence_start: 8',
      '[silencedetect @ 0x1] silence_end: 9.1 | silence_duration: 1.1'
    ].join('\n')

    expect(parseDetections(log, 'silence_start', 'silence_end', window)).toEqual([
      { startMs: 11_500, endMs: 12_750 },
      { startMs: 18_000, endMs: 19_100 }
    ])
  })

  it('runs a stretch still open at the end to the window’s end', () => {
    const log = '[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 25.2'

    expect(
      parseDetections(
        log,
        'lavfi.freezedetect.freeze_start',
        'lavfi.freezedetect.freeze_end',
        window
      )
    ).toEqual([{ startMs: 35_200, endMs: 40_000 }])
  })
})

describe.skipIf(!binaries.ffmpeg)('with ffmpeg', () => {
  it('finds no quiet stretch in a steady tone, and grabs a JPEG', async () => {
    const video = makeVideo(join(temporaryDirectory(), 'tone.mp4'), { seconds: 2 })
    const window = { startMs: 0, endMs: 2000 }

    await expect(
      findQuietStretches(binaries.ffmpeg!, video, {
        window,
        shortestMs: 300,
        noiseDb: -35,
        hasAudio: true
      })
    ).resolves.toEqual([])

    const frame = await grabFrame(binaries.ffmpeg!, video, 500, 160)
    expect(frame.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
  })

  it('treats a file without sound as quiet throughout', async () => {
    const window = { startMs: 1000, endMs: 3000 }

    await expect(
      findQuietStretches(binaries.ffmpeg!, '/unused.mp4', {
        window,
        shortestMs: 300,
        noiseDb: -35,
        hasAudio: false
      })
    ).resolves.toEqual([window])
  })
})
