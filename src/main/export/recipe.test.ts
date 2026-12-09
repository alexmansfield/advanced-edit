import { describe, expect, it } from 'vitest'
import type { Fit, LibraryFile, Project, Section } from '../../shared/api'
import { filterGraph } from './filter-graph'
import { decideFrame } from './frame'
import { buildRecipe, canvasFor, partKey, type Recipe } from './recipe'
import { EXPORT_SETTINGS } from './settings'

const file = (id: number, overrides: Partial<LibraryFile> = {}): LibraryFile => ({
  id,
  filename: `take ${id}.mov`,
  path: `/recordings/take ${id}.mov`,
  durationMs: 60_000,
  displayWidth: 1920,
  displayHeight: 1080,
  hasAudio: true,
  status: 'ok',
  usedIn: [],
  ...overrides
})

const section = (id: number, overrides: Partial<Section> = {}): Section => ({
  id,
  title: `Section ${id}`,
  notes: null,
  file: file(id),
  trimStartMs: null,
  trimEndMs: null,
  cuts: [],
  ...overrides
})

const project = (sections: Section[], overrides: Partial<Project> = {}): Project => ({
  id: 1,
  title: 'Product tour',
  description: null,
  fit: 'blur',
  chosenRatio: null,
  sections,
  ...overrides
})

function outcome(
  subject: Project,
  fingerprints: Record<number, string> = {}
): ReturnType<typeof buildRecipe> {
  const frame = decideFrame(
    subject.sections.map((entry) => ({
      id: entry.id,
      size: entry.file ? { width: entry.file.displayWidth, height: entry.file.displayHeight } : null
    })),
    subject.chosenRatio,
    EXPORT_SETTINGS.aspectTolerance
  )

  return buildRecipe(
    subject,
    subject.fit,
    frame,
    EXPORT_SETTINGS,
    (id) => fingerprints[id] ?? '100:1'
  )
}

function hashOf(subject: Project, fingerprints?: Record<number, string>): string {
  return (outcome(subject, fingerprints) as { recipe: Recipe }).recipe.hash
}

describe('canvasFor', () => {
  it('puts the long edge at the maximum and keeps both sides even', () => {
    expect(canvasFor({ width: 16, height: 9 }, 1920)).toEqual({ width: 1920, height: 1080 })
    expect(canvasFor({ width: 9, height: 16 }, 1920)).toEqual({ width: 1080, height: 1920 })
    expect(canvasFor({ width: 2388, height: 1668 }, 1920)).toEqual({ width: 1920, height: 1342 })
  })
})

describe('filterGraph', () => {
  it.each(['blur', 'bars', 'crop'] as Fit[])('%s ends in the shared format', (fit) => {
    const graph = filterGraph(fit, { width: 1920, height: 1080 }, 30)

    expect(graph.startsWith('[0:v]')).toBe(true)
    expect(graph.endsWith('fps=30,setsar=1,format=yuv420p[v]')).toBe(true)
  })
})

