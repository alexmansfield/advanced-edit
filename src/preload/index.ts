import { contextBridge, ipcRenderer } from 'electron'
import type { EditorApi } from '../shared/api'

/**
 * Exposes `window.editor` to the page and nothing else. The window is
 * sandboxed, so this file may import only from 'electron'.
 */
const editor: EditorApi = {
  library: {
    list: () => ipcRenderer.invoke('library:list'),
    add: () => ipcRenderer.invoke('library:add'),
    remove: (id) => ipcRenderer.invoke('library:remove', id)
  },
  fileUrl: (id) => `media://file/${id}`
}

contextBridge.exposeInMainWorld('editor', editor)
