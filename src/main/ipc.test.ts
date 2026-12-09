import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from './database'
import { registerIpc } from './ipc'
import { Library } from './library/library'
import { Projects } from './projects/projects'
import { Sections } from './projects/sections'
import { fakeProbe, standInFile, temporaryDirectory } from './test-support'

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

const electron = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  showOpenDialog: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => electron.handlers.set(channel, handler)
  },
  dialog: { showOpenDialog: electron.showOpenDialog },
  BrowserWindow: { fromWebContents: () => ({ id: 1 }) }
}))

const invoke = (channel: string, ...args: unknown[]): unknown =>
  electron.handlers.get(channel)!({ sender: {} } as IpcMainInvokeEvent, ...args)

describe('IPC', () => {
  let library: Library
  let projects: Projects
  let file: string

  beforeEach(() => {
    const database = openDatabase(':memory:')
    electron.handlers.clear()
    electron.showOpenDialog.mockReset()
    file = standInFile(temporaryDirectory())
    library = new Library(database, fakeProbe({ [file]: 4 }))
    projects = new Projects(database, library)
    registerIpc({ library, projects, sections: new Sections(database, library) })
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
