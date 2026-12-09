import { describe, expect, it } from 'vitest'
import {
  moveEdge,
  msToX,
  panToKeep,
  peaksForPixels,
  SHORTEST_TRIM_MS,
  xToMs,
  zoomAround
} from './timeline'

const file = { startMs: 0, endMs: 60_000 }

describe('msToX and xToMs', () => {
  it('map a time to a pixel and back', () => {
    const view = { startMs: 10_000, endMs: 14_000 }

    expect(msToX(view, 800, 12_000)).toBe(400)
    expect(xToMs(view, 800, 400)).toBe(12_000)
    expect(xToMs(view, 800, msToX(view, 800, 13_337))).toBeCloseTo(13_337)
  })
})

describe('zoomAround', () => {
  it('centres the window on the time', () => {
    expect(zoomAround(30_000, 4_000, file)).toEqual({ startMs: 28_000, endMs: 32_000 })
  })

  it('keeps the time at the anchor, so it stays under the pointer', () => {
    expect(zoomAround(30_000, 4_000, file, 0.25)).toEqual({ startMs: 29_000, endMs: 33_000 })
  })

  it('slides inside the file at its start and end', () => {
    expect(zoomAround(500, 4_000, file)).toEqual({ startMs: 0, endMs: 4_000 })
    expect(zoomAround(59_800, 4_000, file)).toEqual({ startMs: 56_000, endMs: 60_000 })
  })

  it('shows the whole file when it is shorter than the window', () => {
    expect(zoomAround(1_000, 4_000, { startMs: 0, endMs: 3_000 })).toEqual({
      startMs: 0,
      endMs: 3_000
    })
  })
})

describe('panToKeep', () => {
  const view = { startMs: 10_000, endMs: 14_000 }

  it('leaves the view alone while the time is well inside', () => {
    expect(panToKeep(view, 12_000, 400, file)).toEqual(view)
  })

  it('slides along when the time nears either side', () => {
    expect(panToKeep(view, 13_900, 400, file)).toEqual({ startMs: 10_300, endMs: 14_300 })
    expect(panToKeep(view, 10_100, 400, file)).toEqual({ startMs: 9_700, endMs: 13_700 })
  })

  it('moves no further than the step allows, and stays inside the file', () => {
    expect(panToKeep(view, 14_000, 400, file, 50)).toEqual({ startMs: 10_050, endMs: 14_050 })
    expect(panToKeep({ startMs: 0, endMs: 4_000 }, 0, 400, file)).toEqual({
      startMs: 0,
      endMs: 4_000
    })
  })
})

describe('peaksForPixels', () => {
  // 10 buckets a second: bucket n covers n × 100 ms.
  const peaks = Uint8Array.from([10, 20, 30, 40, 250, 60, 70, 80, 90, 100])

  it('takes the loudest of many buckets per pixel when zoomed out', () => {
    expect(peaksForPixels(peaks, 10, { startMs: 0, endMs: 1_000 }, 2)).toEqual([250, 100])
  })

  it('spreads one bucket over several pixels when zoomed in', () => {
    expect(peaksForPixels(peaks, 10, { startMs: 400, endMs: 600 }, 4)).toEqual([250, 250, 60, 60])
  })

  it('is silent outside the recording', () => {
    expect(peaksForPixels(peaks, 10, { startMs: 900, endMs: 1_100 }, 2)).toEqual([100, 0])
  })
})

describe('moveEdge', () => {
  const cut = { startMs: 5_000, endMs: 8_000 }

  it('moves the chosen edge to the nearest millisecond', () => {
    expect(moveEdge(cut, 'start', 4_321.6, 60_000)).toEqual({ startMs: 4_322, endMs: 8_000 })
    expect(moveEdge(cut, 'end', 9_000, 60_000)).toEqual({ startMs: 5_000, endMs: 9_000 })
  })

  it('stays inside the file', () => {
    expect(moveEdge(cut, 'start', -200, 60_000)).toEqual({ startMs: 0, endMs: 8_000 })
    expect(moveEdge(cut, 'end', 70_000, 60_000)).toEqual({ startMs: 5_000, endMs: 60_000 })
  })

  it('keeps the cut at least a tenth of a second long', () => {
    expect(moveEdge(cut, 'start', 9_000, 60_000)).toEqual({ startMs: 7_900, endMs: 8_000 })
    expect(moveEdge(cut, 'end', 1_000, 60_000)).toEqual({ startMs: 5_000, endMs: 5_100 })
  })

  it('keeps a trim to the length it is given', () => {
    expect(moveEdge(cut, 'start', 9_000, 60_000, SHORTEST_TRIM_MS)).toEqual({
      startMs: 7_500,
      endMs: 8_000
    })
  })
})
