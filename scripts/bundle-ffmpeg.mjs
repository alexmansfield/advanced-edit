/**
 * Puts static Apple Silicon builds of ffmpeg and ffprobe in `bin/`, which
 * electron-builder copies into the packaged app, so the team's Macs need
 * neither Homebrew nor their own ffmpeg. Each download is checked against
 * the checksum its publisher lists beside it.
 *
 * Usage: npm run bundle-ffmpeg [-- --force]
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Martin Riedl's signed static macOS builds (GPL, with libx264), pinned to
 * one release so every build of the app ships the same binaries.
 */
const RELEASE_URL = 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1'
const BINARIES = ['ffmpeg', 'ffprobe']

const binDirectory = join(import.meta.dirname, '..', 'bin')
const force = process.argv.includes('--force')

mkdirSync(binDirectory, { recursive: true })

for (const binary of BINARIES) {
  const target = join(binDirectory, binary)

  if (existsSync(target) && !force) {
    console.log(`${binary} is already in bin/. Use --force to download it again.`)
    continue
  }

  const workspace = mkdtempSync(join(tmpdir(), 'bundle-ffmpeg-'))

  try {
    console.log(`Downloading ${binary}…`)
    const archive = Buffer.from(
      await download(`${RELEASE_URL}/${binary}.zip`).then((r) => r.arrayBuffer())
    )
    const expected = (await download(`${RELEASE_URL}/${binary}.zip.sha256`).then((r) => r.text()))
      .trim()
      .split(/\s+/)[0]
      .toLowerCase()
    const actual = createHash('sha256').update(archive).digest('hex')

    if (expected !== actual) {
      throw new Error(
        `The ${binary} download does not match its published checksum. Nothing was installed.`
      )
    }

    const archivePath = join(workspace, `${binary}.zip`)
    writeFileSync(archivePath, archive)
    execFileSync('unzip', ['-q', '-o', archivePath, binary, '-d', workspace])
    renameSync(join(workspace, binary), target)
    chmodSync(target, 0o755)

    const version = execFileSync(target, ['-hide_banner', '-version']).toString().split('\n')[0]
    console.log(`${binary}: ${version}`)
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
}

async function download(url) {
  const response = await fetch(url)

  if (!response.ok) {
    throw new Error(`Downloading ${url} failed: HTTP ${response.status}`)
  }

  return response
}
