import { existsSync } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { ExportProgress, ExportStatus, ExportSummary } from '../../shared/api'
import { UserError } from '../errors'
import type { Library } from '../library/library'
import type { ProbeFile } from '../media/probe'
import type { Projects } from '../projects/projects'
import { decideFrame, type FrameDecision, presentFrame } from './frame'
import { ExportCancelled, ExportFailed, type Encoder } from './ffmpeg'
import type { MezzanineCache } from './mezzanine-cache'
import { buildRecipe, partKey, type Recipe, type RecipeOutcome } from './recipe'
import type { ExportSettings } from './settings'

/** What the exporter tells the window: progress, or that a project's export ended. */
export type ExportEvent = ExportProgress | { projectId: number; finished: true }

interface ExportRow {
  id: number
  project_id: number
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  recipe_hash: string
  width: number
  height: number
  path: string | null
  duration_ms: number | null
  failure_reason: string | null
  finished_at: string | null
}

interface Job {
  exportId: number
  projectId: number
  recipe: Recipe
  target: string
  controller: AbortController
  progress: ExportProgress
}

/** Joining is quick (streams are copied), so it gets the last sliver of the bar. */
const JOINING_SHARE = 0.03
const PROGRESS_INTERVAL_MS = 250

/**
 * Exporting projects: working out whether a project can be exported, making
 * the video one export at a time (ffmpeg uses every core), reporting
 * progress, cancelling, and remembering each project's latest export.
 *
 * The exported video is the person's own file, written where they chose. It
 * appears there only once complete; a failed or cancelled export leaves
 * nothing behind and never overwrites what was there. The app never deletes
 * an exported video.
 */
export class Exports {
  private readonly queue: Job[] = []
  private current: Job | null = null
  private draining: Promise<void> | null = null
  private lastNotified = 0

  constructor(
    private readonly database: DatabaseSync,
    private readonly projects: Projects,
    private readonly library: Library,
    private readonly encoder: Encoder,
    private readonly cache: MezzanineCache,
    private readonly probe: ProbeFile,
    private readonly settings: ExportSettings,
    private readonly notify: (event: ExportEvent) => void = () => {}
  ) {}

  /** Everything the editor's Frame and Export cards show. */
  status(projectId: number): ExportStatus {
    const { frame, outcome, fit } = this.plan(projectId)
    const latestDone = this.database
      .prepare(
        "select * from exports where project_id = ? and status = 'done' order by id desc limit 1"
      )
      .get(projectId) as ExportRow | undefined
    const lastAttempt = this.database
      .prepare('select * from exports where project_id = ? order by id desc limit 1')
      .get(projectId) as ExportRow | undefined

    return {
      frame: { ...presentFrame(frame) },
      fit,
      blocker: 'blocker' in outcome ? outcome.blocker : null,
      latest: latestDone ? present(latestDone) : null,
      isOutOfDate: Boolean(
        latestDone && ('blocker' in outcome || outcome.recipe.hash !== latestDone.recipe_hash)
      ),
      failure:
        lastAttempt && lastAttempt.status === 'failed' && lastAttempt.id !== latestDone?.id
          ? lastAttempt.failure_reason
          : null,
      progress: this.jobFor(projectId)?.progress ?? null
    }
  }

  /**
   * Start exporting the project to `target`. Refused while the project can't
   * be exported or is already exporting; otherwise it waits its turn behind
   * any other project's export.
   */
  start(projectId: number, target: string): number {
    const { outcome } = this.plan(projectId)

    if ('blocker' in outcome) {
      throw new UserError(outcome.blocker)
    }

    if (this.jobFor(projectId)) {
      throw new UserError('This project is already being exported.')
    }

    const { recipe } = outcome
    this.database
      .prepare("delete from exports where project_id = ? and status in ('failed', 'cancelled')")
      .run(projectId)
    const exportId = Number(
      this.database
        .prepare(
          `insert into exports (project_id, status, recipe, recipe_hash, width, height, path)
           values (?, 'queued', ?, ?, ?, ?, ?)`
        )
        .run(
          projectId,
          JSON.stringify(recipe),
          recipe.hash,
          recipe.canvas.width,
          recipe.canvas.height,
          target
        ).lastInsertRowid
    )

    const job: Job = {
      exportId,
      projectId,
      recipe,
      target,
      controller: new AbortController(),
      progress: {
        projectId,
        exportId,
        stage: 'queued',
        part: 0,
        partCount: recipe.parts.length,
        fraction: 0
      }
    }
    this.queue.push(job)
    this.notify(job.progress)
    this.drain()

    return exportId
  }