describe('buildRecipe', () => {
  it.each([
    [[], 'Add a section first.'],
    [[section(1), section(2, { file: null })], 'Section 2 needs a file first.'],
    [
      [section(1, { file: file(1, { status: 'missing' }) })],
      'The file for section 1 is missing. Find it, or choose another.'
    ],
    [
      [section(1), section(2, { file: file(2, { displayWidth: 1080, displayHeight: 1920 }) })],
      'Pick a frame for the project first.'
    ]
  ])('waits until it can be exported: %#', (sections, blocker) => {
    expect(outcome(project(sections))).toEqual({ blocker })
  })

  it('makes one part per section, in order, with its trim and length', () => {
    const result = outcome(
      project([section(1, { trimStartMs: 2_000, trimEndMs: 12_000 }), section(2)])
    )

    expect(result).toMatchObject({
      recipe: {
        canvas: { width: 1920, height: 1080 },
        parts: [
          {
            path: '/recordings/take 1.mov',
            ranges: [{ startMs: 2_000, endMs: 12_000 }],
            durationMs: 10_000
          },
          {
            path: '/recordings/take 2.mov',
            ranges: [{ startMs: 0, endMs: 60_000 }],
            durationMs: 60_000
          }
        ]
      }
    })
  })

  it('leaves cuts out of a part and its length', () => {
    const cuts = [
      { id: 1, startMs: 10_000, endMs: 15_000, label: 'Hotels' },
      { id: 2, startMs: 40_000, endMs: 41_000, label: null }
    ]

    expect(outcome(project([section(1, { cuts })]))).toMatchObject({
      recipe: {
        parts: [
          {
            ranges: [
              { startMs: 0, endMs: 10_000 },
              { startMs: 15_000, endMs: 40_000 },
              { startMs: 41_000, endMs: 60_000 }
            ],
            durationMs: 54_000
          }
        ]
      }
    })
  })

  it('leaves out a section that is cut out completely', () => {
    const everything = [{ id: 1, startMs: 0, endMs: 60_000, label: 'All of it' }]
    const result = outcome(project([section(1), section(2, { cuts: everything })]))

    expect(result).toMatchObject({
      recipe: { parts: [{ path: '/recordings/take 1.mov', durationMs: 60_000 }] }
    })
    expect((result as { recipe: Recipe }).recipe.parts).toHaveLength(1)
  })

  it('has nothing to export when every section is cut out completely', () => {
    const trimmedAway = section(1, { trimStartMs: 5_000, trimEndMs: 8_000 })
    const cutAway = { cuts: [{ id: 1, startMs: 4_000, endMs: 9_000, label: null }] }

    expect(outcome(project([{ ...trimmedAway, ...cutAway }]))).toEqual({
      blocker: "Every section is cut out completely, so there's nothing to export."
    })
  })

  it('changes its hash and piece key with a cut, but not with its label', () => {
    const withCut = (startMs: number, label: string | null): Project =>
      project([
        section(1, { cuts: [{ id: 1, startMs, endMs: startMs + 2_000, label }] }),
        section(2)
      ])
    const keys = (subject: Project): string[] => {
      const { recipe } = outcome(subject) as { recipe: Recipe }

      return recipe.parts.map((piece) => partKey(recipe, piece, EXPORT_SETTINGS))
    }
    const hash = hashOf(withCut(5_000, 'Hotels'))

    expect(hashOf(withCut(5_000, 'Directions'))).toBe(hash)
    expect(hashOf(withCut(6_000, 'Hotels'))).not.toBe(hash)
    expect(hashOf(project([section(1), section(2)]))).not.toBe(hash)
    expect(keys(withCut(6_000, null))[0]).not.toBe(keys(withCut(5_000, null))[0])
    expect(keys(withCut(6_000, null))[1]).toBe(keys(withCut(5_000, null))[1])
  })

  it('changes its hash with the file, its contents, the trim, the order and the fit, and nothing else', () => {
    const base = project([section(1), section(2)])
    const hash = hashOf(base)

    expect(
      hashOf(project([section(1), section(2)], { title: 'Renamed', description: 'New' }))
    ).toBe(hash)
    expect(hashOf(project([section(1, { title: 'Renamed', notes: 'x' }), section(2)]))).toBe(hash)

    expect(hashOf(project([section(1), section(2, { file: file(3) })]))).not.toBe(hash)
    expect(hashOf(base, { 2: '200:5' })).not.toBe(hash)
    expect(hashOf(project([section(1, { trimEndMs: 30_000 }), section(2)]))).not.toBe(hash)
    expect(hashOf(project([section(2), section(1)]))).not.toBe(hash)
    expect(hashOf(project([section(1), section(2)], { fit: 'bars' }))).not.toBe(hash)
    expect(
      hashOf(project([section(1), section(2)], { chosenRatio: { width: 4, height: 3 } }))
    ).not.toBe(hash)
  })
})
