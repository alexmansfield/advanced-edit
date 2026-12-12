import { describe, expect, it } from 'vitest'
import type { LibraryFile, Section } from '../../shared/api'
import { pieceAt, planPreview } from './preview-plan'

function file(id: number, durationMs: number, status: LibraryFile['status'] = 'ok'): LibraryFile {
  return {
    id,
    filename: `${id}.mov`,
    path: `/${id}.mov`,
    durationMs,
    displayWidth: 1920,
    displayHeight: 1080,
    hasAudio: true,
    status,
    usedIn: []
  }
}

function section(id: number, attached: LibraryFile | null, extra: Partial<Section> = {}): Section {
  return {
    id,
    title: `Section ${id}`,
    notes: null,
    file: attached,
    trimStartMs: null,
    trimEndMs: null,
    cuts: [],
    ...extra
  }
}

describe('planPreview', () => {
  it('joins each section’s kept ranges in order', () => {
    const plan = planPreview([
      section(1, file(10, 10_000), {
        trimStartMs: 1000,
        cuts: [{ id: 1, startMs: 4000, endMs: 6000, label: null }]
      }),
      section(2, file(20, 5000), { trimEndMs: 3000 })
    ])

    expect(plan.pieces).toEqual([
      { chapter: 0, fileId: 10, startMs: 1000, endMs: 4000, atMs: 0 },
      { chapter: 0, fileId: 10, startMs: 6000, endMs: 10_000, atMs: 3000 },
      { chapter: 1, fileId: 20, startMs: 0, endMs: 3000, atMs: 7000 }
    ])
    expect(plan.chapters).toEqual([
      { number: 1, title: 'Section 1', atMs: 0, durationMs: 7000 },
      { number: 2, title: 'Section 2', atMs: 7000, durationMs: 3000 }
    ])
    expect(plan.durationMs).toBe(10_000)
  })

  it('skips sections without a file or whose file is missing, keeping their numbers', () => {
    const plan = planPreview([
      section(1, null),
      section(2, file(20, 1000, 'missing')),
      section(3, file(30, 2000))
    ])

    expect(plan.skipped).toBe(2)
    expect(plan.chapters).toEqual([{ number: 3, title: 'Section 3', atMs: 0, durationMs: 2000 }])
  })
})

describe('pieceAt', () => {
  const plan = planPreview([section(1, file(10, 1000)), section(2, file(20, 1000))])

  it('finds the piece playing at a moment, the next one at a boundary', () => {
    expect(pieceAt(plan, 0)).toBe(0)
    expect(pieceAt(plan, 999)).toBe(0)
    expect(pieceAt(plan, 1000)).toBe(1)
  })

  it('holds to the last piece at the end', () => {
    expect(pieceAt(plan, 2000)).toBe(1)
  })
})
