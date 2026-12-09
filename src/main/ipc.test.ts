import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from './database'
import { registerIpc } from './ipc'
import { Library } from './library/library'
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

describe('adding files through the open panel', () => {
  let library: Library
  let file: string

  beforeEach(() => {
    electron.handlers.clear()
    file = standInFile(temporaryDirectory())
    library = new Library(openDatabase(':memory:'), fakeProbe({ [file]: 4 }))
    registerIpc(library)
  })

  it('does nothing when the panel is cancelled', async () => {
    electron.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })

    await expect(invoke('library:add')).resolves.toEqual({
      cancelled: true,
      added: [],
      refused: []
    })
    expect(library.list()).toEqual([])
  })

  it('adds the chosen files', async () => {
    electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] })

    const result = (await invoke('library:add')) as { added: { path: string }[] }

    expect(result.added.map((entry) => entry.path)).toEqual([file])
    expect(electron.showOpenDialog).toHaveBeenCalledWith(
      { id: 1 },
      expect.objectContaining({ properties: ['openFile', 'multiSelections'] })
    )
  })
})
