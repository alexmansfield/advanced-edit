import type { Section } from '../../shared/api'
import { keptRanges } from '../../shared/cuts'

/** One unbroken stretch of a file, as the preview plays it. */
export interface PreviewPiece {
  /** Index into the plan's chapters. */
  chapter: number
  fileId: number
  /** Where the stretch starts and ends in its file. */
  startMs: number
  endMs: number
  /** Where the stretch starts in the whole preview. */
  atMs: number
}

/** A section as the preview's timeline marks it. */
export interface PreviewChapter {
  /** The section's place in the project, from 1. */
  number: number
  title: string
  atMs: number
  durationMs: number
}

export interface PreviewPlan {
  pieces: PreviewPiece[]
  chapters: PreviewChapter[]
  durationMs: number
  /** Sections left out because they have no file or their file is missing. */
  skipped: number
}

/**
 * The project as one timeline, the way the export joins it: each section's
 * kept ranges (its trim, less its cuts) one after another, in section order.
 */
export function planPreview(sections: readonly Section[]): PreviewPlan {
  const pieces: PreviewPiece[] = []
  const chapters: PreviewChapter[] = []
  let atMs = 0
  let skipped = 0

  sections.forEach((section, index) => {
    const file = section.file

    if (!file || file.status === 'missing') {
      skipped++

      return
    }

    const ranges = keptRanges(file.durationMs, section.trimStartMs, section.trimEndMs, section.cuts)
    const chapterStart = atMs

    for (const range of ranges) {
      pieces.push({ chapter: chapters.length, fileId: file.id, ...range, atMs })
      atMs += range.endMs - range.startMs
    }

    if (atMs > chapterStart) {
      chapters.push({
        number: index + 1,
        title: section.title,
        atMs: chapterStart,
        durationMs: atMs - chapterStart
      })
    }
  })

  return { pieces, chapters, durationMs: atMs, skipped }
}

/** The piece playing at `atMs` in the preview (the last one at or past the end). */
export function pieceAt(plan: PreviewPlan, atMs: number): number {
  const index = plan.pieces.findIndex((piece) => atMs < piece.atMs + piece.endMs - piece.startMs)

  return index === -1 ? plan.pieces.length - 1 : index
}
