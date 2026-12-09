/** A stretch of a file, in milliseconds from the file's own start. */
export interface Range {
  startMs: number
  endMs: number
}

/**
 * The parts of a file a section plays: its trim window (null for the file's
 * own start or end) minus every cut. Cuts that overlap or touch count as one;
 * the parts of a cut outside the trim change nothing. Sorted by start.
 */
export function keptRanges(
  fileDurationMs: number,
  trimStartMs: number | null,
  trimEndMs: number | null,
  cuts: readonly Range[]
): Range[] {
  const windowStart = trimStartMs ?? 0
  const windowEnd = trimEndMs ?? fileDurationMs
  const kept: Range[] = []
  let cursor = windowStart

  for (const cut of mergeRanges(cuts)) {
    if (cut.endMs <= cursor || cut.startMs >= windowEnd) {
      continue
    }

    if (cut.startMs > cursor) {
      kept.push({ startMs: cursor, endMs: cut.startMs })
    }

    cursor = Math.max(cursor, cut.endMs)
  }

  if (cursor < windowEnd) {
    kept.push({ startMs: cursor, endMs: windowEnd })
  }

  return kept
}

/** How long the section plays: the total of its kept ranges. */
export function keptDuration(
  fileDurationMs: number,
  trimStartMs: number | null,
  trimEndMs: number | null,
  cuts: readonly Range[]
): number {
  return keptRanges(fileDurationMs, trimStartMs, trimEndMs, cuts).reduce(
    (total, range) => total + range.endMs - range.startMs,
    0
  )
}

/** Ranges sorted by start, with overlapping or touching ones joined. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const merged: Range[] = []

  for (const range of [...ranges].sort((a, b) => a.startMs - b.startMs)) {
    const last = merged.at(-1)

    if (last && range.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, range.endMs)
    } else {
      merged.push({ startMs: range.startMs, endMs: range.endMs })
    }
  }

  return merged
}
