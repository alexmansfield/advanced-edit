import { describe, expect, it } from 'vitest'
import type { Fit, LibraryFile, Project, Section } from '../../shared/api'
import { filterGraph } from './filter-graph'
import { decideFrame } from './frame'
import { buildRecipe, canvasFor, type Recipe } from './recipe'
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
            trimStartMs: 2_000,
            trimEndMs: 12_000,
            durationMs: 10_000
          },
          { path: '/recordings/take 2.mov', durationMs: 60_000 }
        ]
      }
    })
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
