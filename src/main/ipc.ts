import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import type {
  AddFilesResult,
  ChooseFileResult,
  IpcReply,
  NewSectionsResult,
  Waveform
} from '../shared/api'
import { UserError } from './errors'
import type { Exports } from './export/exports'
import type { Library } from './library/library'
import { BUCKETS_PER_SECOND, type WaveformCache } from './media/waveform'
import type { Projects } from './projects/projects'
import type { Sections } from './projects/sections'

const VIDEO_EXTENSIONS = ['mov', 'mp4', 'm4v']

export interface Services {
  library: Library
  projects: Projects
  sections: Sections
  exports: Exports
  waveforms: WaveformCache
}

/**
 * The handlers behind `window.editor`. Each one is a thin call into a
 * service; the rules live in the services, where tests can reach them.
 * Arguments come from the page, so ids are coerced to numbers here.
 */
export function registerIpc({ library, projects, sections, exports, waveforms }: Services): void {
  handle('library:list', () => library.list())
  handle('library:add', async (event): Promise<AddFilesResult> => {
    const paths = await chooseVideos(event, { title: 'Add files to the library', multiple: true })

    return paths.length === 0
      ? { cancelled: true, added: [], refused: [] }
      : { cancelled: false, ...(await library.add(paths)) }
  })
  handle('library:remove', (_event, id) => library.remove(Number(id)))
  handle('library:waveform', async (_event, id): Promise<Waveform | null> => {
    const file = library.get(Number(id))

    if (!file) {
      throw new UserError('That file is no longer in the library.')
    }

    if (!file.hasAudio || file.status === 'missing') {
      return null
    }

    const peaks = await waveforms.get(file.path, library.fingerprintOf(file.id))

    return peaks ? { bucketsPerSecond: BUCKETS_PER_SECOND, peaks } : null
  })

  handle('projects:list', () => projects.list())
  handle('projects:create', (_event, title, description) => projects.create(title, description))
  handle('projects:get', (_event, id) => projects.get(Number(id)))
  handle('projects:update', (_event, id, title, description) =>
    projects.update(Number(id), title, description)
  )
  handle('projects:delete', (_event, id) => {
    exports.cancel(Number(id))
    projects.delete(Number(id))
  })
  handle('projects:choose-aspect-ratio', (_event, id, width, height) =>
    projects.chooseAspectRatio(Number(id), Number(width), Number(height))
  )
  handle('projects:reset-aspect-ratio', (_event, id) => projects.resetAspectRatio(Number(id)))
  handle('projects:choose-fit', (_event, id, fit) => projects.chooseFit(Number(id), fit))

  handle('exports:status', (_event, projectId) => exports.status(Number(projectId)))
  handle('exports:start', async (event, projectId): Promise<{ cancelled: boolean }> => {
    const id = Number(projectId)
    const { blocker } = exports.status(id)

    if (blocker) {
      throw new UserError(blocker)
    }

    const target = await chooseSaveLocation(event, suggestedFilename(projects.get(id).title))

    if (!target) {
      return { cancelled: true }
    }

    exports.start(id, target)

    return { cancelled: false }
  })
  handle('exports:cancel', (_event, projectId) => exports.cancel(Number(projectId)))
  handle('exports:reveal', (_event, projectId) => {
    const path = exports.latestPath(Number(projectId))

    if (!path) {
      throw new UserError('The exported video is no longer where it was saved.')
    }

    shell.showItemInFolder(path)
  })

  handle('sections:add', (_event, projectId, title, notes) =>
    sections.add(Number(projectId), title, notes)
  )
  handle('sections:update', (_event, id, title, notes) => sections.update(Number(id), title, notes))
  handle('sections:move-to', (_event, id, index) => sections.moveTo(Number(id), Number(index)))
  handle('sections:remove', (_event, id) => sections.remove(Number(id)))
  handle('sections:use-file', (_event, id, libraryFileId) =>
    sections.useFile(Number(id), Number(libraryFileId))
  )
  handle('sections:clear-file', (_event, id) => sections.clearFile(Number(id)))
  handle('sections:trim', (_event, id, startMs, endMs) =>
    sections.trim(Number(id), optionalNumber(startMs), optionalNumber(endMs))
  )
  handle('sections:add-cut', (_event, sectionId, startMs, endMs, label) =>
    sections.addCut(Number(sectionId), Number(startMs), Number(endMs), label)
  )
  handle('sections:update-cut', (_event, cutId, startMs, endMs, label) =>
    sections.updateCut(Number(cutId), Number(startMs), Number(endMs), label)
  )
  handle('sections:remove-cut', (_event, cutId) => sections.removeCut(Number(cutId)))
  handle('sections:add-from-library', (_event, projectId, libraryFileIds) =>
    sections.addFromLibrary(
      Number(projectId),
      Array.isArray(libraryFileIds) ? libraryFileIds.map(Number) : []
    )
  )

  handle('sections:choose-file', async (event, id): Promise<ChooseFileResult> => {
    const [path] = await chooseVideos(event, { title: 'Choose the file for this section' })

    if (!path) {
      return { cancelled: true, refused: null }
    }

    const { added, refused } = await library.add([path])

    if (added.length === 0) {
      return { cancelled: false, refused: refused[0] ?? null }
    }

    sections.useFile(Number(id), added[0].id)

    return { cancelled: false, refused: null }
  })

  handle('sections:add-from-files', async (event, projectId): Promise<NewSectionsResult> => {
    const paths = await chooseVideos(event, { title: 'New sections from files', multiple: true })

    if (paths.length === 0) {
      return { cancelled: true, added: 0, refused: [] }
    }

    const { added, refused } = await library.add(paths)
    const count = sections.addFromLibrary(
      Number(projectId),
      added.map((file) => file.id)
    )

    return { cancelled: false, added: count, refused }
  })
}