  /** Stop the project's export, running or waiting. Nothing is left at the target. */
  cancel(projectId: number): void {
    const waiting = this.queue.findIndex((job) => job.projectId === projectId)

    if (waiting >= 0) {
      const [job] = this.queue.splice(waiting, 1)
      this.finish(job, 'cancelled', null)

      return
    }

    if (this.current?.projectId === projectId) {
      this.current.controller.abort()
    }
  }

  /** Stop everything, as the app quits. The next launch records them as interrupted. */
  abortAll(): void {
    this.queue.length = 0
    this.current?.controller.abort()
  }

  /** Resolves once nothing is queued or running. */
  async idle(): Promise<void> {
    while (this.draining) {
      await this.draining
    }
  }

  /** Where the export with this id was written, or null (it's not this project's latest, or not done). */
  pathOf(exportId: number): string | null {
    const row = this.database
      .prepare("select path from exports where id = ? and status = 'done'")
      .get(exportId) as { path: string } | undefined

    return row?.path ?? null
  }

  /** The project's latest finished video on disk, if it is still there. */
  latestPath(projectId: number): string | null {
    const latest = this.status(projectId).latest

    return latest?.fileExists ? latest.path : null
  }

  /**
   * Exports the app was making when it last quit or crashed: mark them failed
   * and remove their half-written files. Run once at startup.
   */
  async failInterrupted(): Promise<number> {
    const rows = this.database
      .prepare("select * from exports where status in ('queued', 'running')")
      .all() as unknown as ExportRow[]

    for (const row of rows) {
      if (row.path) {
        await rm(partialPathFor(row.path), { force: true })
      }

      this.database
        .prepare(
          `update exports set status = 'failed', failure_reason = ?, finished_at = datetime('now'),
             updated_at = datetime('now') where id = ?`
        )
        .run('The app closed during the export. Try again.', row.id)
    }

    return rows.length
  }

  private plan(projectId: number): {
    frame: FrameDecision
    outcome: RecipeOutcome
    fit: ExportStatus['fit']
  } {
    const project = this.projects.get(projectId)
    const frame = decideFrame(
      project.sections.map((section) => ({
        id: section.id,
        size: section.file
          ? { width: section.file.displayWidth, height: section.file.displayHeight }
          : null
      })),
      project.chosenRatio,
      this.settings.aspectTolerance
    )
    const outcome = buildRecipe(project, project.fit, frame, this.settings, (id) =>
      this.library.fingerprintOf(id)
    )

    return { frame, outcome, fit: project.fit }
  }

  /** The project's export that is queued or running. One being cancelled no longer counts. */
  private jobFor(projectId: number): Job | undefined {
    return this.current?.projectId === projectId && !this.current.controller.signal.aborted
      ? this.current
      : this.queue.find((job) => job.projectId === projectId)
  }

  private drain(): void {
    this.draining ??= (async () => {
      try {
        let job: Job | undefined

        while ((job = this.queue.shift())) {
          this.current = job
          await this.run(job)
          this.current = null
        }
      } finally {
        this.current = null
        this.draining = null
      }
    })()
  }

