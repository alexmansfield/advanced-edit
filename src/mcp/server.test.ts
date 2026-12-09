import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../main/database'
import { Exports } from '../main/export/exports'
import { MezzanineCache } from '../main/export/mezzanine-cache'
import { EXPORT_SETTINGS } from '../main/export/settings'
import { Library } from '../main/library/library'
import { TranscriptCache } from '../main/media/transcribe'
import { Projects } from '../main/projects/projects'
import { Sections } from '../main/projects/sections'
import { fakeProbe, standInFile, temporaryDirectory } from '../main/test-support'
import { createEditorServer } from './server'

describe('MCP server', () => {
  let database: DatabaseSync
  let sections: Sections
  let projects: Projects
  let client: Client
  let beforeChange: ReturnType<typeof vi.fn<() => void>>
  let projectId: number
  let introId: number
  let menusId: number
  let exports: Exports

  beforeEach(async () => {
    database = openDatabase(':memory:')
    const directory = temporaryDirectory()
    const intro = standInFile(directory, 'Intro.mov')
    const menus = standInFile(directory, 'Menus.mov')
    const library = new Library(database, fakeProbe({ [intro]: 10, [menus]: 20 }))
    const { added } = await library.add([intro, menus])
    projects = new Projects(database, library)
    sections = new Sections(database, library)
    // Stands in for ffmpeg: each step just writes its output file.
    const write = async (output: string): Promise<void> => writeFileSync(output, 'video')
    beforeChange = vi.fn<() => void>()

    projectId = projects.create('Product tour', null)
    introId = sections.add(projectId, 'Intro', null, added[0].id)
    menusId = sections.add(projectId, 'Menus', null, added[1].id)
    exports = new Exports(
      database,
      projects,
      library,
      {
        normalize: (_part, output) => write(output),
        concat: (_pieces, output) => write(output)
      },
      new MezzanineCache(temporaryDirectory()),
      async () => null,
      EXPORT_SETTINGS
    )

    const server = createEditorServer({
      database,
      library,
      projects,
      sections,
      exports,
      ffmpegPath: null,
      transcripts: new TranscriptCache(temporaryDirectory(), 'model', async () => ({
        model: 'model',
        words: [
          { startMs: 0, endMs: 400, text: 'Here' },
          { startMs: 400, endMs: 800, text: 'are' },
          { startMs: 800, endMs: 1200, text: 'menus.' },
          { startMs: 3000, endMs: 3500, text: 'Um,' },
          { startMs: 3500, endMs: 4000, text: 'next.' }
        ]
      })),
      beforeChange
    })
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)
    client = new Client({ name: 'test', version: '1' })
    await client.connect(clientSide)
  })

  async function call(name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
    return (await client.callTool({ name, arguments: args })) as CallToolResult
  }

  /** The tool's reply, parsed from its first text block. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- replies are JSON checked by shape
  async function value(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const result = await call(name, args)

    expect(result.isError, JSON.stringify(result.content)).toBeFalsy()

    return JSON.parse((result.content[0] as { text: string }).text)
  }

  it('describes a project: lengths after cuts and where each section starts', async () => {
    sections.trim(introId, 1000, null)
    sections.addCut(menusId, 5000, 7000, 'Pause')

    const project = await value('get_project', { project_id: projectId })

    expect(project.total).toBe('0:27.00')
    expect(
      project.sections.map(
        (section: { title: string; plays: string; startsInExportAt: string }) => [
          section.title,
          section.plays,
          section.startsInExportAt
        ]
      )
    ).toEqual([
      ['Intro', '0:09.00', '0:00.00'],
      ['Menus', '0:18.00', '0:09.00']
    ])
    expect(beforeChange).not.toHaveBeenCalled()
  })

  it('adds every cut or, when one is refused, none, saying which', async () => {
    const refused = await call('add_cuts', {
      section_id: menusId,
      cuts: [
        { start_ms: 1000, end_ms: 2000, label: 'Fine' },
        { start_ms: 30_000, end_ms: 31_000, label: 'Past the end' }
      ]
    })

    expect(refused.isError).toBe(true)
    expect((refused.content[0] as { text: string }).text).toMatch(/^Cut 2 .*Nothing was cut\.$/)
    expect(projects.get(projectId).sections[1].cuts).toEqual([])

    const added = await value('add_cuts', {
      section_id: menusId,
      cuts: [
        { start_ms: 1000, end_ms: 2000, label: 'Fine' },
        { start_ms: 4000, end_ms: 6500, label: 'Also fine' }
      ]
    })

    expect(added.removedMs).toBe(3500)
    expect(added.section.plays).toBe('0:16.50')
    expect(beforeChange).toHaveBeenCalled()
  })

  it('marks words the export leaves out in the transcript', async () => {
    sections.addCut(menusId, 2900, 3600, 'Um')

    const result = await call('get_transcript', { section_id: menusId })
    const text = (result.content[1] as { text: string }).text

    expect(text).toBe(
      ['[0:00.00–0:01.20] Here are menus.', '[0:03.00–0:04.00] ~~Um,~~ next.'].join('\n')
    )
  })

  it('finds which section plays at a time in the export', async () => {
    sections.addCut(introId, 0, 4000, 'Opening')

    expect(await value('locate_in_export', { project_id: projectId, at_ms: 7000 })).toEqual({
      sectionId: menusId,
      section: 'Menus',
      fileMs: 1000,
      fileClock: '0:01.00'
    })
    expect((await call('locate_in_export', { project_id: projectId, at_ms: 99_000 })).isError).toBe(
      true
    )
  })

  it('moves sections and changes the frame', async () => {
    const order = await value('move_section', { section_id: menusId, position: 0 })
    expect(order.map((entry: { title: string }) => entry.title)).toEqual(['Menus', 'Intro'])

    const project = await value('update_project', {
      project_id: projectId,
      aspect_ratio: '16:9',
      fit: 'bars'
    })
    expect([project.frame, project.fit]).toEqual(['16:9', 'bars'])
  })

  it('removes a section, keeping its file in the library', async () => {
    expect(await value('remove_section', { section_id: introId })).toEqual({ removed: 'Intro' })

    const project = await value('get_project', { project_id: projectId })
    expect(project.sections.map((entry: { title: string }) => entry.title)).toEqual(['Menus'])
    expect(project.sections[0].position).toBe(0)
    expect(
      (await value('list_library')).map((file: { filename: string }) => file.filename)
    ).toEqual(expect.arrayContaining(['Intro.mov', 'Menus.mov']))
    expect(beforeChange).toHaveBeenCalled()
  })

  it('exports in the background and reports the finished file', async () => {
    const target = join(temporaryDirectory(), 'Product tour.mp4')

    expect(await value('start_export', { project_id: projectId, path: target })).toMatchObject({
      path: target
    })
    await exports.idle()

    const status = await value('get_export_status', { project_id: projectId })
    expect(status).toMatchObject({ blocker: null, failure: null, isOutOfDate: false })
    expect(status.latest).toMatchObject({ path: target })
    expect(existsSync(target)).toBe(true)
  })

  it('refuses to export a project whose sections are all cut out', async () => {
    // The editor won't cut a whole section, but a database written another way can hold one.
    const cutAll = database.prepare(
      'insert into section_cuts (section_id, start_ms, end_ms, label) values (?, 0, ?, ?)'
    )
    cutAll.run(introId, 10_000, 'All of it')
    cutAll.run(menusId, 20_000, 'All of it')
    const target = join(temporaryDirectory(), 'Nothing.mp4')
    const result = await call('start_export', { project_id: projectId, path: target })

    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('Every section is cut out completely')
    expect(existsSync(target)).toBe(false)
  })

  it('says plainly when a tool needs ffmpeg that is not installed', async () => {
    const result = await call('get_frames', { section_id: introId, times_ms: [0] })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/ffmpeg is not installed/)
  })
})
