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

/** The loudness of a file's sound over time, for drawing its sound wave. */
export interface Waveform {
  /** How many peaks cover one second. */
  bucketsPerSecond: number
  /** The loudest moment of each bucket, 0–255, from the file's start. */
  peaks: Uint8Array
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

/** A stretch of a section's file left out, in milliseconds from the file's own start. */
export interface Cut {
  id: number
  startMs: number
  endMs: number
  /** What was cut, such as "Hotels and directions". */
  label: string | null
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
  /** Ranges left out of the file, sorted by start. Times are the file's, not the trimmed section's. */
  cuts: Cut[]
}

/** How a file of another shape is fitted into the project's frame. */
export type Fit = 'blur' | 'bars' | 'crop'

export interface Project {
  id: number
  title: string
  description: string | null
  fit: Fit
  /** The frame someone picked, in lowest terms; null to follow the files. */
  chosenRatio: { width: number; height: number } | null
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

/** The frame exports are made in, and why. */
export interface FrameInfo {
  /**
   * `pending`: no section has a file yet. `automatic`: every file has one
   * shape. `chosen`: someone picked. `needs-choice`: files disagree.
   */
  status: 'pending' | 'automatic' | 'chosen' | 'needs-choice'
  /** e.g. `16:9`; null unless automatic or chosen. */
  label: string | null
  /** The frame's shape, as `label` names it; null unless automatic or chosen. */
  ratio: { width: number; height: number } | null
  /** Sections grouped by their file's shape. */
  groups: { label: string; sectionIds: number[] }[]
  /** Shapes to offer when a choice is needed. */
  options: { width: number; height: number; label: string }[]
}

export type ExportState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

/** The project's most recent finished export. */
export interface ExportSummary {
  id: number
  state: ExportState
  /** Where the video was (or is being) written. */
  path: string
  width: number
  height: number
  durationMs: number | null
  failureReason: string | null
  /** ISO 8601, UTC. */
  finishedAt: string | null
  /** For a finished export: whether the file is still at `path`. */
  fileExists: boolean
}

/** Live progress of a running export. */
export interface ExportProgress {
  projectId: number
  exportId: number
  stage: 'queued' | 'preparing' | 'joining'
  /** 1-based section being prepared. */
  part: number
  partCount: number
  /** 0–1 for the whole export. */
  fraction: number
}

export interface ExportStatus {
  frame: FrameInfo
  fit: Fit
  /** Why the project can't be exported yet, or null when it can. */
  blocker: string | null
  latest: ExportSummary | null
  /** True when the latest finished export no longer matches the project. */
  isOutOfDate: boolean
  /** Why the most recent attempt failed, when it did (and came after `latest`). */
  failure: string | null
  /** Set while an export of this project is queued or running. */
  progress: ExportProgress | null
}

export interface EditorApi {
  library: {
    list(): Promise<LibraryFile[]>
    add(): Promise<AddFilesResult>
    remove(id: number): Promise<void>
    /** The file's sound wave, or null when it has no sound. Read once, then kept. */
    waveform(id: number): Promise<Waveform | null>
  }
  projects: {
    list(): Promise<ProjectSummary[]>
    /** Resolves to the new project's id. */
    create(title: string, description: string | null): Promise<number>
    get(id: number): Promise<Project>
    update(id: number, title: string, description: string | null): Promise<void>
    /** Deletes the project and its sections. Library files and exported videos stay. */
    delete(id: number): Promise<void>
    chooseAspectRatio(id: number, width: number, height: number): Promise<void>
    /** Go back to following the shape the files were recorded in. */
    resetAspectRatio(id: number): Promise<void>
    chooseFit(id: number, fit: Fit): Promise<void>
  }
  exports: {
    status(projectId: number): Promise<ExportStatus>
    /** Ask where to save, then start exporting there. */
    start(projectId: number): Promise<{ cancelled: boolean }>
    cancel(projectId: number): Promise<void>
    /** Show the project's latest exported video in Finder. */
    reveal(projectId: number): Promise<void>
    /** Called as exports progress and finish; returns a function that stops listening. */
    onProgress(
      listener: (progress: ExportProgress | { projectId: number; finished: true }) => void
    ): () => void
  }
  sections: {
    add(projectId: number, title: string, notes: string | null): Promise<number>
    update(id: number, title: string, notes: string | null): Promise<void>
    /** Put the section at `index` (0 for first), the others keeping their order. */
    moveTo(id: number, index: number): Promise<void>
    remove(id: number): Promise<void>
    /** Open the Mac's file panel for one video and use it for the section. */
    chooseFile(id: number): Promise<ChooseFileResult>
    useFile(id: number, libraryFileId: number): Promise<void>
    clearFile(id: number): Promise<void>
    trim(id: number, startMs: number | null, endMs: number | null): Promise<void>
    addCut(sectionId: number, startMs: number, endMs: number, label: string | null): Promise<number>
    updateCut(cutId: number, startMs: number, endMs: number, label: string | null): Promise<void>
    removeCut(cutId: number): Promise<void>
    /** Open the file panel; each video chosen becomes a section, in file-name order. */
    addFromFiles(projectId: number): Promise<NewSectionsResult>
    /** Each library file becomes a section, in file-name order. */
    addFromLibrary(projectId: number, libraryFileIds: number[]): Promise<number>
  }
  /**
   * Called when something outside the app (Claude, through the MCP server)
   * changes projects or the library; returns a function that stops listening.
   */
  onOutsideChange(listener: () => void): () => void
  /** The URL a `<video>` element plays a library file from. */
  fileUrl(id: number): string
  /** The URL a `<video>` element plays an export from. */
  exportUrl(id: number): string
}

/** How the main process answers every call over IPC; the preload unwraps it. */
export type IpcReply<T> = { ok: true; value: T } | { ok: false; error: string }
