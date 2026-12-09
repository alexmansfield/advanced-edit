import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { LibraryFile, Project, Section } from '../shared/api'
import { keptDuration, keptRanges, type Range } from '../shared/cuts'
import { transaction } from '../main/database'
import { UserError } from '../main/errors'
import type { Exports } from '../main/export/exports'
import type { Library } from '../main/library/library'
import { findQuietStretches, findStillStretches, grabFrame } from '../main/media/scan'
import type { TranscriptCache } from '../main/media/transcribe'
import type { Projects } from '../main/projects/projects'
import type { Sections } from '../main/projects/sections'
import { SHORTEST_CUT_MS } from '../shared/timeline'
import { clock, markKept, transcriptLines } from './transcript-text'

export interface EditorServerOptions {
  database: DatabaseSync
  library: Library
  projects: Projects
  sections: Sections
  exports: Exports
  /** Null when ffmpeg isn't installed; frame and pause tools then say so. */
  ffmpegPath: string | null
  /** Null when whisper.cpp or its model is missing; the reason is in `transcriptsUnavailable`. */
  transcripts: TranscriptCache | null
  transcriptsUnavailable?: string
  /** Called before every change, so the database can be backed up first. */
  beforeChange?: () => void
}

/** Ids from the person or from Claude: whole and positive. */
const id = z.number().int().positive()
const ms = z.number().finite().min(0)

/** How much of a pause is left on each side when it's suggested as a cut, so words aren't clipped. */
const DEFAULT_PAD_MS = 150
/** A pause counts as on a still screen when the picture is still for this much of it. */
const STILL_SHARE = 0.8
const MOST_FRAMES = 12

const INSTRUCTIONS = `Edits projects in the Advanced Evaluations Video Editor, the Mac app on this computer that joins recorded sections into one demo video.

Words: a project holds ordered sections; each section plays one library file (or none yet). A trim sets where the section starts and ends in its file; a cut is a labelled stretch of the file left out. Files are never changed: trims and cuts are only notes the export follows. Export joins every section into one MP4.

Times are always milliseconds in the section's own file (the file's timeline, as the app's player shows it), never in the trimmed section or the export. Use locate_in_export to turn a time in the exported video into a section and file time.

Typical edit: get_project → get_transcript (lines show [m:ss.cc–m:ss.cc]; ~~struck~~ words are already left out) → find_pauses for dead air → get_frames to see the screen → add_cuts with labels → get_project to check lengths. Give every cut a short label saying what was removed. Propose large cuts to the person before making them.

The app shows changes within a second or two. Each first change after the server starts backs up the database.`