  private async run(job: Job): Promise<void> {
    const { recipe, controller } = job
    const signal = controller.signal
    const partial = partialPathFor(job.target)
    const totalMs = recipe.parts.reduce((sum, part) => sum + part.durationMs, 0) || 1
    let doneMs = 0

    this.database
      .prepare(
        "update exports set status = 'running', started_at = datetime('now'), updated_at = datetime('now') where id = ?"
      )
      .run(job.exportId)

    try {
      const pieces: string[] = []

      for (const [index, part] of recipe.parts.entries()) {
        this.report(job, 'preparing', index + 1, (doneMs / totalMs) * (1 - JOINING_SHARE), true)

        if (!existsSync(part.path)) {
          throw new ExportFailed(`The file for section ${index + 1} is missing: ${part.path}`)
        }

        const key = partKey(recipe, part, this.settings)
        const piece =
          (await this.cache.find(key)) ??
          (await this.cache.create(key, (temporary) =>
            this.encoder.normalize(part, temporary, recipe.canvas, recipe.fit, {
              signal,
              onProgress: (fraction) =>
                this.report(
                  job,
                  'preparing',
                  index + 1,
                  ((doneMs + fraction * part.durationMs) / totalMs) * (1 - JOINING_SHARE)
                )
            })
          ))

        pieces.push(piece)
        doneMs += part.durationMs
        this.database
          .prepare('update exports set parts_done = ? where id = ?')
          .run(index + 1, job.exportId)
      }

      this.report(job, 'joining', recipe.parts.length, 1 - JOINING_SHARE, true)
      await this.encoder.concat(pieces, partial, { signal })

      if (signal.aborted) {
        throw new ExportCancelled()
      }

      await rename(partial, job.target)
      const durationMs = (await this.probe(job.target))?.durationMs ?? null
      this.finish(job, 'done', null, durationMs)
    } catch (error) {
      await rm(partial, { force: true })

      if (error instanceof ExportCancelled || signal.aborted) {
        this.finish(job, 'cancelled', null)
      } else if (error instanceof ExportFailed) {
        if (error.detail) {
          console.error(`Export ${job.exportId}: ${error.message}\n${error.detail}`)
        }

        this.finish(job, 'failed', error.message)
      } else {
        console.error(`Export ${job.exportId} failed:`, error)
        this.finish(job, 'failed', 'The export stopped unexpectedly. Try again.')
      }
    }
  }

  private finish(
    job: Job,
    status: 'done' | 'failed' | 'cancelled',
    reason: string | null,
    durationMs: number | null = null
  ): void {
    this.database
      .prepare(
        `update exports set status = ?, failure_reason = ?, duration_ms = ?, finished_at = datetime('now'),
           updated_at = datetime('now') where id = ?`
      )
      .run(status, reason, durationMs, job.exportId)

    if (status === 'done') {
      // Only the latest export is remembered. Older rows go; their videos stay where they are.
      this.database
        .prepare('delete from exports where project_id = ? and id < ?')
        .run(job.projectId, job.exportId)
    }

    this.notify({ projectId: job.projectId, finished: true })
  }

  private report(
    job: Job,
    stage: ExportProgress['stage'],
    part: number,
    fraction: number,
    force = false
  ): void {
    if (job.controller.signal.aborted) {
      return
    }

    job.progress = { ...job.progress, stage, part, fraction: Math.min(1, fraction) }
    const now = Date.now()

    if (force || now - this.lastNotified >= PROGRESS_INTERVAL_MS) {
      this.lastNotified = now
      this.notify(job.progress)
    }
  }
}

/** Where an export is written until it is complete: a hidden file beside the target. */
export function partialPathFor(target: string): string {
  return join(dirname(target), `.${basename(target)}.partial`)
}

function present(row: ExportRow): ExportSummary {
  return {
    id: row.id,
    state: row.status,
    path: row.path ?? '',
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    failureReason: row.failure_reason,
    finishedAt: row.finished_at ? `${row.finished_at.replace(' ', 'T')}Z` : null,
    fileExists: Boolean(row.path && existsSync(row.path))
  }
}
