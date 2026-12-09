import { statSync } from 'node:fs'
import { basename } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { FileStatus, LibraryFile, SectionUse } from '../../shared/api'
import { transaction } from '../database'
import { UserError } from '../errors'
import type { Probe, ProbeFile } from '../media/probe'

interface LibraryFileRow {
  id: number
  path: string
  filename: string
  size_bytes: number
  modified_ms: number
  width: number
  height: number
  rotation: number
  duration_ms: number
  has_audio: number
}

/** What the library records about a file on disk. */
interface Facts {
  path: string
  filename: string
  sizeBytes: number
  modifiedMs: number
  probe: Probe
}

/**
 * The library of files every project's sections draw from: bringing files
 * in, listing them, and taking one out.
 *
 * A file stays where it is on disk. The library only remembers its path and
 * what ffprobe read from it, and nothing here ever writes to the file.
 */
export class Library {
  constructor(
    private readonly database: DatabaseSync,
    private readonly probe: ProbeFile
  ) {}

  /** Every file, newest first. */
  list(): LibraryFile[] {
    const rows = this.database
      .prepare('select * from library_files order by created_at desc, id desc')
      .all() as unknown as LibraryFileRow[]

    return rows.map((row) => this.present(row))
  }

  /**
   * Bring files into the library, in the order given. A file already in it
   * comes back as the same entry, read again if it changed since. Files that
   * are not readable videos are left out and named in `refused`.
   */
  async add(paths: string[]): Promise<{ added: LibraryFile[]; refused: string[] }> {
    const added: LibraryFile[] = []
    const refused: string[] = []

    for (const path of [...new Set(paths)]) {
      const existing = this.rowByPath(path)

      if (existing && this.statusOf(existing) === 'ok') {
        added.push(this.present(existing))
        continue
      }

      const facts = await this.read(path)

      if (!facts) {
        refused.push(basename(path))
        continue
      }

      const id = existing ? this.refit(existing.id, facts) : this.insert(facts)
      added.push(this.present(this.rowById(id)!))
    }

    return { added, refused }
  }

  /**
   * Take a file out of the library. One still used by a section stays, since
   * removing it would quietly empty that section. The file stays on disk.
   *
   * @throws UserError when a section uses it
   */
  remove(id: number): void {
    const row = this.rowById(id)

    if (!row) {
      return
    }

    const uses = this.usesOf(id).length

    if (uses > 0) {
      throw new UserError(
        uses === 1
          ? `${row.filename} is used in a section. Replace it there first.`
          : `${row.filename} is used in ${uses} sections. Replace it there first.`
      )
    }

    this.database.prepare('delete from library_files where id = ?').run(id)
  }

  /**
   * What stands in for the file's contents when deciding whether an export is
   * out of date: its size and modification time when the library last read it.
   */
  fingerprintOf(id: number): string {
    const row = this.rowById(id)

    return row ? `${row.size_bytes}:${row.modified_ms}` : ''
  }

  /** The file with this id, or null if it isn't in the library. */
  get(id: number): LibraryFile | null {
    const row = this.rowById(id)

    return row ? this.present(row) : null
  }

  /** Where the file with this id is on disk, or null if it isn't in the library. */
  pathOf(id: number): string | null {
    return this.rowById(id)?.path ?? null
  }

  private present(row: LibraryFileRow): LibraryFile {
    const quarterTurn = row.rotation === 90 || row.rotation === 270

    return {
      id: row.id,
      filename: row.filename,
      path: row.path,
      durationMs: row.duration_ms,
      displayWidth: quarterTurn ? row.height : row.width,
      displayHeight: quarterTurn ? row.width : row.height,
      hasAudio: row.has_audio === 1,
      status: this.statusOf(row),
      usedIn: this.usesOf(row.id)
    }
  }

  private statusOf(row: LibraryFileRow): FileStatus {
    const stats = statSync(row.path, { throwIfNoEntry: false })

    if (!stats?.isFile()) {
      return 'missing'
    }

    return stats.size !== row.size_bytes || Math.floor(stats.mtimeMs) !== row.modified_ms
      ? 'changed'
      : 'ok'
  }

  private usesOf(id: number): SectionUse[] {
    return this.database
      .prepare(
        `select projects.id as projectId, projects.title as projectTitle, sections.title as sectionTitle
         from sections join projects on projects.id = sections.project_id
         where sections.library_file_id = ?
         order by projects.title, sections.position`
      )
      .all(id) as unknown as SectionUse[]
  }

  /** What to record about the file at `path`, or null when it isn't a readable video. */
  private async read(path: string): Promise<Facts | null> {
    const stats = statSync(path, { throwIfNoEntry: false })

    if (!stats?.isFile()) {
      return null
    }

    const probe = await this.probe(path)

    if (!probe) {
      return null
    }

    return {
      path,
      filename: basename(path).slice(0, 250),
      sizeBytes: stats.size,
      modifiedMs: Math.floor(stats.mtimeMs),
      probe
    }
  }

  private insert(facts: Facts): number {
    const result = this.database
      .prepare(
        `insert into library_files
           (path, filename, size_bytes, modified_ms, width, height, rotation, duration_ms, has_audio)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(...this.columns(facts))

    return Number(result.lastInsertRowid)
  }

  /** Store what was just read from the file, and drop trims and cuts that no longer fit inside it. */
  private refit(id: number, facts: Facts): number {
    transaction(this.database, () => {
      this.database
        .prepare(
          `update library_files
           set path = ?, filename = ?, size_bytes = ?, modified_ms = ?, width = ?, height = ?,
               rotation = ?, duration_ms = ?, has_audio = ?, updated_at = datetime('now')
           where id = ?`
        )
        .run(...this.columns(facts), id)

      this.database
        .prepare(
          `update sections set trim_start_ms = null, trim_end_ms = null, updated_at = datetime('now')
           where library_file_id = ? and (trim_end_ms > ? or trim_start_ms >= ?)`
        )
        .run(id, facts.probe.durationMs, facts.probe.durationMs)

      this.database
        .prepare(
          `delete from section_cuts where end_ms > ?
           and section_id in (select id from sections where library_file_id = ?)`
        )
        .run(facts.probe.durationMs, id)
    })

    return id
  }

  private columns(facts: Facts): (string | number)[] {
    const { probe } = facts

    return [
      facts.path,
      facts.filename,
      facts.sizeBytes,
      facts.modifiedMs,
      probe.width,
      probe.height,
      probe.rotation,
      probe.durationMs,
      probe.hasAudio ? 1 : 0
    ]
  }

  private rowById(id: number): LibraryFileRow | undefined {
    return this.database.prepare('select * from library_files where id = ?').get(id) as
      LibraryFileRow | undefined
  }

  private rowByPath(path: string): LibraryFileRow | undefined {
    return this.database.prepare('select * from library_files where path = ?').get(path) as
      LibraryFileRow | undefined
  }
}
