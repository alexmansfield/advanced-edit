import { createHash } from 'node:crypto'
import type { Fit, Project } from '../../shared/api'
import type { AspectRatio } from '../../shared/aspect-ratio'
import { keptRanges, type Range } from '../../shared/cuts'
import type { FrameDecision } from './frame'
import { ENCODER_VERSION, type ExportSettings } from './settings'

/**
 * The output size: the frame's shape with its long edge at the maximum,
 * both sides even because H.264 in 4:2:0 needs them so.
 */
export interface Canvas {
  width: number
  height: number
}

/**
 * One section's piece of an export: which file on disk and which stretches
 * of it play, in order (the trim window minus the cuts). The fingerprint
 * (size and modification time when last read) stands in for the file's
 * contents, so a file edited in place counts as a different source.
 */
export interface Part {
  path: string
  fingerprint: string
  ranges: Range[]
  /** How long the piece plays: the ranges added up. */
  durationMs: number
}

/** Everything an export is made from. Two exports with the same hash are the same video. */
export interface Recipe {
  canvas: Canvas
  fit: Fit
  parts: Part[]
  hash: string
}

export type RecipeOutcome = { recipe: Recipe } | { blocker: string }

export function canvasFor(ratio: AspectRatio, maxLongEdge: number): Canvas {
  const even = (value: number): number => Math.max(2, 2 * Math.round(value / 2))

  return ratio.width >= ratio.height
    ? { width: even(maxLongEdge), height: even((maxLongEdge * ratio.height) / ratio.width) }
    : { width: even((maxLongEdge * ratio.width) / ratio.height), height: even(maxLongEdge) }
}

/**
 * The recipe for exporting the project as it stands, or what stops it: a
 * section without a file, a file that's missing, or a frame nobody picked.
 * Fingerprints come from the library (`fingerprintOf`), keyed by file id.
 */
export function buildRecipe(
  project: Project,
  fit: Fit,
  frame: FrameDecision,
  settings: ExportSettings,
  fingerprintOf: (libraryFileId: number) => string
): RecipeOutcome {
  if (project.sections.length === 0) {
    return { blocker: 'Add a section first.' }
  }

  const parts: Part[] = []

  for (const [index, section] of project.sections.entries()) {
    const number = index + 1

    if (!section.file) {
      return { blocker: `Section ${number} needs a file first.` }
    }

    if (section.file.status === 'missing') {
      return { blocker: `The file for section ${number} is missing. Find it, or choose another.` }
    }

    const ranges = keptRanges(
      section.file.durationMs,
      section.trimStartMs,
      section.trimEndMs,
      section.cuts
    )

    // A section cut out completely plays nothing, so it adds nothing.
    if (ranges.length === 0) {
      continue
    }

    parts.push({
      path: section.file.path,
      fingerprint: fingerprintOf(section.file.id),
      ranges,
      durationMs: ranges.reduce((total, range) => total + range.endMs - range.startMs, 0)
    })
  }

  if (parts.length === 0) {
    return { blocker: "Every section is cut out completely, so there's nothing to export." }
  }

  if (!frame.ratio || (frame.status !== 'automatic' && frame.status !== 'chosen')) {
    return { blocker: 'Pick a frame for the project first.' }
  }

  const canvas = canvasFor(frame.ratio, settings.maxLongEdge)
  const shared = sharedSettings(canvas, fit, settings)

  return {
    recipe: { canvas, fit, parts, hash: sha1({ ...shared, parts: parts.map(sourceOf) }) }
  }
}

/**
 * The cache key of one part's normalized piece: its source and ranges plus
 * every setting that shaped its pixels and sound. Which section it belongs
 * to doesn't matter, so moving a section reuses its piece.
 */
export function partKey(recipe: Recipe, part: Part, settings: ExportSettings): string {
  return sha1({ ...sharedSettings(recipe.canvas, recipe.fit, settings), part: sourceOf(part) })
}

function sharedSettings(canvas: Canvas, fit: Fit, settings: ExportSettings): object {
  return {
    version: ENCODER_VERSION,
    width: canvas.width,
    height: canvas.height,
    fit,
    fps: settings.fps,
    crf: settings.crf,
    loudness: settings.loudness
  }
}

function sourceOf(part: Part): object {
  return {
    path: part.path,
    fingerprint: part.fingerprint,
    ranges: part.ranges.map((range) => [range.startMs, range.endMs])
  }
}

/** Objects are built in a fixed key order above, so JSON is stable. */
function sha1(value: object): string {
  return createHash('sha1').update(JSON.stringify(value)).digest('hex')
}
