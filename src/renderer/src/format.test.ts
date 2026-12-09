import { describe, expect, it } from 'vitest'
import { formatClock, formatDuration, formatRelative, parseClock } from './format'

describe('formatDuration', () => {
  it.each([
    [0, '0:00'],
    [83_400, '1:23'],
    [3_723_000, '1:02:03']
  ])('%i ms → %s', (ms, text) => {
    expect(formatDuration(ms)).toBe(text)
  })
})

describe('trim times', () => {
  it('formats to the tenth of a second', () => {
    expect(formatClock(65_500)).toBe('1:05.5')
    expect(formatClock(4_000)).toBe('0:04.0')
  })

  it('shows hundredths for cuts', () => {
    expect(formatClock(43_600, 2)).toBe('0:43.60')
    expect(formatClock(49_984, 2)).toBe('0:49.98')
    expect(formatClock(125_005, 2)).toBe('2:05.01')
    expect(parseClock(formatClock(49_980, 2))).toBe(49_980)
  })

  it.each([
    ['1:05.5', 65_500],
    ['65.5', 65_500],
    ['65,5', 65_500],
    ['0:01:05.5', 65_500],
    [' 4 ', 4_000]
  ])('reads %s', (text, ms) => {
    expect(parseClock(text)).toBe(ms)
  })

  it('reads an empty field as no trim and refuses what it cannot read', () => {
    expect(parseClock('')).toBeNull()
    expect(parseClock('1m5s')).toBeUndefined()
    expect(parseClock('1:5:00:00')).toBeUndefined()
  })

  it('reads back what it formats', () => {
    expect(parseClock(formatClock(151_500))).toBe(151_500)
  })
})

describe('formatRelative', () => {
  const now = Date.parse('2026-12-09T12:00:00Z')

  it('says how long ago', () => {
    expect(formatRelative('2026-12-09T11:59:30Z', now)).toBe('just now')
    expect(formatRelative('2026-12-09T11:55:00Z', now)).toBe('5 minutes ago')
    expect(formatRelative('2026-12-08T12:00:00Z', now)).toBe('yesterday')
  })
})
