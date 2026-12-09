import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { binaries, makeVideo, standInFile, temporaryDirectory } from '../test-support'
import { ffprobe, parseProbe } from './probe'

const output = (streams: object[], duration = '12.345'): string =>
  JSON.stringify({ streams, format: { duration } })

describe('parseProbe', () => {
  it('reads size, sound and duration from the first video stream', () => {
    const probe = parseProbe(
      output([{ codec_type: 'audio' }, { codec_type: 'video', width: 1920, height: 1080 }])
    )

    expect(probe).toEqual({
      width: 1920,
      height: 1080,
      rotation: 0,
      hasAudio: true,
      durationMs: 12_345
    })
  })

  it('reads rotation from side data and turns negative angles clockwise', () => {
    const probe = parseProbe(
      output([
        { codec_type: 'video', width: 1920, height: 1080, side_data_list: [{ rotation: -90 }] }
      ])
    )

    expect(probe).toMatchObject({ rotation: 270, hasAudio: false })
  })

  it('reads rotation from the older rotate tag', () => {
    const probe = parseProbe(
      output([{ codec_type: 'video', width: 1920, height: 1080, tags: { rotate: '90' } }])
    )

    expect(probe?.rotation).toBe(90)
  })

  it('refuses audio-only files, files without a duration and garbage', () => {
    expect(parseProbe(output([{ codec_type: 'audio' }]))).toBeNull()
    expect(parseProbe(output([{ codec_type: 'video', width: 10, height: 10 }], '0'))).toBeNull()
    expect(parseProbe('not json')).toBeNull()
  })
})

describe.skipIf(!binaries.ffmpeg || !binaries.ffprobe)('ffprobe on real files', () => {
  it('reads a video made by ffmpeg', async () => {
    const video = makeVideo(join(temporaryDirectory(), 'pattern.mp4'), {
      seconds: 2,
      size: '640x360'
    })

    const probe = await ffprobe(binaries.ffprobe!)(video)

    expect(probe).toMatchObject({ width: 640, height: 360, rotation: 0, hasAudio: true })
    expect(probe!.durationMs).toBeGreaterThan(1_900)
  })

  it('answers null for a file that is not a video', async () => {
    const notes = standInFile(temporaryDirectory(), 'notes.mov', 'not really a movie')

    expect(await ffprobe(binaries.ffprobe!)(notes)).toBeNull()
  })
})
