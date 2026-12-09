/** How exports are made. Tests pass their own, smaller `maxLongEdge`. */
export interface ExportSettings {
  /** The output's long edge in pixels; the short edge follows the frame. */
  maxLongEdge: number
  fps: number
  /** x264 quality: lower is better and bigger. 18 is visually lossless for screen recordings. */
  crf: number
  /** Integrated loudness target in LUFS. */
  loudness: number
  /** How far apart two shapes may be (relative) and still count as one. */
  aspectTolerance: number
  /** Cached pieces unused for this long are deleted at startup. */
  mezzanineTtlDays: number
}

export const EXPORT_SETTINGS: ExportSettings = {
  maxLongEdge: 1920,
  fps: 30,
  crf: 18,
  loudness: -16,
  aspectTolerance: 0.02,
  mezzanineTtlDays: 14
}

/**
 * Bumped whenever the way a piece is encoded changes, so cached pieces and
 * the out-of-date check stop matching anything made the old way.
 */
export const ENCODER_VERSION = 2 // 2: parts became ranges (cuts)