/** The MCP server behind the editor: every tool reads or writes the app's own database through its services. */
export function createEditorServer(options: EditorServerOptions): McpServer {
  const { database, library, projects, sections, exports } = options
  const server = new McpServer(
    { name: 'video-editor', version: '1.0.0' },
    { instructions: INSTRUCTIONS }
  )

  const change = <T>(work: () => T): T => {
    options.beforeChange?.()

    return work()
  }

  const section = (sectionId: number): { project: Project; section: Section; index: number } => {
    const projectId = (
      database.prepare('select project_id from sections where id = ?').get(sectionId) as
        { project_id: number } | undefined
    )?.project_id

    if (projectId === undefined) {
      throw new UserError(`There is no section ${sectionId}.`)
    }

    const project = projects.get(projectId)
    const index = project.sections.findIndex((candidate) => candidate.id === sectionId)

    return { project, section: project.sections[index], index }
  }

  const fileOf = (target: {
    section_id?: number
    library_file_id?: number
  }): {
    file: LibraryFile
    kept: Range[] | null
  } => {
    if (target.section_id !== undefined) {
      const { section: found } = section(target.section_id)

      if (!found.file) {
        throw new UserError(`Section ${found.id} has no file yet.`)
      }

      return { file: found.file, kept: keptRangesOf(found) }
    }

    if (target.library_file_id !== undefined) {
      const file = library.get(target.library_file_id)

      if (!file) {
        throw new UserError(`There is no library file ${target.library_file_id}.`)
      }

      return { file, kept: null }
    }

    throw new UserError('Give a section_id or a library_file_id.')
  }

  const requireFfmpeg = (): string => {
    if (!options.ffmpegPath) {
      throw new UserError('ffmpeg is not installed. Run `npm run bundle-ffmpeg` in the app folder.')
    }

    return options.ffmpegPath
  }

  const requireReadable = (file: LibraryFile): void => {
    if (file.status === 'missing') {
      throw new UserError(`${file.filename} is no longer at ${file.path}.`)
    }
  }

  const sectionTarget = {
    section_id: id.optional().describe('A section: its file, with its trim and cuts marked.'),
    library_file_id: id.optional().describe('Or any library file, whole.')
  }

  // Reading

  server.registerTool(
    'list_projects',
    {
      description: 'Every project, most recently changed first.',
      annotations: { readOnlyHint: true }
    },
    () => reply(() => projects.list())
  )

  server.registerTool(
    'get_project',
    {
      description:
        'A project with its sections in play order: each section’s file, trim, cuts, how long it plays, and where it starts in the export. Also the frame, export blockers and whether the last export is out of date.',
      inputSchema: { project_id: id },
      annotations: { readOnlyHint: true }
    },
    ({ project_id }) => reply(() => describeProject(projects.get(project_id), exports))
  )

  server.registerTool(
    'list_library',
    {
      description:
        'Files in the library, newest first, with the sections that use them. Optionally only names containing `query`.',
      inputSchema: { query: z.string().optional() },
      annotations: { readOnlyHint: true }
    },
    ({ query }) =>
      reply(() =>
        library
          .list()
          .filter((file) => !query || file.filename.toLowerCase().includes(query.toLowerCase()))
          .map(describeFile)
      )
  )

  server.registerTool(
    'get_transcript',
    {
      description:
        'What is said in a section’s file (or any library file), with times in the file. The first call for a file transcribes it with whisper.cpp on this Mac, which takes roughly a tenth of the file’s length; later calls are instant. Words the export leaves out (cut or trimmed off) are wrapped in ~~…~~.',
      inputSchema: {
        ...sectionTarget,
        from_ms: ms.optional().describe('Only words from here on.'),
        to_ms: ms.optional().describe('Only words before here.'),
        words: z
          .boolean()
          .optional()
          .describe('Also return every word with its own start and end, for exact cut edges.')
      },
      annotations: { readOnlyHint: true }
    },
    (args) =>
      replyAsync(async () => {
        const { file, kept } = fileOf(args)
        requireReadable(file)

        if (!options.transcripts) {
          throw new UserError(options.transcriptsUnavailable ?? 'Transcription is not set up.')
        }

        const transcript = await options.transcripts.get(file.path, library.fingerprintOf(file.id))

        if (!transcript) {
          return { file: file.filename, text: '(This file has no sound.)' }
        }

        const marked = markKept(transcript.words, kept ?? [{ startMs: 0, endMs: Infinity }]).filter(
          (word) =>
            word.endMs > (args.from_ms ?? 0) && word.startMs < (args.to_ms ?? Number.MAX_VALUE)
        )

        return {
          file: file.filename,
          fileDurationMs: file.durationMs,
          model: transcript.model,
          text: transcriptLines(marked).join('\n') || '(Nothing is said here.)',
          ...(args.words
            ? {
                words: marked.map((word) => ({
                  startMs: word.startMs,
                  endMs: word.endMs,
                  text: word.text,
                  ...(word.kept ? {} : { kept: false })
                }))
              }
            : {})
        }
      })
  )

  server.registerTool(
    'find_pauses',
    {
      description:
        'Quiet stretches in the part of a section that still plays (trimmed-off and cut parts are skipped), longest first. Each says whether the screen is also still, and suggests a cut that leaves a little air on both sides. A pause on a moving screen is often someone clicking through, which may be worth keeping.',
      inputSchema: {
        section_id: id,
        shortest_ms: ms.optional().describe('Ignore pauses shorter than this. Default 700.'),
        noise_db: z
          .number()
          .max(0)
          .optional()
          .describe('Sound below this counts as quiet, in dB. Default -35.'),
        pad_ms: ms
          .optional()
          .describe(`Air left on each side in the suggested cut. Default ${DEFAULT_PAD_MS}.`),
        check_screen: z
          .boolean()
          .optional()
          .describe('Also check whether the picture moves during each pause. Default true.')
      },
      annotations: { readOnlyHint: true }
    },
    (args) =>
      replyAsync(async () => {
        const ffmpegPath = requireFfmpeg()
        const { section: found } = section(args.section_id)

        if (!found.file) {
          throw new UserError(`Section ${found.id} has no file yet.`)
        }

        requireReadable(found.file)
        const file = found.file
        const shortestMs = args.shortest_ms ?? 700
        const padMs = args.pad_ms ?? DEFAULT_PAD_MS
        const pauses: PauseDescription[] = []

        for (const window of keptRangesOf(found)) {
          if (window.endMs - window.startMs < shortestMs) {
            continue
          }

          const quiet = await findQuietStretches(ffmpegPath, file.path, {
            window,
            shortestMs,
            noiseDb: args.noise_db ?? -35,
            hasAudio: file.hasAudio
          })
          const still =
            args.check_screen === false || quiet.length === 0
              ? null
              : await findStillStretches(ffmpegPath, file.path, { window, shortestMs: 300 })

          pauses.push(...quiet.map((pause) => describePause(pause, still, padMs, window)))
        }

        pauses.sort((a, b) => b.durationMs - a.durationMs)

        return {
          section: found.title,
          pauseCount: pauses.length,
          totalMs: pauses.reduce((sum, pause) => sum + pause.durationMs, 0),
          pauses
        }
      })
  )

  server.registerTool(
    'get_frames',
    {
      description: `Stills from a section’s file (or any library file) at the given times in the file, to see what is on screen. At most ${MOST_FRAMES} per call.`,
      inputSchema: {
        ...sectionTarget,
        times_ms: z.array(ms).min(1).max(MOST_FRAMES),
        width: z.number().int().min(160).max(1600).optional().describe('Pixels wide. Default 640.')
      },
      annotations: { readOnlyHint: true }
    },
    async (args): Promise<CallToolResult> => {
      try {
        const ffmpegPath = requireFfmpeg()
        const { file } = fileOf(args)
        requireReadable(file)
        const content: CallToolResult['content'] = []

        for (const atMs of args.times_ms) {
          const at = Math.min(atMs, Math.max(0, file.durationMs - 50))
          const image = await grabFrame(ffmpegPath, file.path, at, args.width ?? 640)
          content.push({ type: 'text', text: `${clock(at)} (${Math.round(at)} ms)` })
          content.push({ type: 'image', data: image.toString('base64'), mimeType: 'image/jpeg' })
        }

        return { content }
      } catch (error) {
        return failure(error)
      }
    }
  )

  server.registerTool(
    'locate_in_export',
    {
      description:
        'Which section, and which time in its file, plays at a given time in the exported video (as the project stands now).',
      inputSchema: { project_id: id, at_ms: ms },
      annotations: { readOnlyHint: true }
    },
    ({ project_id, at_ms }) =>
      reply(() => {
        let startsAt = 0

        for (const found of projects.get(project_id).sections) {
          for (const range of keptRangesOf(found)) {
            const length = range.endMs - range.startMs

            if (at_ms < startsAt + length) {
              const fileMs = range.startMs + (at_ms - startsAt)

              return {
                sectionId: found.id,
                section: found.title,
                fileMs: Math.round(fileMs),
                fileClock: clock(fileMs)
              }
            }

            startsAt += length
          }
        }

        throw new UserError(`The export is only ${clock(startsAt)} long.`)
      })
  )

  server.registerTool(
    'get_export_status',
    {
      description:
        'Whether the project can be exported, the last export’s file and whether it is out of date, and progress of an export started here.',
      inputSchema: { project_id: id },
      annotations: { readOnlyHint: true }
    },
    ({ project_id }) => reply(() => exports.status(project_id))
  )

  // Changing

  server.registerTool(
    'create_project',
    {
      description: 'Start a new, empty project. Returns its id.',
      inputSchema: { title: z.string(), description: z.string().optional() }
    },
    ({ title, description }) =>
      reply(() => change(() => ({ projectId: projects.create(title, description ?? null) })))
  )

  server.registerTool(
    'update_project',
    {
      description:
        'Rename a project or change its description, its frame shape, or how files of another shape fit it.',
      inputSchema: {
        project_id: id,
        title: z.string().optional(),
        description: z.string().nullable().optional(),
        aspect_ratio: z
          .string()
          .regex(/^(auto|\d+:\d+)$/)
          .optional()
          .describe('Such as "16:9", or "auto" to follow the shape the files were recorded in.'),
        fit: z
          .enum(['blur', 'bars', 'crop'])
          .optional()
          .describe('Files of another shape: blurred fill, bars, or cropped.')
      },
      annotations: { idempotentHint: true }
    },
    (args) =>
      reply(() =>
        change(() =>
          transaction(database, () => {
            const current = projects.get(args.project_id)

            if (args.title !== undefined || args.description !== undefined) {
              projects.update(
                current.id,
                args.title ?? current.title,
                args.description === undefined ? current.description : args.description
              )
            }

            if (args.aspect_ratio === 'auto') {
              projects.resetAspectRatio(current.id)
            } else if (args.aspect_ratio) {
              const [width, height] = args.aspect_ratio.split(':').map(Number)
              projects.chooseAspectRatio(current.id, width, height)
            }

            if (args.fit) {
              projects.chooseFit(current.id, args.fit)
            }

            return describeProject(projects.get(current.id), exports)
          })
        )
      )
  )

  server.registerTool(
    'add_section',
    {
      description:
        'Add a section to a project, with a library file or none yet (a placeholder). It goes at the end unless `position` (0 for first) is given.',
      inputSchema: {
        project_id: id,
        title: z.string(),
        notes: z.string().optional(),
        library_file_id: id.optional(),
        position: z.number().int().min(0).optional()
      }
    },
    (args) =>
      reply(() =>
        change(() =>
          transaction(database, () => {
            const sectionId = sections.add(
              args.project_id,
              args.title,
              args.notes ?? null,
              args.library_file_id ?? null
            )

            if (args.position !== undefined) {
              sections.moveTo(sectionId, args.position)
            }

            return describeSectionIn(section(sectionId))
          })
        )
      )
  )

  server.registerTool(
    'update_section',
    {
      description: 'Rename a section or change its notes.',
      inputSchema: {
        section_id: id,
        title: z.string().optional(),
        notes: z.string().nullable().optional()
      },
      annotations: { idempotentHint: true }
    },
    (args) =>
      reply(() =>
        change(() => {
          const { section: current } = section(args.section_id)
          sections.update(
            current.id,
            args.title ?? current.title,
            args.notes === undefined ? current.notes : args.notes
          )

          return describeSectionIn(section(current.id))
        })
      )
  )

  server.registerTool(
    'move_section',
    {
      description:
        'Put a section at `position` in its project (0 for first), the others keeping their order. Returns the new order.',
      inputSchema: { section_id: id, position: z.number().int().min(0) },
      annotations: { idempotentHint: true }
    },
    ({ section_id, position }) =>
      reply(() =>
        change(() => {
          sections.moveTo(section_id, position)

          return section(section_id).project.sections.map((found, index) => ({
            position: index,
            sectionId: found.id,
            title: found.title
          }))
        })
      )
  )

  server.registerTool(
    'remove_section',
    {
      description:
        'Delete a section with its trim and cuts. Its file stays in the library and on disk.',
      inputSchema: { section_id: id },
      annotations: { destructiveHint: true }
    },
    ({ section_id }) =>
      reply(() =>
        change(() => {
          const { section: found } = section(section_id)
          sections.remove(section_id)

          return { removed: found.title }
        })
      )
  )

  server.registerTool(
    'set_section_file',
    {
      description:
        'Give a section a library file, replacing the one it had (for a re-recording), or null to leave it waiting for one. Its title and place stay; its trim and cuts are cleared.',
      inputSchema: { section_id: id, library_file_id: id.nullable() },
      annotations: { destructiveHint: true }
    },
    ({ section_id, library_file_id }) =>
      reply(() =>
        change(() => {
          if (library_file_id === null) {
            sections.clearFile(section_id)
          } else {
            sections.useFile(section_id, library_file_id)
          }

          return describeSectionIn(section(section_id))
        })
      )
  )

  server.registerTool(
    'trim_section',
    {
      description:
        'Set where a section starts and ends in its file. Null means the file’s own start or end; both null clears the trim.',
      inputSchema: { section_id: id, start_ms: ms.nullable(), end_ms: ms.nullable() },
      annotations: { idempotentHint: true }
    },
    ({ section_id, start_ms, end_ms }) =>
      reply(() =>
        change(() => {
          sections.trim(section_id, start_ms, end_ms)

          return describeSectionIn(section(section_id))
        })
      )
  )

  server.registerTool(
    'add_cuts',
    {
      description: `Leave stretches of a section’s file out of the export, each with a label saying what was removed. All are added or, if any is refused, none. Shortest cut: ${SHORTEST_CUT_MS} ms. Returns the section with its new length.`,
      inputSchema: {
        section_id: id,
        cuts: z
          .array(
            z.object({
              start_ms: ms,
              end_ms: ms,
              label: z.string().describe('What is removed, such as "Pause before menus".')
            })
          )
          .min(1)
      }
    },
    ({ section_id, cuts }) =>
      reply(() =>
        change(() =>
          transaction(database, () => {
            const before = describeSectionIn(section(section_id)).playsMs
            const cutIds = cuts.map((cut, index) => {
              try {
                return sections.addCut(section_id, cut.start_ms, cut.end_ms, cut.label)
              } catch (error) {
                if (error instanceof UserError) {
                  throw new UserError(
                    `Cut ${index + 1} (${clock(cut.start_ms)}–${clock(cut.end_ms)}): ${error.message} Nothing was cut.`
                  )
                }

                throw error
              }
            })
            const after = describeSectionIn(section(section_id))

            return { cutIds, removedMs: before - after.playsMs, section: after }
          })
        )
      )
  )

  server.registerTool(
    'update_cut',
    {
      description: 'Move a cut’s edges or change its label.',
      inputSchema: {
        cut_id: id,
        start_ms: ms.optional(),
        end_ms: ms.optional(),
        label: z.string().nullable().optional()
      },
      annotations: { idempotentHint: true }
    },
    (args) =>
      reply(() =>
        change(() => {
          const row = database
            .prepare('select section_id, start_ms, end_ms, label from section_cuts where id = ?')
            .get(args.cut_id) as
            | { section_id: number; start_ms: number; end_ms: number; label: string | null }
            | undefined

          if (!row) {
            throw new UserError(`There is no cut ${args.cut_id}.`)
          }

          sections.updateCut(
            args.cut_id,
            args.start_ms ?? row.start_ms,
            args.end_ms ?? row.end_ms,
            args.label === undefined ? row.label : args.label
          )

          return describeSectionIn(section(row.section_id))
        })
      )
  )

  server.registerTool(
    'remove_cuts',
    {
      description: 'Put cut stretches back into their sections.',
      inputSchema: { cut_ids: z.array(id).min(1) },
      annotations: { idempotentHint: true }
    },
    ({ cut_ids }) =>
      reply(() =>
        change(() =>
          transaction(database, () => {
            for (const cutId of cut_ids) {
              sections.removeCut(cutId)
            }

            return { removed: cut_ids.length }
          })
        )
      )
  )

  server.registerTool(
    'add_library_files',
    {
      description:
        'Bring video files on this Mac into the library (they stay where they are). A file already there comes back as the same entry. Returns the entries, and the names of files that aren’t readable videos.',
      inputSchema: { paths: z.array(z.string().startsWith('/')).min(1) }
    },
    ({ paths }) =>
      replyAsync(async () => {
        options.beforeChange?.()
        const { added, refused } = await library.add(paths)

        return { added: added.map(describeFile), refused }
      })
  )

  server.registerTool(
    'start_export',
    {
      description:
        'Export the project to an MP4 at `path` (absolute; an existing file there is replaced once the export finishes). Runs in the background in this server; check it with get_export_status. The app shows the result when it is done.',
      inputSchema: { project_id: id, path: z.string().startsWith('/').endsWith('.mp4') }
    },
    ({ project_id, path }) =>
      reply(() =>
        change(() => ({
          exportId: exports.start(project_id, path),
          path,
          note: 'Started. Check progress with get_export_status.'
        }))
      )
  )

  server.registerTool(
    'cancel_export',
    {
      description: 'Stop an export started here. Nothing is left at its path.',
      inputSchema: { project_id: id }
    },
    ({ project_id }) =>
      reply(() => {
        exports.cancel(project_id)

        return { cancelled: true }
      })
  )

  return server
}

