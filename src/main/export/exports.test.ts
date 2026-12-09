import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../database'
import { Library } from '../library/library'
import { ffprobe } from '../media/probe'
import { Projects } from '../projects/projects'
import { Sections } from '../projects/sections'
import { binaries, makeVideo, temporaryDirectory } from '../test-support'
import { type ExportEvent, Exports, partialPathFor } from './exports'
import { ExportFailed, ffmpegEncoder, type Encoder } from './ffmpeg'
import { MezzanineCache } from './mezzanine-cache'
import { EXPORT_SETTINGS } from './settings'

const settings = { ...EXPORT_SETTINGS, maxLongEdge: 320 }

describe.skipIf(!binaries.ffmpeg || !binaries.ffprobe)('Exports', () => {
  let database: DatabaseSync
  let directory: string
  let library: Library
  let projects: Projects
  let sections: Sections
  let encoder: Encoder & { normalize: ReturnType<typeof vi.fn> }
  let exports: Exports
  let events: ExportEvent[]
  let projectId: number
  const probe = ffprobe(binaries.ffprobe!)

  beforeEach(() => {
    database = openDatabase(':memory:')
    directory = temporaryDirectory()
    library = new Library(database, probe)
    projects = new Projects(database, library)
    sections = new Sections(database, library)
    const real = ffmpegEncoder(binaries.ffmpeg!, probe, settings)
    encoder = { normalize: vi.fn(real.normalize), concat: real.concat }
    events = []
    exports = makeExports()
    projectId = projects.create('Product tour', null)
  })

  function makeExports(using: Encoder = encoder): Exports {
    return new Exports(
      database,
      projects,
      library,
      using,
      new MezzanineCache(join(directory, 'cache')),
      probe,
      settings,
      (event) => events.push(event)
    )
  }

  /** A real clip in the library, used by a new section. Returns the section id. */
  async function sectionWithClip(
    name: string,
    options: Parameters<typeof makeVideo>[1] = {}
  ): Promise<number> {
    const path = makeVideo(join(directory, name), { seconds: 1, ...options })
    const { added } = await library.add([path])

    return sections.add(projectId, name, null, added[0].id)
  }

  async function exportTo(name: string): Promise<string> {
    const target = join(directory, name)
    exports.start(projectId, target)
    await exports.idle()

    return target
  }

  it('writes the video where asked, and leaves nothing partial behind', async () => {
    await sectionWithClip('intro.mp4')
    await sectionWithClip('menus.mp4', { withAudio: false })

    const target = await exportTo('Product tour.mp4')

    const status = exports.status(projectId)
    expect(existsSync(target)).toBe(true)
    expect(existsSync(partialPathFor(target))).toBe(false)
    expect(status.latest).toMatchObject({
      state: 'done',
      path: target,
      width: 320,
      height: 180,
      fileExists: true
    })
    expect(status.latest!.durationMs).toBeGreaterThan(1_800)
    expect(status).toMatchObject({ isOutOfDate: false, progress: null, failure: null })
    expect(events.at(-1)).toEqual({ projectId, finished: true })
    expect(events.some((event) => 'stage' in event && event.stage === 'joining')).toBe(true)
  })

  it('re-encodes only the section that changed when exporting again', async () => {
    await sectionWithClip('intro.mp4')
    const menus = await sectionWithClip('menus.mp4', { seconds: 2 })
    await exportTo('first.mp4')
    expect(encoder.normalize).toHaveBeenCalledTimes(2)

    sections.trim(menus, 500, null)
    expect(exports.status(projectId).isOutOfDate).toBe(true)
    await exportTo('second.mp4')

    expect(encoder.normalize).toHaveBeenCalledTimes(3)
    expect(exports.status(projectId)).toMatchObject({
      isOutOfDate: false,
      latest: { path: join(directory, 'second.mp4') }
    })
  })

  it('re-encodes only the section whose cuts changed', async () => {
    await sectionWithClip('intro.mp4')
    const menus = await sectionWithClip('menus.mp4', { seconds: 3 })
    await exportTo('first.mp4')

    sections.addCut(menus, 1_000, 2_000, 'Detour')
    expect(exports.status(projectId).isOutOfDate).toBe(true)
    await exportTo('second.mp4')

    expect(encoder.normalize).toHaveBeenCalledTimes(3)
    expect(exports.status(projectId).latest!.durationMs).toBeLessThan(3_300)
  })

  it('leaves the target untouched and says why when a step fails', async () => {
    await sectionWithClip('intro.mp4')
    const target = join(directory, 'keep me.mp4')
    writeFileSync(target, 'an earlier export')
    exports = makeExports({
      normalize: () =>
        Promise.reject(new ExportFailed('A section could not be prepared.', 'x264 error')),
      concat: encoder.concat
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    exports.start(projectId, target)
    await exports.idle()

    expect(readFileSync(target, 'utf8')).toBe('an earlier export')
    expect(exports.status(projectId)).toMatchObject({
      latest: null,
      failure: 'A section could not be prepared.'
    })
    expect(consoleError).toHaveBeenCalled()
  })

  it('fails when a file disappears before its turn', async () => {
    await sectionWithClip('intro.mp4')
    const gone = join(directory, 'menus.mp4')
    await sectionWithClip('menus.mp4')
    exports.start(projectId, join(directory, 'out.mp4'))
    unlinkSync(gone)

    await exports.idle()

    expect(exports.status(projectId).failure).toBe(`The file for section 2 is missing: ${gone}`)
  })

  it('cancelling stops the export and leaves no file', async () => {
    await sectionWithClip('long.mp4', { seconds: 15, size: '1280x720' })
    const target = join(directory, 'cancelled.mp4')
    let cancelledAt: number | null = null
    exports = makeExports({
      normalize: (part, output, canvas, fit, options) =>
        encoder.normalize(part, output, canvas, fit, {
          ...options,
          onProgress: () => {
            cancelledAt ??= Date.now()
            exports.cancel(projectId)
          }
        }),
      concat: encoder.concat
    })

    exports.start(projectId, target)
    await vi.waitFor(() => expect(cancelledAt).not.toBeNull())
    const statusWhileStopping = exports.status(projectId)
    await exports.idle()

    expect(statusWhileStopping.progress).toBeNull()
    expect(existsSync(target)).toBe(false)
    expect(existsSync(partialPathFor(target))).toBe(false)
    expect(exports.status(projectId)).toMatchObject({ latest: null, failure: null, progress: null })
  })

  it('runs one export of a project at a time', async () => {
    await sectionWithClip('intro.mp4')
    exports.start(projectId, join(directory, 'a.mp4'))

    expect(() => exports.start(projectId, join(directory, 'b.mp4'))).toThrow(
      'This project is already being exported.'
    )
    expect(exports.status(projectId).progress).toMatchObject({ projectId, partCount: 1 })
    await exports.idle()
  })

  it('refuses to start while the project cannot be exported', () => {
    sections.add(projectId, 'Intro')

    expect(() => exports.start(projectId, join(directory, 'x.mp4'))).toThrow(
      'Section 1 needs a file first.'
    )
  })

  it('marks exports the app quit during as failed on the next launch', async () => {
    const target = join(directory, 'interrupted.mp4')
    writeFileSync(partialPathFor(target), 'half a video')
    database
      .prepare(
        "insert into exports (project_id, status, recipe, recipe_hash, width, height, path) values (?, 'running', '{}', 'x', 320, 180, ?)"
      )
      .run(projectId, target)

    expect(await makeExports().failInterrupted()).toBe(1)
    expect(exports.status(projectId).failure).toBe('The app closed during the export. Try again.')
    expect(existsSync(partialPathFor(target))).toBe(false)
  })

  it('deleting the project leaves the exported video on disk', async () => {
    await sectionWithClip('intro.mp4')
    const target = await exportTo('keep.mp4')

    projects.delete(projectId)

    expect(existsSync(target)).toBe(true)
    expect(database.prepare('select count(*) as n from exports').get()).toEqual({ n: 0 })
  })

  it('notices when the exported video was moved away', async () => {
    await sectionWithClip('intro.mp4')
    const target = await exportTo('moved.mp4')
    renameSync(target, join(directory, 'elsewhere.mp4'))

    expect(exports.status(projectId).latest?.fileExists).toBe(false)
    expect(exports.latestPath(projectId)).toBeNull()
  })
})
