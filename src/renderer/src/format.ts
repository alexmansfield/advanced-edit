/** `83_400` → `1:23`; an hour or more → `1:02:03`. */
export function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.round(milliseconds / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')

  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`
}

/** A trim point to the tenth of a second: `65_500` → `1:05.5`. */
export function formatClock(milliseconds: number): string {
  const tenths = Math.round(milliseconds / 100)
  const minutes = Math.floor(tenths / 600)
  const seconds = ((tenths % 600) / 10).toFixed(1).padStart(4, '0')

  return `${minutes}:${seconds}`
}

/**
 * Read a typed time as milliseconds: `1:05.5`, `65.5`, `0:01:05,5`. Empty
 * means "no trim here" (null). Undefined when it can't be read.
 */
export function parseClock(text: string): number | null | undefined {
  const value = text.trim()

  if (value === '') {
    return null
  }

  const match = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d+(?:[.,]\d+)?)$/.exec(value)

  if (!match) {
    return undefined
  }

  const seconds =
    Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3].replace(',', '.'))

  return Math.round(seconds * 1000)
}

/** The length a section plays for, given its file's length and its trim. */
export function trimmedDuration(
  fileDurationMs: number,
  trimStartMs: number | null,
  trimEndMs: number | null
): number {
  return (trimEndMs ?? fileDurationMs) - (trimStartMs ?? 0)
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60]
]

/** "5 minutes ago", "yesterday"; anything under a minute is "just now". */
export function formatRelative(iso: string, now = Date.now()): string {
  const seconds = (new Date(iso).getTime() - now) / 1000

  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) {
      return relative.format(Math.round(seconds / size), unit)
    }
  }

  return 'just now'
}
