/**
 * The editor's MCP server, run by Claude Code over stdio. Installed, it runs
 * from inside the app (the installer registers this command):
 *
 *   ELECTRON_RUN_AS_NODE=1 "/Applications/Advanced Edit.app/Contents/MacOS/Advanced Edit" \
 *     "/Applications/Advanced Edit.app/Contents/Resources/app.asar/out/main/mcp.js"
 *
 * In development: `ELECTRON_RUN_AS_NODE=1 node_modules/.bin/electron out/main/mcp.js`.
 *
 * It opens the app's own database (the app may be open at the same time;
 * SQLite's WAL mode lets both read while one writes) and works through the
 * same services the app's screens use, so every rule the app enforces holds
 * here too. Nothing listens on a network port.
 *
 * Environment:
 * - `EDITOR_USER_DATA`: the app's data folder, for a throwaway copy in tests.
 * - `EDITOR_FFMPEG` / `EDITOR_FFPROBE` / `EDITOR_WHISPER` / `EDITOR_WHISPER_MODEL`: specific binaries or model.
 * - `EDITOR_WHISPER_LANGUAGE`: spoken language (default `en`).
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Exports } from '../main/export/exports'
import { ExportFailed, ffmpegEncoder } from '../main/export/ffmpeg'
import { MezzanineCache } from '../main/export/mezzanine-cache'
import { EXPORT_SETTINGS } from '../main/export/settings'
import { Library } from '../main/library/library'
import { findBinary } from '../main/media/binaries'
import { ffprobe } from '../main/media/probe'
import { TranscriptCache, whisperTranscriber } from '../main/media/transcribe'
import { Projects } from '../main/projects/projects'
import { Sections } from '../main/projects/sections'
import {
  APP_NAME,
  applicationSupportFolder,
  LEGACY_APP_NAME,
  moveLegacyUserData
} from '../main/user-data'
import { backUpOnce } from './backup'
import { createEditorServer } from './server'
import { openEditorDatabase, whisperModelPath } from './startup'

/** The app's data folder: where Electron puts it for this app's name. */
const userData = process.env['EDITOR_USER_DATA'] ?? applicationSupportFolder(APP_NAME)

const WHISPER_MODEL = whisperModelPath(userData, process.env['EDITOR_WHISPER_MODEL'])

/** `bin/` beside `out/` in the project, or the packaged app's Resources/bin. */
const bundledDirectory =
  [
    join(__dirname, '..', '..', 'bin'),
    ...(process.resourcesPath ? [join(process.resourcesPath, 'bin')] : [])
  ].find((directory) => existsSync(directory)) ?? join(__dirname, '..', '..', 'bin')

async function main(): Promise<void> {
  if (!process.env['EDITOR_USER_DATA']) {
    // Claude may start the server before the renamed app has moved its data.
    moveLegacyUserData(userData, applicationSupportFolder(LEGACY_APP_NAME))
  }

  const database = openEditorDatabase(userData)
  const ffprobePath = findBinary('ffprobe', {
    bundledDirectory,
    override: process.env['EDITOR_FFPROBE']
  })
  const ffmpegPath = findBinary('ffmpeg', {
    bundledDirectory,
    override: process.env['EDITOR_FFMPEG']
  })
  const whisperPath = findBinary('whisper-cli', {
    bundledDirectory,
    override: process.env['EDITOR_WHISPER']
  })
  const probe = ffprobePath ? ffprobe(ffprobePath) : async () => null
  const library = new Library(database, probe)
  const projects = new Projects(database, library)
  const missingFfmpeg = (): Promise<never> =>
    Promise.reject(new ExportFailed('ffmpeg is not installed.'))
  const exports = new Exports(
    database,
    projects,
    library,
    ffmpegPath
      ? ffmpegEncoder(ffmpegPath, probe, EXPORT_SETTINGS)
      : { normalize: missingFfmpeg, concat: missingFfmpeg },
    new MezzanineCache(join(userData, 'mezzanines')),
    probe,
    EXPORT_SETTINGS
  )

  let transcriptsUnavailable: string | undefined

  if (!ffmpegPath) {
    transcriptsUnavailable = 'ffmpeg is not installed.'
  } else if (!whisperPath) {
    transcriptsUnavailable =
      'whisper-cli is missing from this copy of Advanced Edit. Run the installer again to fix it.'
  } else if (!existsSync(WHISPER_MODEL)) {
    transcriptsUnavailable = `The speech model for transcripts is missing (${WHISPER_MODEL}). Run the installer again to download it.`
  }

  const transcripts =
    transcriptsUnavailable || !ffmpegPath || !whisperPath
      ? null
      : new TranscriptCache(
          join(userData, 'transcripts'),
          WHISPER_MODEL,
          whisperTranscriber({
            ffmpegPath,
            whisperPath,
            modelPath: WHISPER_MODEL,
            language: process.env['EDITOR_WHISPER_LANGUAGE'] ?? 'en'
          })
        )

  const server = createEditorServer({
    database,
    library,
    projects,
    sections: new Sections(database, library),
    exports,
    ffmpegPath,
    transcripts,
    transcriptsUnavailable,
    beforeChange: backUpOnce(database, join(userData, 'backups'))
  })

  // An export started here dies with this process; record it as cancelled, not running.
  const shutDown = async (): Promise<void> => {
    exports.abortAll()
    await Promise.race([exports.idle(), new Promise((resolve) => setTimeout(resolve, 3000))])
    database.close()
    process.exit(0)
  }

  process.stdin.on('close', shutDown)
  process.on('SIGTERM', shutDown)
  process.on('SIGINT', shutDown)

  await server.connect(new StdioServerTransport())
}

main().catch((error) => {
  // stdout carries the protocol, so anything for a person goes to stderr.
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