/** The parts of a section's file that play, as the player and export see them. */
function keptRangesOf(section: Section): Range[] {
  return section.file
    ? keptRanges(section.file.durationMs, section.trimStartMs, section.trimEndMs, section.cuts)
    : []
}

function describeFile(file: LibraryFile): Record<string, unknown> {
  return {
    id: file.id,
    filename: file.filename,
    path: file.path,
    durationMs: file.durationMs,
    duration: clock(file.durationMs),
    size: `${file.displayWidth}×${file.displayHeight}`,
    hasAudio: file.hasAudio,
    ...(file.status === 'ok' ? {} : { status: file.status }),
    usedIn: file.usedIn.map((use) => `${use.projectTitle} › ${use.sectionTitle}`)
  }
}

/** A section as tools report it. Clock strings sit beside milliseconds for reading at a glance. */
interface SectionDescription {
  sectionId: number
  position: number
  title: string
  notes: string | null
  file: Record<string, unknown> | null
  trimStartMs: number | null
  trimEndMs: number | null
  cuts: { cutId: number; startMs: number; endMs: number; span: string; label: string | null }[]
  playsMs: number
  plays: string
  startsInExportAt: string
}

interface PauseDescription {
  startMs: number
  endMs: number
  span: string
  durationMs: number
  /** Whether the picture is still for most of the pause; absent when not checked. */
  screenStill?: boolean
  suggestedCut: Range | null
}

