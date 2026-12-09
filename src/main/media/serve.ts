import { createReadStream, statSync } from 'node:fs'
import { extname } from 'node:path'
import { Readable } from 'node:stream'

export interface ByteRange {
  start: number
  /** Inclusive. */
  end: number
}

/**
 * Chromium's demuxer reads QuickTime files as MP4, and it reports
 * `video/quicktime` as unplayable, so every video is served as `video/mp4`.
 */
const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/mp4'
}

/**
 * The bytes one `Range` header asks for in a file of `size` bytes. Undefined
 * when there is no usable header (serve the whole file); null when the range
 * can't be satisfied (answer 416). Only single ranges are supported, which
 * is all a `<video>` element sends.
 */
export function parseRange(header: string | null, size: number): ByteRange | null | undefined {
  if (!header) {
    return undefined
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())

  if (!match || (match[1] === '' && match[2] === '')) {
    return undefined
  }

  let start: number
  let end: number

  if (match[1] === '') {
    const suffixLength = Number(match[2])
    start = Math.max(0, size - suffixLength)
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1)
  }

  if (size === 0 || start >= size || start > end) {
    return null
  }

  return { start, end }
}

/**
 * Answer a request for the video at `path`, honouring `Range` so the player
 * can seek. Streams from disk, so large files never sit in memory.
 */
export function serveVideo(path: string, rangeHeader: string | null): Response {
  const stats = statSync(path, { throwIfNoEntry: false })

  if (!stats?.isFile()) {
    return new Response('Not found', { status: 404 })
  }

  const size = stats.size
  const range = parseRange(rangeHeader, size)
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
  })

  if (range === null) {
    headers.set('Content-Range', `bytes */${size}`)

    return new Response(null, { status: 416, headers })
  }

  const { start, end } = range ?? { start: 0, end: size - 1 }
  headers.set('Content-Length', String(end - start + 1))

  if (range) {
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
  }

  const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream

  return new Response(body, { status: range ? 206 : 200, headers })
}

/** What a `media://` URL asks for: a library file or an export, by id. */
export interface MediaTarget {
  kind: 'file' | 'export'
  id: number
}

/**
 * Read a `media://` URL: `media://file/12` or `media://export/3`. Null for
 * anything else, so a page can't ask for arbitrary paths.
 */
export function mediaTargetFromUrl(url: string): MediaTarget | null {
  let parsed: URL

  try {
    parsed = new URL(url)
  } catch {
    return null
  }

  const match = /^\/(\d+)$/.exec(parsed.pathname)

  if (parsed.protocol !== 'media:' || !match) {
    return null
  }

  if (parsed.host !== 'file' && parsed.host !== 'export') {
    return null
  }

  return { kind: parsed.host, id: Number(match[1]) }
}
