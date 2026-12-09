import { parse } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { keptDuration, type Range } from '../../shared/cuts'
import { transaction } from '../database'
import { optionalText, requireTitle, UserError } from '../errors'
import type { Library } from '../library/library'

/** A trimmed or cut section must be at least this long to be worth keeping. */
const SHORTEST_TRIM_MS = 500
/** A shorter cut is almost certainly a slip of the mouse. */
const SHORTEST_CUT_MS = 100

interface SectionRow {
  id: number
  project_id: number
  position: number
  library_file_id: number | null
  trim_start_ms: number | null
  trim_end_ms: number | null
}

/**
 * Adding, editing, reordering and removing a project's sections, giving each
 * one its file from the library, trimming it, and cutting parts out of it.
 *
 * Swapping or removing a section's file never touches the library entry or
 * the file on disk. Every change marks the project as changed.
 */
export class Sections {
  constructor(
    private readonly database: DatabaseSync,
    private readonly library: Library
  ) {}

  /** Add a section at the end of the project, with no file yet unless one is given. */
  add(
    projectId: number,
    title: unknown,
    notes: unknown = null,
    libraryFileId: number | null = null
  ): number {
    return transaction(this.database, () => {
      if (!this.database.prepare('select 1 from projects where id = ?').get(projectId)) {
        throw new UserError('This project no longer exists.')
      }

      if (libraryFileId !== null) {
        this.requireFile(libraryFileId)
      }

      const { last } = this.database
        .prepare('select coalesce(max(position), 0) as last from sections where project_id = ?')
        .get(projectId) as { last: number }
      const result = this.database
        .prepare(
          'insert into sections (project_id, position, title, notes, library_file_id) values (?, ?, ?, ?, ?)'
        )
        .run(projectId, last + 1, requireTitle(title), optionalText(notes), libraryFileId)

      this.touchProject(projectId)

      return Number(result.lastInsertRowid)
    })
  }

  /**
   * One new section per library file, at the end of the project in file-name
   * order (screen recordings are named by when they were made), each titled
   * after its file.
   */
  addFromLibrary(projectId: number, libraryFileIds: number[]): number {
    const files = [...new Set(libraryFileIds)]
      .map((id) => this.requireFile(id))
      .sort((a, b) =>
        a.filename.localeCompare(b.filename, undefined, { numeric: true, sensitivity: 'base' })
      )

    return transaction(this.database, () => {
      for (const file of files) {
        this.add(projectId, parse(file.filename).name.slice(0, 255) || file.filename, null, file.id)
      }

      return files.length
    })
  }

  update(id: number, title: unknown, notes: unknown): void {
    const section = this.row(id)
    this.database
      .prepare(
        "update sections set title = ?, notes = ?, updated_at = datetime('now') where id = ?"
      )
      .run(requireTitle(title), optionalText(notes), id)
    this.touchProject(section.project_id)
  }

  /**
   * Swap the section with its neighbour: -1 moves it earlier, 1 later. At
   * either end there is nothing to swap with and nothing changes.
   */
  move(id: number, direction: -1 | 1): void {
    transaction(this.database, () => {
      const section = this.row(id)
      const neighbour = this.database
        .prepare(
          direction < 0
            ? 'select id, position from sections where project_id = ? and position < ? order by position desc limit 1'
            : 'select id, position from sections where project_id = ? and position > ? order by position asc limit 1'
        )
        .get(section.project_id, section.position) as { id: number; position: number } | undefined

      if (!neighbour) {
        return
      }

      const setPosition = this.database.prepare('update sections set position = ? where id = ?')
      setPosition.run(neighbour.position, section.id)
      setPosition.run(section.position, neighbour.id)
      this.touchProject(section.project_id)
    })
  }

  /** Delete the section. Its file stays in the library and on disk. */
  remove(id: number): void {
    const section = this.database
      .prepare('select project_id from sections where id = ?')
      .get(id) as { project_id: number } | undefined

    if (section) {
      this.database.prepare('delete from sections where id = ?').run(id)
      this.touchProject(section.project_id)
    }
  }

  /**
   * Give the section this file, replacing any it had. The title, notes and
   * place stay; the trim and cuts are cleared, since they were set for the old file.
   */
  useFile(id: number, libraryFileId: number): void {
    const section = this.row(id)
    this.requireFile(libraryFileId)

    if (section.library_file_id === libraryFileId) {
      return
    }

    this.setFile(section, libraryFileId)
  }

  /** Leave the section waiting for a file. The file stays in the library. */
  clearFile(id: number): void {
    this.setFile(this.row(id), null)
  }

  /**
   * Set where the section's file starts and ends, in milliseconds; null for
   * the file's own start or end. Both null clears the trim.
   */
  trim(id: number, startMs: number | null, endMs: number | null): void {
    const section = this.row(id)
    const file = section.library_file_id === null ? null : this.library.get(section.library_file_id)

    if (!file) {
      throw new UserError('Give the section a file first.')
    }

    const lengthMs = file.durationMs
    const start = startMs !== null && startMs > 0 ? Math.round(startMs) : null
    const end = endMs !== null && endMs < lengthMs ? Math.round(endMs) : null

    if (start !== null && start >= lengthMs) {
      throw new UserError('The start is after the end of the file.')
    }

    if (start !== null && end !== null && end <= start) {
      throw new UserError('The end must come after the start.')
    }

    if ((end ?? lengthMs) - (start ?? 0) < SHORTEST_TRIM_MS) {
      throw new UserError('The trimmed section must be at least half a second long.')
    }

    if (keptDuration(lengthMs, start, end, this.cutsOf(id)) < SHORTEST_TRIM_MS) {
      throw new UserError('With its cuts, the trimmed section would be under half a second long.')
    }

    this.database
      .prepare(
        "update sections set trim_start_ms = ?, trim_end_ms = ?, updated_at = datetime('now') where id = ?"
      )
      .run(start, end, id)
    this.touchProject(section.project_id)
  }