function describeSection(
  section: Section,
  position: number,
  startsAtMs: number
): SectionDescription {
  const file = section.file
  const playsMs = file
    ? keptDuration(file.durationMs, section.trimStartMs, section.trimEndMs, section.cuts)
    : 0

  return {
    sectionId: section.id,
    position,
    title: section.title,
    notes: section.notes,
    file: file
      ? {
          id: file.id,
          filename: file.filename,
          durationMs: file.durationMs,
          size: `${file.displayWidth}×${file.displayHeight}`,
          hasAudio: file.hasAudio,
          ...(file.status === 'ok' ? {} : { status: file.status })
        }
      : null,
    trimStartMs: section.trimStartMs,
    trimEndMs: section.trimEndMs,
    cuts: section.cuts.map((cut) => ({
      cutId: cut.id,
      startMs: cut.startMs,
      endMs: cut.endMs,
      span: `${clock(cut.startMs)}–${clock(cut.endMs)}`,
      label: cut.label
    })),
    playsMs,
    plays: clock(playsMs),
    startsInExportAt: clock(startsAtMs)
  }
}

function describeSectionIn({
  project,
  index
}: {
  project: Project
  index: number
}): SectionDescription & { projectTotal: string } {
  let startsAt = 0
  let described: SectionDescription | null = null

  project.sections.forEach((candidate, position) => {
    const summary = describeSection(candidate, position, startsAt)

    if (position === index) {
      described = summary
    }

    startsAt += summary.playsMs
  })

  return { ...described!, projectTotal: clock(startsAt) }
}

