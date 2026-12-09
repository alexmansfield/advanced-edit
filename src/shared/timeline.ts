import type { Range } from './cuts'

/** The stretch of a file the timeline shows, in milliseconds from the file's own start. */
export type View = Range

/** A shorter cut is almost certainly a slip of the mouse, so none is saved and dragging an edge stops there. */
export const SHORTEST_CUT_MS = 100

/** A trimmed or cut section must be at least this long to be worth keeping. */
export const SHORTEST_TRIM_MS = 500

/** Where `ms` falls across a timeline `width` pixels wide showing `view`. */
export function msToX(view: View, width: number, ms: number): number {
  return ((ms - view.startMs) / span(view)) * width
}

/** The time under pixel `x` of a timeline `width` pixels wide showing `view`. */
export function xToMs(view: View, width: number, x: number): number {
  return view.startMs + (x / Math.max(1, width)) * span(view)
}

/**
 * A view `spanMs` long that keeps `ms` at `anchor` of the way across (the
 * middle by default), slid to stay inside `bounds`. Zooming in with the
 * anchor where the pointer is keeps the thing under the pointer still.
 */
export function zoomAround(ms: number, spanMs: number, bounds: View, anchor = 0.5): View {
  const length = Math.min(spanMs, span(bounds))
  const startMs = clamp(ms - anchor * length, bounds.startMs, bounds.endMs - length)

  return { startMs, endMs: startMs + length }
}

/**
 * Slide `view` along so `ms` stays at least `marginMs` inside it, without
 * leaving `bounds` and moving at most `maxShiftMs`. Called every frame while
 * an edge is dragged against a side, it carries the view along at a steady
 * pace, so an edge can travel further than the zoomed window.
 */
export function panToKeep(
  view: View,
  ms: number,
  marginMs: number,
  bounds: View,
  maxShiftMs = Infinity
): View {
  const length = span(view)
  const margin = Math.min(marginMs, length / 2)
  let shift = 0

  if (ms < view.startMs + margin) {
    shift = ms - margin - view.startMs
  } else if (ms > view.endMs - margin) {
    shift = ms + margin - view.endMs
  }

  shift = clamp(shift, -maxShiftMs, maxShiftMs)
  const startMs = clamp(view.startMs + shift, bounds.startMs, bounds.endMs - length)

  return { startMs, endMs: startMs + length }
}

/** The view part way (`t`, 0–1) from `from` to `to`, for easing between zoom levels. */
export function blendViews(from: View, to: View, t: number): View {
  return {
    startMs: from.startMs + (to.startMs - from.startMs) * t,
    endMs: from.endMs + (to.endMs - from.endMs) * t
  }
}

/**
 * The loudest peak under each of `pixelCount` columns showing `view`. Zoomed
 * out, a column takes the loudest of many buckets; zoomed in, neighbouring
 * columns share a bucket. Columns outside the recording are 0.
 */
export function peaksForPixels(
  peaks: ArrayLike<number>,
  bucketsPerSecond: number,
  view: View,
  pixelCount: number
): number[] {
  const columns: number[] = []
  const bucketsPerMs = bucketsPerSecond / 1000

  for (let column = 0; column < pixelCount; column++) {
    const first = Math.floor(xToMs(view, pixelCount, column) * bucketsPerMs)
    const last = Math.max(first + 1, Math.ceil(xToMs(view, pixelCount, column + 1) * bucketsPerMs))
    let loudest = 0

    for (let bucket = Math.max(0, first); bucket < Math.min(last, peaks.length); bucket++) {
      loudest = Math.max(loudest, peaks[bucket])
    }

    columns.push(loudest)
  }

  return columns
}

/**
 * The range (a cut, or the trim) with its `edge` moved to `ms`: kept inside
 * the file, and never closer than `shortestMs` to its other edge.
 */
export function moveEdge(
  range: Range,
  edge: 'start' | 'end',
  ms: number,
  fileDurationMs: number,
  shortestMs = SHORTEST_CUT_MS
): Range {
  const time = Math.round(ms)

  return edge === 'start'
    ? { startMs: clamp(time, 0, range.endMs - shortestMs), endMs: range.endMs }
    : { startMs: range.startMs, endMs: clamp(time, range.startMs + shortestMs, fileDurationMs) }
}

function span(view: View): number {
  return Math.max(1, view.endMs - view.startMs)
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high))
}
