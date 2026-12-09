import { utimesSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../database'
import { addSectionUsing, fakeProbe, standInFile, temporaryDirectory } from '../test-support'
import { Library } from './library'

describe('Library', () => {
  let directory: string

  beforeEach(() => {
    directory = temporaryDirectory()
  })

  it('adds a file once however often it is picked', async () => {
    const file = standInFile(directory)
    const library = new Library(openDatabase(':memory:'), fakeProbe({ [file]: 12 }))

    await library.add([file, file])
    const again = await library.add([file])

    expect(library.list().map((entry) => entry.path)).toEqual([file])
    expect(again.added[0]).toMatchObject({ path: file, durationMs: 12_000, status: 'ok' })
  })

  it('refuses files that are not readable videos and names them', async () => {
    const video = standInFile(directory)
    const notes = standInFile(directory, 'meeting notes.txt')
    const library = new Library(openDatabase(':memory:'), fakeProbe({ [video]: 5 }))

    const result = await library.add([video, notes, join(directory, 'gone.mov')])

    expect(result.added.map((entry) => entry.path)).toEqual([video])
    expect(result.refused).toEqual(['meeting notes.txt', 'gone.mov'])
  })

  it('shows portrait recordings at their displayed size', async () => {
    const file = standInFile(directory)
    const library = new Library(
      openDatabase(':memory:'),
      fakeProbe({ [file]: 3 }, { rotation: 90 })
    )

    const { added } = await library.add([file])

    expect(added[0]).toMatchObject({ displayWidth: 1080, displayHeight: 1920 })
  })

  it('marks files that were moved away or changed on disk', async () => {
    const moved = standInFile(directory, 'moved.mov')
    const edited = standInFile(directory, 'edited.mov')
    const library = new Library(openDatabase(':memory:'), fakeProbe({ [moved]: 3, [edited]: 3 }))
    await library.add([moved, edited])

    unlinkSync(moved)
    writeFileSync(edited, 'a longer re-export')

    const statuses = Object.fromEntries(
      library.list().map((entry) => [entry.filename, entry.status])
    )
    expect(statuses).toEqual({ 'moved.mov': 'missing', 'edited.mov': 'changed' })
  })

  it('re-reads a changed file and drops only the trims that no longer fit', async () => {
    const file = standInFile(directory)
    const durations = { [file]: 60 }
    const database = openDatabase(':memory:')
    const library = new Library(database, fakeProbe(durations))
    const [entry] = (await library.add([file])).added
    const fits = addSectionUsing(database, entry.id, { endMs: 15_000 })
    const tooLong = addSectionUsing(database, entry.id, { endMs: 50_000 })

    writeFileSync(file, 'shorter re-export')
    utimesSync(file, new Date(), new Date(Date.now() + 5_000))
    durations[file] = 20
    const { added } = await library.add([file])

    const trimEnd = (id: number): unknown =>
      (
        database.prepare('select trim_end_ms from sections where id = ?').get(id) as {
          trim_end_ms: unknown
        }
      ).trim_end_ms
    expect(added[0]).toMatchObject({ id: entry.id, durationMs: 20_000, status: 'ok' })
    expect([trimEnd(fits), trimEnd(tooLong)]).toEqual([15_000, null])
  })

  it('removes an unused file and leaves it on disk', async () => {
    const file = standInFile(directory)
    const library = new Library(openDatabase(':memory:'), fakeProbe({ [file]: 3 }))
    const [entry] = (await library.add([file])).added

    expect(library.remove(entry.id)).toEqual({ removed: true })
    expect(library.list()).toEqual([])
    expect(library.pathOf(entry.id)).toBeNull()
  })

  it('keeps a file that a section uses and says why', async () => {
    const file = standInFile(directory, 'Menus take 2.mov')
    const database = openDatabase(':memory:')
    const library = new Library(database, fakeProbe({ [file]: 3 }))
    const [entry] = (await library.add([file])).added
    addSectionUsing(database, entry.id)

    expect(library.remove(entry.id)).toEqual({
      removed: false,
      reason: 'Menus take 2.mov is used in a section. Replace it there first.'
    })
    expect(library.list()[0].usedIn).toEqual([
      { projectId: 1, projectTitle: 'Product tour', sectionTitle: 'Menus' }
    ])
  })
})
