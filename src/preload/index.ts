import { contextBridge, ipcRenderer } from 'electron'
import type { EditorApi, IpcReply } from '../shared/api'

type ProgressListener = Parameters<EditorApi['exports']['onProgress']>[0]

/**
 * Exposes `window.editor` to the page and nothing else. The window is
 * sandboxed, so this file may import only from 'electron'.
 */
async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const reply: IpcReply<T> = await ipcRenderer.invoke(channel, ...args)

  if (!reply.ok) {
    throw new Error(reply.error)
  }

  return reply.value
}

const editor: EditorApi = {
  library: {
    list: () => call('library:list'),
    add: () => call('library:add'),
    remove: (id) => call('library:remove', id),
    waveform: (id) => call('library:waveform', id)
  },
  projects: {
    list: () => call('projects:list'),
    create: (title, description) => call('projects:create', title, description),
    get: (id) => call('projects:get', id),
    update: (id, title, description) => call('projects:update', id, title, description),
    delete: (id) => call('projects:delete', id),
    chooseAspectRatio: (id, width, height) =>
      call('projects:choose-aspect-ratio', id, width, height),
    resetAspectRatio: (id) => call('projects:reset-aspect-ratio', id),
    chooseFit: (id, fit) => call('projects:choose-fit', id, fit)
  },
  exports: {
    status: (projectId) => call('exports:status', projectId),
    start: (projectId) => call('exports:start', projectId),
    cancel: (projectId) => call('exports:cancel', projectId),
    reveal: (projectId) => call('exports:reveal', projectId),
    onProgress: (listener: ProgressListener) => {
      const forward = (
        _event: Electron.IpcRendererEvent,
        progress: Parameters<ProgressListener>[0]
      ): void => listener(progress)
      ipcRenderer.on('exports:progress', forward)

      return () => ipcRenderer.off('exports:progress', forward)
    }
  },
  sections: {
    add: (projectId, title, notes) => call('sections:add', projectId, title, notes),
    update: (id, title, notes) => call('sections:update', id, title, notes),
    moveTo: (id, index) => call('sections:move-to', id, index),
    remove: (id) => call('sections:remove', id),
    chooseFile: (id) => call('sections:choose-file', id),
    useFile: (id, libraryFileId) => call('sections:use-file', id, libraryFileId),
    clearFile: (id) => call('sections:clear-file', id),
    trim: (id, startMs, endMs) => call('sections:trim', id, startMs, endMs),
    addCut: (sectionId, startMs, endMs, label) =>
      call('sections:add-cut', sectionId, startMs, endMs, label),
    updateCut: (cutId, startMs, endMs, label) =>
      call('sections:update-cut', cutId, startMs, endMs, label),
    removeCut: (cutId) => call('sections:remove-cut', cutId),
    addFromFiles: (projectId) => call('sections:add-from-files', projectId),
    addFromLibrary: (projectId, libraryFileIds) =>
      call('sections:add-from-library', projectId, libraryFileIds)
  },
  onOutsideChange: (listener) => {
    const forward = (): void => listener()
    ipcRenderer.on('database:changed', forward)

    return () => ipcRenderer.off('database:changed', forward)
  },
  fileUrl: (id) => `media://file/${id}`,
  exportUrl: (id) => `media://export/${id}`
}

contextBridge.exposeInMainWorld('editor', editor)
