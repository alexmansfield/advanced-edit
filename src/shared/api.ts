/**
 * The contract between the screens (renderer) and the main process. The
 * preload script exposes exactly this as `window.editor`; nothing else from
 * Node or Electron reaches the page.
 *
 * A call that fails for a reason the person can fix (a missing title, a
 * trim that ends before it starts) rejects with an Error whose message is
 * written for them and can be shown as is.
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

/** A project as the Projects list shows it. */
export interface ProjectSummary {
  id: number
  title: string
  description: string | null
  sectionCount: number
  /** Sections that have a file. */
  filledSectionCount: number
  /** ISO 8601, UTC. */
  updatedAt: string
}

export interface Section {
  id: number
  title: string
  notes: string | null
  /** The file the section plays, or null while it waits for one. */
  file: LibraryFile | null
  /** Where in the file the section starts and ends; null for the file's own start or end. */
  trimStartMs: number | null
  trimEndMs: number | null
}

export interface Project {
  id: number
  title: string
  description: string | null
  /** In the order they play. */
  sections: Section[]
}

/** Result of picking files that each become a new section. */
export interface NewSectionsResult {
  cancelled: boolean
  /** How many sections were made. */
  added: number
  refused: string[]
}

/** Result of picking one file on the Mac for a section. */
export interface ChooseFileResult {
  cancelled: boolean
  /** Set when the chosen file isn't a video the app can read. */
  refused: string | null
}

export interface EditorApi {
  library: {
    list(): Promise<LibraryFile[]>
    add(): Promise<AddFilesResult>
    remove(id: number): Promise<void>
  }
  projects: {
    list(): Promise<ProjectSummary[]>
    /** Resolves to the new project's id. */
    create(title: string, description: string | null): Promise<number>
    get(id: number): Promise<Project>
    update(id: number, title: string, description: string | null): Promise<void>
    /** Deletes the project and its sections. Library files stay. */
    delete(id: number): Promise<void>
  }
  sections: {
    add(projectId: number, title: string, notes: string | null): Promise<number>
    update(id: number, title: string, notes: string | null): Promise<void>
    /** -1 moves it earlier, 1 later. */
    move(id: number, direction: -1 | 1): Promise<void>
    remove(id: number): Promise<void>
    /** Open the Mac's file panel for one video and use it for the section. */
    chooseFile(id: number): Promise<ChooseFileResult>
    useFile(id: number, libraryFileId: number): Promise<void>
    clearFile(id: number): Promise<void>
    trim(id: number, startMs: number | null, endMs: number | null): Promise<void>
    /** Open the file panel; each video chosen becomes a section, in file-name order. */
    addFromFiles(projectId: number): Promise<NewSectionsResult>
    /** Each library file becomes a section, in file-name order. */
    addFromLibrary(projectId: number, libraryFileIds: number[]): Promise<number>
  }
  /** The URL a `<video>` element plays a library file from. */
  fileUrl(id: number): string
}

/** How the main process answers every call over IPC; the preload unwraps it. */
export type IpcReply<T> = { ok: true; value: T } | { ok: false; error: string }
