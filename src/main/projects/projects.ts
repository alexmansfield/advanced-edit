import type { DatabaseSync } from 'node:sqlite'
import type { Fit, Project, ProjectSummary, Section } from '../../shared/api'
import { reduceRatio } from '../../shared/aspect-ratio'
import { optionalText, requireTitle, UserError } from '../errors'
import type { Library } from '../library/library'

interface ProjectRow {
  id: number
  title: string
  description: string | null
  aspect_width: number | null
  aspect_height: number | null
  fit: Fit
}

const FITS: Fit[] = ['blur', 'bars', 'crop']

interface CutRow {
  id: number
  section_id: number
  start_ms: number
  end_ms: number
  label: string | null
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
    const cuts = this.database
      .prepare(
        `select c.id, c.section_id, c.start_ms, c.end_ms, c.label from section_cuts c
         join sections s on s.id = c.section_id where s.project_id = ? order by c.start_ms, c.id`
      )
      .all(id) as unknown as CutRow[]

    return {
      id: project.id,
      title: project.title,
      description: project.description,
      fit: project.fit,
      chosenRatio:
        project.aspect_width && project.aspect_height
          ? { width: project.aspect_width, height: project.aspect_height }
          : null,
      sections: sections.map((section): Section => ({
        id: section.id,
        title: section.title,
        notes: section.notes,
        file: section.library_file_id === null ? null : this.library.get(section.library_file_id),
        trimStartMs: section.trim_start_ms,
        trimEndMs: section.trim_end_ms,
        cuts: cuts
          .filter((cut) => cut.section_id === section.id)
          .map((cut) => ({
            id: cut.id,
            startMs: cut.start_ms,
            endMs: cut.end_ms,
            label: cut.label
          }))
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

  /**
   * Pick the frame the project is exported in, overriding the shape its files
   * were recorded in. Only the ratio is kept, in lowest terms.
   */
  chooseAspectRatio(id: number, width: number, height: number): void {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw new UserError('That frame shape is not valid.')
    }

    const ratio = reduceRatio({ width, height })
    this.setColumns(id, 'aspect_width = ?, aspect_height = ?', ratio.width, ratio.height)
  }

  /** Go back to following the shape the files were recorded in. */
  resetAspectRatio(id: number): void {
    this.setColumns(id, 'aspect_width = null, aspect_height = null')
  }

  /** Choose how files of another shape are fitted into the frame. */
  chooseFit(id: number, fit: unknown): void {
    if (!FITS.includes(fit as Fit)) {
      throw new UserError('Choose blurred fill, bars or crop.')
    }

    this.setColumns(id, 'fit = ?', fit as Fit)
  }

  /**
   * Delete the project, its sections and its export records. The library
   * files and the exported videos themselves stay where they are.
   */
  delete(id: number): void {
    this.database.prepare('delete from projects where id = ?').run(id)
  }

  private setColumns(id: number, assignments: string, ...values: (string | number)[]): void {
    this.row(id)
    this.database
      .prepare(`update projects set ${assignments}, updated_at = datetime('now') where id = ?`)
      .run(...values, id)
  }

  private row(id: number): ProjectRow {
    const row = this.database
      .prepare(
        'select id, title, description, aspect_width, aspect_height, fit from projects where id = ?'
      )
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
