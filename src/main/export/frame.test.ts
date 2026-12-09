import { describe, expect, it } from 'vitest'
import { ratioLabel, ratiosMatch, reduceRatio } from '../../shared/aspect-ratio'
import { decideFrame, frameOptions, presentFrame } from './frame'

const TOLERANCE = 0.02
const section = (
  id: number,
  width?: number,
  height?: number
): { id: number; size: { width: number; height: number } | null } => ({
  id,
  size: width && height ? { width, height } : null
})

describe('aspect ratios', () => {
  it.each([
    [1920, 1080, '16:9'],
    [1080, 1920, '9:16'],
    [2048, 1536, '4:3'],
    [2560, 1600, '16:10'],
    [2532, 1170, '19.5:9'],
    [2388, 1668, '1.43:1'],
    [1668, 2388, '1:1.43']
  ])('%i×%i is %s', (width, height, label) => {
    expect(ratioLabel({ width, height })).toBe(label)
  })

  it('counts iPads that differ by a sliver as one shape', () => {
    expect(
      ratiosMatch({ width: 2388, height: 1668 }, { width: 2360, height: 1640 }, TOLERANCE)
    ).toBe(true)
    expect(
      ratiosMatch({ width: 1920, height: 1080 }, { width: 2048, height: 1536 }, TOLERANCE)
    ).toBe(false)
  })

  it('reduces to lowest terms', () => {
    expect(reduceRatio({ width: 1920, height: 1080 })).toEqual({ width: 16, height: 9 })
  })
})

describe('decideFrame', () => {
  it('has no frame while no section has a file', () => {
    expect(decideFrame([section(1), section(2)], null, TOLERANCE)).toMatchObject({
      status: 'pending',
      ratio: null
    })
  })

  it('follows files of one shape without asking', () => {
    const frame = decideFrame([section(1, 1920, 1080), section(2, 1280, 720)], null, TOLERANCE)

    expect(frame).toMatchObject({ status: 'automatic', ratio: { width: 1920, height: 1080 } })
  })

  it('ignores a section still waiting for its file', () => {
    expect(decideFrame([section(1, 1920, 1080), section(2)], null, TOLERANCE).status).toBe(
      'automatic'
    )
  })

  it('waits for a pick when shapes differ, grouping sections by shape', () => {
    const frame = decideFrame(
      [section(1, 1920, 1080), section(2, 1080, 1920), section(3, 1280, 720)],
      null,
      TOLERANCE
    )

    expect(frame.status).toBe('needs-choice')
    expect(presentFrame(frame).groups).toEqual([
      { label: '16:9', sectionIds: [1, 3] },
      { label: '9:16', sectionIds: [2] }
    ])
  })

  it('offers each recorded shape, most sections first, plus 16:9', () => {
    const frame = decideFrame(
      [section(1, 2048, 1536), section(2, 1080, 1920), section(3, 1080, 1920)],
      null,
      TOLERANCE
    )

    expect(frameOptions(frame).map(ratioLabel)).toEqual(['9:16', '4:3', '16:9'])
  })

  it('uses a picked frame whatever the files are', () => {
    const frame = decideFrame(
      [section(1, 1080, 1920), section(2, 1920, 1080)],
      { width: 4, height: 3 },
      TOLERANCE
    )

    expect(frame).toMatchObject({ status: 'chosen', ratio: { width: 4, height: 3 } })
  })
})
