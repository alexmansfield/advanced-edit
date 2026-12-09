import type { Range } from '../shared/cuts'
import type { TranscriptWord } from '../main/media/transcribe'

/** A gap between words this long starts a new line, as does the end of a sentence. */
const LINE_BREAK_GAP_MS = 700
/** Lines stop growing at about this many words, so each keeps a useful time. */
const LONGEST_LINE_WORDS = 40

export interface MarkedWord extends TranscriptWord {
  /** False when the word falls in a cut or outside the trim, so the export leaves it out. */
  kept: boolean
}

/** Each word marked kept or not: kept when its middle falls inside a kept range. */
export function markKept(words: readonly TranscriptWord[], kept: readonly Range[]): MarkedWord[] {
  return words.map((word) => {
    const middle = (word.startMs + word.endMs) / 2

    return {
      ...word,
      kept: kept.some((range) => middle >= range.startMs && middle < range.endMs)
    }
  })
}

/**
 * The transcript as lines of `[1:05.20–1:09.84] words…`, times in the file.
 * Words the export leaves out are wrapped in `~~…~~`. A line breaks at a
 * pause or at the end of a sentence.
 */
export function transcriptLines(words: readonly MarkedWord[]): string[] {
  const lines: string[] = []
  let line: MarkedWord[] = []

  const flush = (): void => {
    if (line.length > 0) {
      lines.push(`[${clock(line[0].startMs)}–${clock(line.at(-1)!.endMs)}] ${joinMarked(line)}`)
      line = []
    }
  }

  for (const word of words) {
    const previous = line.at(-1)

    if (
      previous &&
      (word.startMs - previous.endMs >= LINE_BREAK_GAP_MS ||
        /[.?!]["')\]]?$/.test(previous.text) ||
        line.length >= LONGEST_LINE_WORDS)
    ) {
      flush()
    }

    line.push(word)
  }

  flush()

  return lines
}

function joinMarked(words: readonly MarkedWord[]): string {
  const parts: string[] = []
  let removed: string[] = []

  for (const word of words) {
    if (word.kept) {
      if (removed.length > 0) {
        parts.push(`~~${removed.join(' ')}~~`)
        removed = []
      }

      parts.push(word.text)
    } else {
      removed.push(word.text)
    }
  }

  if (removed.length > 0) {
    parts.push(`~~${removed.join(' ')}~~`)
  }

  return parts.join(' ')
}

/** `65_200` → `1:05.20`, the way the app shows a point in a file. */
export function clock(ms: number): string {
  const hundredths = Math.round(ms / 10)
  const minutes = Math.floor(hundredths / 6000)
  const seconds = ((hundredths % 6000) / 100).toFixed(2).padStart(5, '0')

  return `${minutes}:${seconds}`
}
