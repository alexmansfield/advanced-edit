import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** What ffprobe tells us about a video file. */
export interface Probe {
  /** Stored frame size of the first video stream, before rotation. */
  width: number
  height: number
  /** Clockwise display rotation in degrees: 0, 90, 180 or 270. */
  rotation: number
  hasAudio: boolean
  durationMs: number
}

export type ProbeFile = (path: string) => Promise<Probe | null>

const PROBE_ARGUMENTS = [
  '-v',
  'error',
  '-show_entries',
  'stream=codec_type,width,height:stream_tags=rotate:stream_side_data=rotation:format=duration',
  '-of',
  'json'
]

/**
 * A probe that runs the ffprobe at `ffprobePath`. It resolves to null for
 * anything that is not a readable video, rather than rejecting.
 */
export function ffprobe(ffprobePath: string): ProbeFile {
  return async (path) => {
    try {
      const { stdout } = await run(ffprobePath, [...PROBE_ARGUMENTS, path], {
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024
      })

      return parseProbe(stdout)
    } catch {
      return null
    }
  }
}

interface FfprobeStream {
  codec_type?: string
  width?: number
  height?: number
  tags?: { rotate?: string }
  side_data_list?: { rotation?: number }[]
}

/**
 * Read ffprobe's JSON. Null when there is no video stream or no duration,
 * which is how ffprobe describes audio files, images and non-media files.
 */
export function parseProbe(json: string): Probe | null {
  let data: { streams?: FfprobeStream[]; format?: { duration?: string } }

  try {
    data = JSON.parse(json)
  } catch {
    return null
  }

  const streams = data.streams ?? []
  const video = streams.find(
    (stream) => stream.codec_type === 'video' && stream.width && stream.height
  )
  const durationMs = Math.round(Number(data.format?.duration ?? 0) * 1000)

  if (!video || !Number.isFinite(durationMs) || durationMs <= 0) {
    return null
  }

  const rotation = Number(
    video.tags?.rotate ??
      video.side_data_list?.find((side) => side.rotation !== undefined)?.rotation ??
      0
  )

  return {
    width: video.width!,
    height: video.height!,
    rotation: (((Math.round(rotation) % 360) + 360) % 360) as Probe['rotation'],
    hasAudio: streams.some((stream) => stream.codec_type === 'audio'),
    durationMs
  }
}
