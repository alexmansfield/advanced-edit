import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../database'
import { Library } from '../library/library'
import { fakeProbe, standInFile, temporaryDirectory } from '../test-support'
import { Projects } from './projects'
import { Sections } from './sections'

describe('Sections', () => {
  let database: DatabaseSync
  let library: Library
  let projects: Projects
  let sections: Sections
  let projectId: number
  let durations: Record<string, number>
  let directory: string

  beforeEach(() => {
    database = openDatabase(':memory:')
    durations = {}
    directory = temporaryDirectory()
    library = new Library(database, fakeProbe(durations))
    projects = new Projects(database, library)
    sections = new Sections(database, library)
    projectId = projects.create('Product tour', null)
  })

  /** A file in the library, `seconds` long. */
  async function libraryFile(name: string, seconds = 60): Promise<number> {
    const path = standInFile(directory, name)
    durations[path] = seconds
    const { added } = await library.add([path])

    return added[0].id
  }

  const titles = (): string[] => projects.get(projectId).sections.map((section) => section.title)
  const section = (id: number): ReturnType<Projects['get']>['sections'][number] =>
    projects.get(projectId).sections.find((entry) => entry.id === id)!

  it('adds sections at the end, waiting for a file', () => {
    sections.add(projectId, '  Intro  ', '')
    const menus = sections.add(projectId, 'Menus', 'Show the File menu')

    expect(titles()).toEqual(['Intro', 'Menus'])
    expect(section(menus)).toMatchObject({ notes: 'Show the File menu', file: null })
  })

  it('needs a title', () => {
    expect(() => sections.add(projectId, '   ')).toThrow('Give it a title.')
  })

  it('moves a section to any place, the others keeping their order', () => {
    const intro = sections.add(projectId, 'Intro')
    sections.add(projectId, 'Menus')
    sections.add(projectId, 'Reports')
    const wrapUp = sections.add(projectId, 'Wrap-up')

    sections.moveTo(wrapUp, 1)
    expect(titles()).toEqual(['Intro', 'Wrap-up', 'Menus', 'Reports'])

    sections.moveTo(intro, 2)
    expect(titles()).toEqual(['Wrap-up', 'Menus', 'Intro', 'Reports'])
  })

  it('puts a section moved past either end at that end', () => {
    const intro = sections.add(projectId, 'Intro')
    const menus = sections.add(projectId, 'Menus')

    sections.moveTo(intro, 99)
    expect(titles()).toEqual(['Menus', 'Intro'])

    sections.moveTo(intro, -1)
    sections.moveTo(menus, -1)
    expect(titles()).toEqual(['Menus', 'Intro'])
  })

  it('makes one section per library file, in file-name order, titled after the file', async () => {
    const tenth = await libraryFile('ScreenRecording 10.mov')
    const second = await libraryFile('ScreenRecording 2.mov')

    expect(sections.addFromLibrary(projectId, [tenth, second, tenth])).toBe(2)
    expect(titles()).toEqual(['ScreenRecording 2', 'ScreenRecording 10'])
  })

  it('replacing a file keeps the title, notes and place but clears the trim', async () => {
    const first = await libraryFile('take 1.mov')
    const second = await libraryFile('take 2.mov')
    const menus = sections.add(projectId, 'Menus', 'Show the File menu')
    sections.useFile(menus, first)
    sections.trim(menus, 2_000, 10_000)

    sections.useFile(menus, second)

    expect(section(menus)).toMatchObject({
      title: 'Menus',
      notes: 'Show the File menu',
      file: { id: second },
      trimStartMs: null,
      trimEndMs: null
    })
  })

  it('removing a file leaves the section waiting and the file in the library', async () => {
    const file = await libraryFile('take 1.mov')
    const menus = sections.add(projectId, 'Menus')
    sections.useFile(menus, file)

    sections.clearFile(menus)

    expect(section(menus).file).toBeNull()
    expect(library.get(file)).not.toBeNull()
  })

  describe('trim', () => {
    let menus: number

    beforeEach(async () => {
      menus = sections.add(projectId, 'Menus')
      sections.useFile(menus, await libraryFile('take.mov', 60))
    })

    it('keeps a trim inside the file', () => {
      sections.trim(menus, 4_000, 31_500)

      expect(section(menus)).toMatchObject({ trimStartMs: 4_000, trimEndMs: 31_500 })
    })

    it("stores the file's own start and end as no trim", () => {
      sections.trim(menus, 0, 60_000)

      expect(section(menus)).toMatchObject({ trimStartMs: null, trimEndMs: null })
    })

    it.each([
      [70_000, null, 'The start is after the end of the file.'],
      [20_000, 10_000, 'The end must come after the start.'],
      [10_000, 10_200, 'The trimmed section must be at least half a second long.']
    ])('refuses %s–%s', (start, end, message) => {
      expect(() => sections.trim(menus, start, end)).toThrow(message)
    })

    it('needs a file to trim', () => {
      const empty = sections.add(projectId, 'Intro')

      expect(() => sections.trim(empty, 1_000, null)).toThrow('Give the section a file first.')
    })
  })

  describe('cuts', () => {
    let id: number

    beforeEach(async () => {
      id = sections.add(projectId, 'Scheduling', null, await libraryFile('scheduling.mov', 10))
    })

    const cutsOf = (): { startMs: number; endMs: number; label: string | null }[] =>
      section(id).cuts.map(({ startMs, endMs, label }) => ({ startMs, endMs, label }))

    it('adds, edits and removes cuts, sorted by start, leaving the file alone', () => {
      const later = sections.addCut(id, 6_000, 7_000, 'Directions')
      sections.addCut(id, 2_000.4, 3_000, '  Hotels  ')

      expect(cutsOf()).toEqual([
        { startMs: 2_000, endMs: 3_000, label: 'Hotels' },
        { startMs: 6_000, endMs: 7_000, label: 'Directions' }
      ])

      sections.updateCut(later, 5_500, 7_500, '')
      sections.removeCut(section(id).cuts[0].id)

      expect(cutsOf()).toEqual([{ startMs: 5_500, endMs: 7_500, label: null }])
      expect(section(id).file).not.toBeNull()
    })

    it('marks the project as changed', () => {
      database.prepare("update projects set updated_at = '2000-01-01 00:00:00'").run()

      sections.addCut(id, 1_000, 2_000)

      expect(projects.list()[0].updatedAt.startsWith('2000')).toBe(false)
    })

    it.each([
      [9_000, 9_000, 'The end of the cut must come after its start.'],
      [4_000, 3_000, 'The end of the cut must come after its start.'],
      [10_000, 11_000, 'The cut starts after the end of the file.'],
      [1_000, 1_050, 'A cut must be at least a tenth of a second long.'],
      [0, 9_800, 'That would cut almost all of the section. Keep at least half a second.']
    ])('refuses a cut from %i to %i', (startMs, endMs, message) => {
      expect(() => sections.addCut(id, startMs, endMs)).toThrow(message)
    })

    it('keeps cuts within the file', () => {
      sections.addCut(id, -500, 1_000)
      sections.addCut(id, 9_000, 12_000)

      expect(cutsOf().map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
        [0, 1_000],
        [9_000, 10_000]
      ])
    })

    it('counts what other cuts and the trim already leave out', () => {
      sections.trim(id, 2_000, 8_000)
      sections.addCut(id, 2_000, 5_000)

      expect(() => sections.addCut(id, 5_200, 8_000)).toThrow('Keep at least half a second.')
      expect(() => sections.trim(id, 2_000, 5_300)).toThrow(
        'With its cuts, the trimmed section would be under half a second long.'
      )
    })

    it('are cleared when the file is replaced or removed', async () => {
      sections.addCut(id, 1_000, 2_000)
      sections.useFile(id, await libraryFile('other.mov'))
      expect(section(id).cuts).toEqual([])

      sections.addCut(id, 1_000, 2_000)
      sections.clearFile(id)
      expect(section(id).cuts).toEqual([])
    })

    it('needs a file', () => {
      const empty = sections.add(projectId, 'Waiting')

      expect(() => sections.addCut(empty, 0, 1_000)).toThrow('Give the section a file first.')
    })
  })

  it('deleting a project takes its sections but leaves the library alone', async () => {
    const file = await libraryFile('take.mov')
    sections.add(projectId, 'Menus', null, file)

    projects.delete(projectId)

    expect(database.prepare('select count(*) as n from sections').get()).toEqual({ n: 0 })
    expect(library.get(file)?.usedIn).toEqual([])
  })

  it('lists projects with how many sections have a file', async () => {
    const file = await libraryFile('take.mov')
    sections.add(projectId, 'Intro')
    sections.add(projectId, 'Menus', null, file)

    expect(projects.list()).toEqual([
      expect.objectContaining({ title: 'Product tour', sectionCount: 2, filledSectionCount: 1 })
    ])
    expect(projects.list()[0].updatedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  })

  it('keeps a picked frame in lowest terms until reset, and the fit', () => {
    projects.chooseAspectRatio(projectId, 1920, 1080)
    projects.chooseFit(projectId, 'bars')

    expect(projects.get(projectId)).toMatchObject({
      chosenRatio: { width: 16, height: 9 },
      fit: 'bars'
    })

    projects.resetAspectRatio(projectId)

    expect(projects.get(projectId).chosenRatio).toBeNull()
    expect(() => projects.chooseFit(projectId, 'stretch')).toThrow(
      'Choose blurred fill, bars or crop.'
    )
  })

  it('says so when a project no longer exists', () => {
    expect(() => projects.get(999)).toThrow('This project no longer exists.')
  })
})
