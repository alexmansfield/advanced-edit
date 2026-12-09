import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { AddFilesResult } from '../shared/api'
import type { Library } from './library/library'

const VIDEO_EXTENSIONS = ['mov', 'mp4', 'm4v']

/**
 * The handlers behind `window.editor`. Each one is a thin call into a
 * service; the rules live in the services, where tests can reach them.
 */
export function registerIpc(library: Library): void {
  ipcMain.handle('library:list', () => library.list())

  ipcMain.handle('library:add', async (event): Promise<AddFilesResult> => {
    const paths = await chooseVideos(event, 'Add files to the library')

    if (paths.length === 0) {
      return { cancelled: true, added: [], refused: [] }
    }

    return { cancelled: false, ...(await library.add(paths)) }
  })

  ipcMain.handle('library:remove', (_event, id: unknown) => library.remove(Number(id)))
}

/**
 * Ask for video files with the Mac's open panel, attached to the window that
 * asked. Resolves to an empty list when the panel is cancelled. The async
 * form keeps the app responsive while the panel is open.
 */
async function chooseVideos(event: IpcMainInvokeEvent, title: string): Promise<string[]> {
  const window = BrowserWindow.fromWebContents(event.sender)
  const options: Electron.OpenDialogOptions = {
    title,
    buttonLabel: 'Add',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Video files', extensions: VIDEO_EXTENSIONS }]
  }

  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)

  return result.canceled ? [] : result.filePaths
}
