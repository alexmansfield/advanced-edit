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

/**
 * A point in a file, to the tenth of a second (`65_500` → `1:05.5`) or, with
 * `digits` 2, the hundredth (`43_600` → `0:43.60`), as cuts need.
 */
export function formatClock(milliseconds: number, digits: 1 | 2 = 1): string {
  const steps = 10 ** digits
  const units = Math.round((milliseconds / 1000) * steps)
  const minutes = Math.floor(units / (60 * steps))
  const seconds = ((units % (60 * steps)) / steps).toFixed(digits).padStart(3 + digits, '0')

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