/**
 * Register a handler that always replies with an `IpcReply`. A UserError
 * becomes `{ ok: false }` with its message; anything else is a bug, so it is
 * logged and the page gets a generic message.
 */
function handle(
  channel: string,
  work: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
): void {
  ipcMain.handle(channel, async (event, ...args): Promise<IpcReply<unknown>> => {
    try {
      return { ok: true, value: await work(event, ...args) }
    } catch (error) {
      if (error instanceof UserError) {
        return { ok: false, error: error.message }
      }

      console.error(`IPC ${channel} failed:`, error)

      return { ok: false, error: 'Something went wrong. Try again, or restart the app.' }
    }
  })
}

/**
 * Ask for video files with the Mac's open panel, attached to the window that
 * asked. Resolves to an empty list when the panel is cancelled. The async
 * form keeps the app responsive while the panel is open.
 */
async function chooseVideos(
  event: IpcMainInvokeEvent,
  { title, multiple = false }: { title: string; multiple?: boolean }
): Promise<string[]> {
  const window = BrowserWindow.fromWebContents(event.sender)
  const options: Electron.OpenDialogOptions = {
    title,
    buttonLabel: multiple ? 'Add' : 'Choose',
    properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: [{ name: 'Video files', extensions: VIDEO_EXTENSIONS }]
  }

  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)

  return result.canceled ? [] : result.filePaths
}

/**
 * Ask where to save the export with the Mac's save panel, starting in the
 * Movies folder. macOS itself asks before replacing an existing file.
 */
async function chooseSaveLocation(
  event: IpcMainInvokeEvent,
  filename: string
): Promise<string | null> {
  const window = BrowserWindow.fromWebContents(event.sender)
  const options: Electron.SaveDialogOptions = {
    title: 'Export the video',
    buttonLabel: 'Export',
    defaultPath: join(app.getPath('videos'), filename),
    filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    properties: ['createDirectory']
  }

  const result = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options)

  if (result.canceled || !result.filePath) {
    return null
  }

  return result.filePath.toLowerCase().endsWith('.mp4') ? result.filePath : `${result.filePath}.mp4`
}

/** The project's title as a file name: characters Finder dislikes become dashes. */
export function suggestedFilename(title: string): string {
  const name = title.replace(/[/:*?"<>|\\]+/g, '-').replace(/^[\s.-]+|[\s.-]+$/g, '')

  return `${name || 'Video'}.mp4`
}

function optionalNumber(value: unknown): number | null {
  return value === null || value === undefined || value === '' ? null : Number(value)
}