function describeProject(project: Project, exports: Exports): Record<string, unknown> {
  let startsAt = 0
  const described = project.sections.map((section, position) => {
    const summary = describeSection(section, position, startsAt)
    startsAt += summary.playsMs

    return summary
  })
  const status = exports.status(project.id)

  return {
    projectId: project.id,
    title: project.title,
    description: project.description,
    totalMs: startsAt,
    total: clock(startsAt),
    frame: status.frame.label ?? status.frame.status,
    fit: project.fit,
    exportBlocker: status.blocker,
    lastExport: status.latest
      ? {
          path: status.latest.path,
          fileExists: status.latest.fileExists,
          isOutOfDate: status.isOutOfDate
        }
      : null,
    sections: described
  }
}

function describePause(
  pause: Range,
  still: Range[] | null,
  padMs: number,
  window: Range
): PauseDescription {
  const durationMs = pause.endMs - pause.startMs
  const stillMs = still
    ? still.reduce(
        (sum, range) =>
          sum +
          Math.max(0, Math.min(range.endMs, pause.endMs) - Math.max(range.startMs, pause.startMs)),
        0
      )
    : null
  // Pauses at the very start or end of the part that plays need no air on that side.
  const cutStart = pause.startMs <= window.startMs ? pause.startMs : pause.startMs + padMs
  const cutEnd = pause.endMs >= window.endMs ? pause.endMs : pause.endMs - padMs

  return {
    startMs: pause.startMs,
    endMs: pause.endMs,
    span: `${clock(pause.startMs)}–${clock(pause.endMs)}`,
    durationMs,
    ...(stillMs === null ? {} : { screenStill: stillMs / durationMs >= STILL_SHARE }),
    suggestedCut: cutEnd - cutStart >= SHORTEST_CUT_MS ? { startMs: cutStart, endMs: cutEnd } : null
  }
}

function reply(work: () => unknown): CallToolResult {
  try {
    return success(work())
  } catch (error) {
    return failure(error)
  }
}

async function replyAsync(work: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return success(await work())
  } catch (error) {
    return failure(error)
  }
}

function success(value: unknown): CallToolResult {
  if (value && typeof value === 'object' && 'text' in value && typeof value.text === 'string') {
    // A transcript reads better as text than as one long JSON string.
    const { text, ...rest } = value as { text: string }

    return {
      content: [
        { type: 'text', text: JSON.stringify(rest) },
        { type: 'text', text }
      ]
    }
  }

  return { content: [{ type: 'text', text: JSON.stringify(value) }] }
}

/**
 * A refusal the person (or Claude) can act on comes back as its message.
 * Anything else is a bug; its message is still the most useful thing to show.
 */
function failure(error: unknown): CallToolResult {
  const message =
    error instanceof UserError
      ? error.message
      : `Unexpected error: ${error instanceof Error ? error.message : String(error)}`

  return { content: [{ type: 'text', text: message }], isError: true }
}
