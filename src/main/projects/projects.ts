import type { DatabaseSync } from 'node:sqlite'
import type { Project, ProjectSummary, Section } from '../../shared/api'
import { optionalText, requireTitle, UserError } from '../errors'
import type { Library } from '../library/library'

interface ProjectRow {
  id: number
  title: string
  description: string | null
}

interface SectionRow {
  id: number
  title: string
  notes: string | null
  library_file_id: number | null
  trim_start_ms: number | null
  trim_end_ms: number | null
}

/** What can be done to a project as a whole. */
export class Projects {
  constructor(
    private readonly database: DatabaseSync,
    private readonly library: Library
  ) {}

  /** Every project, most recently changed first. */
  list(): ProjectSummary[] {
    return this.database
      .prepare(
        `select projects.id, projects.title, projects.description,
                count(sections.id) as sectionCount,
                count(sections.library_file_id) as filledSectionCount,
                projects.updated_at as updatedAt
         from projects left join sections on sections.project_id = projects.id
         group by projects.id
         order by projects.updated_at desc, projects.id desc`
      )
      .all()
      .map((row) => ({ ...(row as unknown as ProjectSummary), updatedAt: isoTime(row.updatedAt) }))
  }

  create(title: unknown, description: unknown): number {
    const result = this.database
      .prepare('insert into projects (title, description) values (?, ?)')
      .run(requireTitle(title), optionalText(description))

    return Number(result.lastInsertRowid)
  }

  /**
   * The project with its sections in order.
   *
   * @throws UserError when there is no such project
   */
  get(id: number): Project {
    const project = this.row(id)
    const sections = this.database
      .prepare(
        `select id, title, notes, library_file_id, trim_start_ms, trim_end_ms
         from sections where project_id = ? order by position, id`
      )
      .all(id) as unknown as SectionRow[]

    return {
      id: project.id,
      title: project.title,
      description: project.description,
      sections: sections.map((section): Section => ({
        id: section.id,
        title: section.title,
        notes: section.notes,
        file: section.library_file_id === null ? null : this.library.get(section.library_file_id),
        trimStartMs: section.trim_start_ms,
        trimEndMs: section.trim_end_ms
      }))
    }
  }

  update(id: number, title: unknown, description: unknown): void {
    this.row(id)
    this.database
      .prepare(
        "update projects set title = ?, description = ?, updated_at = datetime('now') where id = ?"
      )
      .run(requireTitle(title), optionalText(description), id)
  }

  /** Delete the project and its sections. The library files they used stay. */
  delete(id: number): void {
    this.database.prepare('delete from projects where id = ?').run(id)
  }

  private row(id: number): ProjectRow {
    const row = this.database
      .prepare('select id, title, description from projects where id = ?')
      .get(id) as ProjectRow | undefined

    if (!row) {
      throw new UserError('This project no longer exists.')
    }

    return row
  }
}

/** SQLite's `datetime('now')` (UTC, no zone) → ISO 8601. */
function isoTime(value: unknown): string {
  return `${String(value).replace(' ', 'T')}Z`
}
