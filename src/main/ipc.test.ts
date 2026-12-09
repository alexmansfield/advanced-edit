import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from './database'
import { Exports } from './export/exports'
import { MezzanineCache } from './export/mezzanine-cache'
import { EXPORT_SETTINGS } from './export/settings'
import { registerIpc, suggestedFilename } from './ipc'
import { Library } from './library/library'
import { Projects } from './projects/projects'
import { Sections } from './projects/sections'
import { WaveformCache } from './media/waveform'
import { fakeProbe, standInFile, temporaryDirectory } from './test-support'

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

const electron = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  showOpenDialog: vi.fn(),
  showSaveDialog: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => electron.handlers.set(channel, handler)
  },
  dialog: { showOpenDialog: electron.showOpenDialog, showSaveDialog: electron.showSaveDialog },
  BrowserWindow: { fromWebContents: () => ({ id: 1 }) },
  app: { getPath: () => '/Users/someone/Movies' },
  shell: { showItemInFolder: vi.fn() }
}))

const invoke = (channel: string, ...args: unknown[]): unknown =>
  electron.handlers.get(channel)!({ sender: {} } as IpcMainInvokeEvent, ...args)

describe('IPC', () => {
  let library: Library
  let projects: Projects
  let exports: Exports
  let file: string

  beforeEach(() => {
    const database = openDatabase(':memory:')
    electron.handlers.clear()
    electron.showOpenDialog.mockReset()
    file = standInFile(temporaryDirectory())
    library = new Library(database, fakeProbe({ [file]: 4 }))
    projects = new Projects(database, library)
    const refuse = (): Promise<never> => Promise.reject(new Error('not used'))
    exports = new Exports(
      database,
      projects,
      library,
      { normalize: refuse, concat: refuse },
      new MezzanineCache(temporaryDirectory()),
      async () => null,
      EXPORT_SETTINGS
    )
    registerIpc({
      library,
      projects,
      sections: new Sections(database, library),
      exports,
      waveforms: new WaveformCache(temporaryDirectory(), async () => Uint8Array.from([9]))
    })
  })

  describe('adding files through the open panel', () => {
    it('does nothing when the panel is cancelled', async () => {
      electron.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })

      await expect(invoke('library:add')).resolves.toEqual({
        ok: true,
        value: { cancelled: true, added: [], refused: [] }
      })
      expect(library.list()).toEqual([])
    })

    it('adds the chosen files', async () => {
      electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] })

      const reply = (await invoke('library:add')) as { value: { added: { path: string }[] } }

      expect(reply.value.added.map((entry) => entry.path)).toEqual([file])
      expect(electron.showOpenDialog).toHaveBeenCalledWith(
        { id: 1 },
        expect.objectContaining({ properties: ['openFile', 'multiSelections'] })
      )
    })
  })

  describe('sound waves', () => {
    it("gives a library file's peaks", async () => {
      const [added] = (await library.add([file])).added

      await expect(invoke('library:waveform', added.id)).resolves.toEqual({
        ok: true,
        value: { bucketsPerSecond: 200, peaks: Uint8Array.from([9]) }
      })
    })

    it('says so when the file is not in the library', async () => {
      await expect(invoke('library:waveform', 99)).resolves.toEqual({
        ok: false,
        error: 'That file is no longer in the library.'
      })
    })
  })

  describe("choosing a section's file", () => {
    let sectionId: number

    beforeEach(async () => {
      const projectId = (await invoke('projects:create', 'Product tour', null)) as { value: number }
      sectionId = (
        (await invoke('sections:add', projectId.value, 'Menus', null)) as { value: number }
      ).value
    })

    it('leaves the section as it was when the panel is cancelled', async () => {
      electron.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })

      await expect(invoke('sections:choose-file', sectionId)).resolves.toEqual({
        ok: true,
        value: { cancelled: true, refused: null }
      })
      expect(projects.list()[0].filledSectionCount).toBe(0)
    })

    it('adds the chosen file to the library and gives it to the section', async () => {
      electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] })

      await invoke('sections:choose-file', sectionId)

      expect(projects.list()[0].filledSectionCount).toBe(1)
      expect(library.list()[0].usedIn).toEqual([
        { projectId: 1, projectTitle: 'Product tour', sectionTitle: 'Menus' }
      ])
    })
  })

  describe('exporting', () => {
    let projectId: number

    beforeEach(async () => {
      electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] })
      projectId = ((await invoke('projects:create', 'Product tour: v2', null)) as { value: number })
        .value
      const sectionId = (
        (await invoke('sections:add', projectId, 'Menus', null)) as { value: number }
      ).value
      await invoke('sections:choose-file', sectionId)
    })

    it('starts nothing when the save panel is cancelled', async () => {
      electron.showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' })
      const start = vi.spyOn(exports, 'start')

      await expect(invoke('exports:start', projectId)).resolves.toEqual({
        ok: true,
        value: { cancelled: true }
      })
      expect(start).not.toHaveBeenCalled()
      expect(electron.showSaveDialog).toHaveBeenCalledWith(
        { id: 1 },
        expect.objectContaining({ defaultPath: '/Users/someone/Movies/Product tour- v2.mp4' })
      )
    })

    it('exports to the chosen place, adding .mp4 when it was left off', async () => {
      electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/tmp/Final cut' })
      const start = vi.spyOn(exports, 'start').mockReturnValue(1)

      await invoke('exports:start', projectId)

      expect(start).toHaveBeenCalledWith(projectId, '/tmp/Final cut.mp4')
    })

    it('does not open the save panel when the project cannot be exported yet', async () => {
      await invoke('sections:add', projectId, 'Wrap-up', null)

      await expect(invoke('exports:start', projectId)).resolves.toEqual({
        ok: false,
        error: 'Section 2 needs a file first.'
      })
      expect(electron.showSaveDialog).not.toHaveBeenCalled()
    })
  })

  it.each([
    ['Product tour', 'Product tour.mp4'],
    ['Q3: "Launch" / demo?', 'Q3- -Launch- - demo.mp4'],
    ['...', 'Video.mp4']
  ])('suggests a file name for %s', (title, filename) => {
    expect(suggestedFilename(title)).toBe(filename)
  })

  it('passes a problem the person can fix to the page as its message', async () => {
    await expect(invoke('projects:create', '  ', null)).resolves.toEqual({
      ok: false,
      error: 'Give it a title.'
    })
  })

  it('hides the details of unexpected failures', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(projects, 'list').mockImplementation(() => {
      throw new Error('SQLITE_CORRUPT')
    })

    await expect(invoke('projects:list')).resolves.toEqual({
      ok: false,
      error: 'Something went wrong. Try again, or restart the app.'
    })
    expect(consoleError).toHaveBeenCalled()
  })
})
