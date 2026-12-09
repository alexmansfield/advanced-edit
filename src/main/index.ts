import { app, BrowserWindow, protocol, shell } from 'electron'
import { join } from 'node:path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { openDatabase } from './database'
import { registerIpc } from './ipc'
import { Library } from './library/library'
import { Projects } from './projects/projects'
import { Sections } from './projects/sections'
import { findBinary } from './media/binaries'
import { ffprobe } from './media/probe'
import { libraryFileIdFromUrl, serveVideo } from './media/serve'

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

/** Where the app's own ffmpeg/ffprobe are: `bin/` in dev, `Resources/bin` when packaged. */
const bundledBinDirectory = app.isPackaged
  ? join(process.resourcesPath, 'bin')
  : join(app.getAppPath(), 'bin')

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 640,
    show: false,
    title: 'Advanced Evaluations Video Editor',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow.show())

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)

    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.advancedevaluations.videoeditor')

  // The packaged app takes its icon from build/icon.icns; in development the
  // Dock would otherwise show Electron's own.
  if (is.dev) {
    app.dock?.setIcon(join(app.getAppPath(), 'resources', 'icon.png'))
  }

  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))

  const database = openDatabase(join(app.getPath('userData'), 'editor.sqlite'))
  const ffprobePath = findBinary('ffprobe', {
    override: process.env['EDITOR_FFPROBE'],
    bundledDirectory: bundledBinDirectory
  })

  if (!ffprobePath) {
    console.error('ffprobe was not found. Run `npm run bundle-ffmpeg` or install it with Homebrew.')
  }

  const library = new Library(database, ffprobePath ? ffprobe(ffprobePath) : async () => null)

  protocol.handle('media', (request) => {
    const id = libraryFileIdFromUrl(request.url)
    const path = id === null ? null : library.pathOf(id)

    return path
      ? serveVideo(path, request.headers.get('range'))
      : new Response('Not found', { status: 404 })
  })

  registerIpc({
    library,
    projects: new Projects(database, library),
    sections: new Sections(database, library)
  })
  createWindow()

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
