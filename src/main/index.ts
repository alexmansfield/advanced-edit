import { app, BrowserWindow, protocol, screen, shell } from 'electron'
import { join } from 'node:path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { openDatabase, watchOutsideChanges } from './database'
import { registerIpc } from './ipc'
import { Library } from './library/library'
import { Projects } from './projects/projects'
import { Sections } from './projects/sections'
import { findBinary } from './media/binaries'
import { ffprobe } from './media/probe'
import { computePeaks, WaveformCache } from './media/waveform'
import { pruneTranscripts } from './media/transcribe'
import { mediaTargetFromUrl, serveVideo } from './media/serve'
import { Exports } from './export/exports'
import { ExportFailed, ffmpegEncoder } from './export/ffmpeg'
import { MezzanineCache } from './export/mezzanine-cache'
import { EXPORT_SETTINGS } from './export/settings'
import { isSafeExternalLink } from './navigation'
import { APP_NAME, userDataFolder } from './user-data'
import {
  DEFAULT_SIZE,
  fitToArea,
  readWindowState,
  SMALLEST_SIZE,
  writeWindowState
} from './window-state'

/**
 * `media://file/<id>` plays library files. It must be registered before the
 * app is ready; `stream` lets the player read ranges as it seeks.
 */
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true }
  }
])

// An installed copy and a development copy (`npm run dev`) each keep their own
// data, so both can be used on one Mac. Set before anything opens it.
app.setPath('userData', userDataFolder(!app.isPackaged))

/** Where the app's own ffmpeg/ffprobe are: `bin/` in dev, `Resources/bin` when packaged. */
const bundledBinDirectory = app.isPackaged
  ? join(process.resourcesPath, 'bin')
  : join(app.getAppPath(), 'bin')

/**
 * Set by automated walkthroughs (`EDITOR_TEST=1`): the window opens behind
 * whatever the person is using instead of taking focus, and keeps drawing,
 * running timers and playing video while covered, which Chromium otherwise
 * pauses for hidden windows (animation frames stop, so drags never finish).
 */
const isTestRun = process.env.EDITOR_TEST === '1'

if (isTestRun) {
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
}

function createWindow(): void {
  // It opens the way it was left, on the nearest display if that one has gone.
  const statePath = join(app.getPath('userData'), 'window.json')
  const saved = readWindowState(statePath)
  const placement = saved
    ? fitToArea(saved.bounds, screen.getDisplayMatching(saved.bounds).workArea)
    : DEFAULT_SIZE

  const mainWindow = new BrowserWindow({
    ...placement,
    minWidth: SMALLEST_SIZE.width,
    minHeight: SMALLEST_SIZE.height,
    show: false,
    title: app.isPackaged ? APP_NAME : `${APP_NAME} (Dev)`,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: !isTestRun
    }
  })

  // Keep the title above, not the page's <title>, so a development copy is labelled.
  mainWindow.on('page-title-updated', (event) => event.preventDefault())
  mainWindow.once('ready-to-show', () => {
    if (isTestRun) {
      mainWindow.showInactive()
    } else {
      mainWindow.show()
    }

    if (saved?.isFullScreen) {
      mainWindow.setFullScreen(true)
    } else if (saved?.isMaximized) {
      mainWindow.maximize()
    }
  })
  mainWindow.on('close', () =>
    writeWindowState(statePath, {
      bounds: mainWindow.getNormalBounds(),
      isMaximized: mainWindow.isMaximized(),
      isFullScreen: mainWindow.isFullScreen()
    })
  )

  // The app never opens windows of its own: web links go to the browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalLink(url)) shell.openExternal(url)

    return { action: 'deny' }
  })

  // Screens change by #hash, which doesn't fire this, so the window never needs
  // to load another page. Refusing every load also stops a file dropped on the
  // window from replacing the app.
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault()
    if (isSafeExternalLink(event.url)) shell.openExternal(event.url)
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.advancedevaluations.advancededit')

  // The packaged app takes its icon from build/icon.icns; in development the
  // Dock would otherwise show Electron's own.
  if (is.dev) {
    app.dock?.setIcon(join(app.getAppPath(), 'resources', 'icon.png'))
  }

  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))

  const userData = app.getPath('userData')
  const database = openDatabase(join(userData, 'editor.sqlite'))
  const locations = { bundledDirectory: bundledBinDirectory }
  const ffprobePath = findBinary('ffprobe', {
    ...locations,
    override: process.env['EDITOR_FFPROBE']
  })
  const ffmpegPath = findBinary('ffmpeg', { ...locations, override: process.env['EDITOR_FFMPEG'] })

  if (!ffprobePath || !ffmpegPath) {
    console.error(
      'ffmpeg or ffprobe was not found. Run `npm run bundle-ffmpeg` or install them with Homebrew.'
    )
  }

  const probe = ffprobePath ? ffprobe(ffprobePath) : async () => null
  const library = new Library(database, probe)
  const projects = new Projects(database, library)
  const cache = new MezzanineCache(join(userData, 'mezzanines'))
  const waveforms = new WaveformCache(join(userData, 'waveforms'), (path) =>
    ffmpegPath ? computePeaks(ffmpegPath, path) : Promise.resolve(null)
  )
  const exports = new Exports(
    database,
    projects,
    library,
    ffmpegPath
      ? ffmpegEncoder(ffmpegPath, probe, EXPORT_SETTINGS)
      : {
          normalize: () =>
            Promise.reject(new ExportFailed('ffmpeg is missing from this copy of the app.')),
          concat: () =>
            Promise.reject(new ExportFailed('ffmpeg is missing from this copy of the app.'))
        },
    cache,
    probe,
    EXPORT_SETTINGS,
    (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('exports:progress', event)
      }
    }
  )

  // Tidy up after the last run before anything new starts.
  exports
    .failInterrupted()
    .catch((error) => console.error('Clearing interrupted exports failed:', error))
  cache.prune(EXPORT_SETTINGS.mezzanineTtlDays).catch(() => {})
  waveforms.prune(EXPORT_SETTINGS.mezzanineTtlDays).catch(() => {})
  pruneTranscripts(join(userData, 'transcripts'), EXPORT_SETTINGS.mezzanineTtlDays).catch(() => {})
  app.on('before-quit', () => exports.abortAll())

  protocol.handle('media', (request) => {
    const target = mediaTargetFromUrl(request.url)
    const path =
      target === null
        ? null
        : target.kind === 'file'
          ? library.pathOf(target.id)
          : exports.pathOf(target.id)

    return path
      ? serveVideo(path, request.headers.get('range'))
      : new Response('Not found', { status: 404 })
  })

  registerIpc({
    library,
    projects,
    sections: new Sections(database, library),
    exports,
    waveforms
  })
  createWindow()

  // Claude edits through the MCP server (src/mcp), a separate process writing
  // to the same database; the screens reload when it does.
  watchOutsideChanges(database, () => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('database:changed')
    }
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
