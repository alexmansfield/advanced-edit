import { describe, expect, it } from 'vitest'
import { standInFile, temporaryDirectory } from '../test-support'
import { mediaTargetFromUrl, parseRange, serveVideo } from './serve'

describe('parseRange', () => {
  it.each([
    ['bytes=0-', { start: 0, end: 99 }],
    ['bytes=10-19', { start: 10, end: 19 }],
    ['bytes=90-500', { start: 90, end: 99 }],
    ['bytes=-10', { start: 90, end: 99 }]
  ])('%s of 100 bytes', (header, expected) => {
    expect(parseRange(header, 100)).toEqual(expected)
  })

  it('serves the whole file when there is no usable header', () => {
    expect(parseRange(null, 100)).toBeUndefined()
    expect(parseRange('bytes=0-1,5-6', 100)).toBeUndefined()
  })

  it('cannot satisfy a range past the end', () => {
    expect(parseRange('bytes=100-', 100)).toBeNull()
    expect(parseRange('bytes=20-10', 100)).toBeNull()
  })
})

describe('serveVideo', () => {
  const file = (): string => standInFile(temporaryDirectory(), 'clip.MOV', '0123456789')

  it('answers a range with just those bytes so the player can seek', async () => {
    const response = serveVideo(file(), 'bytes=2-5')

    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(response.headers.get('content-type')).toBe('video/mp4')
    expect(await response.text()).toBe('2345')
  })

  it('answers without a range with the whole file', async () => {
    const response = serveVideo(file(), null)

    expect(response.status).toBe(200)
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(await response.text()).toBe('0123456789')
  })

  it('answers 416 past the end and 404 for a missing file', () => {
    expect(serveVideo(file(), 'bytes=50-').status).toBe(416)
    expect(serveVideo('/nonexistent/clip.mov', null).status).toBe(404)
  })
})

describe('mediaTargetFromUrl', () => {
  it('reads library files and exports by id', () => {
    expect(mediaTargetFromUrl('media://file/12')).toEqual({ kind: 'file', id: 12 })
    expect(mediaTargetFromUrl('media://export/3')).toEqual({ kind: 'export', id: 3 })
  })

  it.each([
    'media://file/../../etc/passwd',
    'media://file/%2Fetc%2Fpasswd',
    'media://file/12/extra',
    'media://other/12',
    'file:///etc/passwd',
    'nonsense'
  ])('refuses %s', (url) => {
    expect(mediaTargetFromUrl(url)).toBeNull()
  })
})