  /**
   * Leave a stretch of the section's file out, in milliseconds from the
   * file's start. The file itself is never changed. Returns the cut's id.
   */
  addCut(sectionId: number, startMs: number, endMs: number, label: unknown = null): number {
    const section = this.row(sectionId)
    const range = this.checkCut(section, startMs, endMs, null)
    const result = this.database
      .prepare('insert into section_cuts (section_id, start_ms, end_ms, label) values (?, ?, ?, ?)')
      .run(sectionId, range.startMs, range.endMs, optionalText(label))
    this.touch(section)

    return Number(result.lastInsertRowid)
  }

  updateCut(cutId: number, startMs: number, endMs: number, label: unknown = null): void {
    const section = this.row(this.cutRow(cutId).section_id)
    const range = this.checkCut(section, startMs, endMs, cutId)
    this.database
      .prepare('update section_cuts set start_ms = ?, end_ms = ?, label = ? where id = ?')
      .run(range.startMs, range.endMs, optionalText(label), cutId)
    this.touch(section)
  }

  /** Put the cut stretch back into the section. */
  removeCut(cutId: number): void {
    const cut = this.database
      .prepare('select section_id from section_cuts where id = ?')
      .get(cutId) as { section_id: number } | undefined

    if (cut) {
      this.database.prepare('delete from section_cuts where id = ?').run(cutId)
      this.touch(this.row(cut.section_id))
    }
  }

  /** The cut as it would be stored, or why it can't be. `replacing` is the cut being edited. */
  private checkCut(
    section: SectionRow,
    startMs: number,
    endMs: number,
    replacing: number | null
  ): Range {
    const file = section.library_file_id === null ? null : this.library.get(section.library_file_id)

    if (!file) {
      throw new UserError('Give the section a file first.')
    }

    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      throw new UserError('Give the cut a start and an end.')
    }

    const range = {
      startMs: Math.max(0, Math.round(startMs)),
      endMs: Math.min(file.durationMs, Math.round(endMs))
    }

    if (range.startMs >= file.durationMs) {
      throw new UserError('The cut starts after the end of the file.')
    }

    if (range.endMs <= range.startMs) {
      throw new UserError('The end of the cut must come after its start.')
    }

    if (range.endMs - range.startMs < SHORTEST_CUT_MS) {
      throw new UserError('A cut must be at least a tenth of a second long.')
    }

    const others = this.cutsOf(section.id).filter((cut) => cut.id !== replacing)
    const kept = keptDuration(file.durationMs, section.trim_start_ms, section.trim_end_ms, [
      ...others,
      range
    ])

    if (kept < SHORTEST_TRIM_MS) {
      throw new UserError('That would cut almost all of the section. Keep at least half a second.')
    }

    return range
  }

  private cutsOf(sectionId: number): (Range & { id: number })[] {
    return this.database
      .prepare(
        'select id, start_ms as startMs, end_ms as endMs from section_cuts where section_id = ?'
      )
      .all(sectionId) as unknown as (Range & { id: number })[]
  }

  private cutRow(cutId: number): { section_id: number } {
    const row = this.database
      .prepare('select section_id from section_cuts where id = ?')
      .get(cutId) as { section_id: number } | undefined

    if (!row) {
      throw new UserError('This cut no longer exists.')
    }

    return row
  }

  private setFile(section: SectionRow, libraryFileId: number | null): void {
    transaction(this.database, () => {
      this.database
        .prepare(
          `update sections set library_file_id = ?, trim_start_ms = null, trim_end_ms = null,
             updated_at = datetime('now') where id = ?`
        )
        .run(libraryFileId, section.id)
      this.database.prepare('delete from section_cuts where section_id = ?').run(section.id)
      this.touchProject(section.project_id)
    })
  }

  private touch(section: SectionRow): void {
    this.database
      .prepare("update sections set updated_at = datetime('now') where id = ?")
      .run(section.id)
    this.touchProject(section.project_id)
  }

  private requireFile(libraryFileId: number): { id: number; filename: string } {
    const file = this.library.get(libraryFileId)

    if (!file) {
      throw new UserError('That file is no longer in the library.')
    }

    return file
  }

  private row(id: number): SectionRow {
    const row = this.database
      .prepare(
        'select id, project_id, position, library_file_id, trim_start_ms, trim_end_ms from sections where id = ?'
      )
      .get(id) as SectionRow | undefined

    if (!row) {
      throw new UserError('This section no longer exists.')
    }

    return row
  }

  private touchProject(projectId: number): void {
    this.database
      .prepare("update projects set updated_at = datetime('now') where id = ?")
      .run(projectId)
  }
}
