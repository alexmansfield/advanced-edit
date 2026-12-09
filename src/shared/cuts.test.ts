import { describe, expect, it } from 'vitest'
import { keptDuration, keptRanges } from './cuts'

const cut = (startMs: number, endMs: number): { startMs: number; endMs: number } => ({
  startMs,
  endMs
})

describe('keptRanges', () => {
  it('is the whole trim window without cuts', () => {
    expect(keptRanges(10_000, null, null, [])).toEqual([cut(0, 10_000)])
    expect(keptRanges(10_000, 1_000, 8_000, [])).toEqual([cut(1_000, 8_000)])
  })

  it('leaves out a cut inside the window', () => {
    expect(keptRanges(10_000, null, null, [cut(4_000, 6_000)])).toEqual([
      cut(0, 4_000),
      cut(6_000, 10_000)
    ])
  })

  it('treats overlapping and touching cuts as one, in any order', () => {
    expect(
      keptRanges(10_000, null, null, [cut(5_000, 7_000), cut(2_000, 4_000), cut(3_000, 5_000)])
    ).toEqual([cut(0, 2_000), cut(7_000, 10_000)])
  })

  it('ignores the parts of cuts outside the trim', () => {
    expect(keptRanges(10_000, 2_000, 8_000, [cut(1_000, 3_000), cut(7_000, 9_000)])).toEqual([
      cut(3_000, 7_000)
    ])
    expect(keptRanges(10_000, 2_000, 8_000, [cut(0, 1_000), cut(9_000, 10_000)])).toEqual([
      cut(2_000, 8_000)
    ])
  })

  it('can cut the very start or end', () => {
    expect(keptRanges(10_000, null, null, [cut(0, 1_000), cut(9_000, 10_000)])).toEqual([
      cut(1_000, 9_000)
    ])
  })

  it('adds up what is kept', () => {
    expect(keptDuration(105_878, null, null, [cut(43_600, 49_980)])).toBe(99_498)
  })
})
