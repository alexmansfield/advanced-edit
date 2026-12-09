import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { binaries, makeVideo, temporaryDirectory } from '../test-support'
import { BUCKETS_PER_SECOND, computePeaks, WaveformCache } from './waveform'

/** Two seconds of video: a tone (at lavfi's default ⅛ volume, so peaks near 90) for the first second, then silence. */
function toneThenSilence(path: string): string {
  execFileSync(binaries.ffmpeg!, [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=160x90:rate=30:duration=2',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1,apad=whole_dur=2',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    path
  ])

  return path
}

const average = (values: ArrayLike<number>): number =>
  Array.from(values).reduce((total, value) => total + value, 0) / values.length

describe.skipIf(!binaries.ffmpeg)('computePeaks', () => {
  it('gives 200 peaks a second: loud through the tone, flat through the silence', async () => {
    const path = toneThenSilence(join(temporaryDirectory(), 'tone.mp4'))

    const peaks = (await computePeaks(binaries.ffmpeg!, path))!

    expect(peaks.length).toBeGreaterThanOrEqual(2 * BUCKETS_PER_SECOND - 5)
    expect(peaks.length).toBeLessThanOrEqual(2 * BUCKETS_PER_SECOND + 5)
    expect(average(peaks.subarray(20, 180))).toBeGreaterThan(60)
    expect(average(peaks.subarray(220, 380))).toBeLessThan(5)
  })

  it('is null for a file without sound', async () => {
    const path = makeVideo(join(temporaryDirectory(), 'silent.mp4'), { withAudio: false })

    await expect(computePeaks(binaries.ffmpeg!, path)).resolves.toBeNull()
  })
})

describe('WaveformCache', () => {
  const peaks = Uint8Array.from([1, 2, 3])

  it('works a file out once and reads it back after that', async () => {
    const directory = temporaryDirectory()
    const compute = vi.fn().mockResolvedValue(peaks)

    await expect(new WaveformCache(directory, compute).get('/a.mov', '10:1')).resolves.toEqual(
      peaks
    )
    await expect(new WaveformCache(directory, compute).get('/a.mov', '10:1')).resolves.toEqual(
      peaks
    )
    expect(compute).toHaveBeenCalledTimes(1)
  })

  it('works the file out again when its fingerprint changes', async () => {
    const cache = new WaveformCache(temporaryDirectory(), vi.fn().mockResolvedValue(peaks))
    const compute = vi.fn().mockResolvedValue(peaks)
    const fresh = new WaveformCache(temporaryDirectory(), compute)

    await cache.get('/a.mov', '10:1')
    await fresh.get('/a.mov', '10:1')
    await fresh.get('/a.mov', '12:2')

    expect(compute).toHaveBeenCalledTimes(2)
  })

  it('shares one run between requests that arrive together', async () => {
    const compute = vi.fn().mockResolvedValue(peaks)
    const cache = new WaveformCache(temporaryDirectory(), compute)

    await Promise.all([cache.get('/a.mov', '1'), cache.get('/a.mov', '1')])

    expect(compute).toHaveBeenCalledTimes(1)
  })

  it('does not remember a file that gave no peaks', async () => {
    const compute = vi.fn().mockResolvedValue(null)
    const cache = new WaveformCache(temporaryDirectory(), compute)

    await expect(cache.get('/a.mov', '1')).resolves.toBeNull()
    await cache.get('/a.mov', '1')

    expect(compute).toHaveBeenCalledTimes(2)
  })
})
