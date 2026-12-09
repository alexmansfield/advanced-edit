/**
 * The contract between the screens (renderer) and the main process. The
 * preload script exposes exactly this as `window.editor`; nothing else from
 * Node or Electron reaches the page.
 */

/** Whether a library file is still where, and what, the library recorded. */
export type FileStatus = 'ok' | 'missing' | 'changed'

export interface SectionUse {
  projectId: number
  projectTitle: string
  sectionTitle: string
}

export interface LibraryFile {
  id: number
  filename: string
  path: string
  durationMs: number
  /** Size as displayed, with rotation applied. */
  displayWidth: number
  displayHeight: number
  hasAudio: boolean
  status: FileStatus
  usedIn: SectionUse[]
}

export interface AddFilesResult {
  /** True when the dialog was closed without choosing anything. */
  cancelled: boolean
  added: LibraryFile[]
  /** Names of chosen files that are not videos the app can read. */
  refused: string[]
}

export type RemoveFileResult = { removed: true } | { removed: false; reason: string }

export interface EditorApi {
  library: {
    list(): Promise<LibraryFile[]>
    add(): Promise<AddFilesResult>
    remove(id: number): Promise<RemoveFileResult>
  }
  /** The URL a `<video>` element plays a library file from. */
  fileUrl(id: number): string
}
