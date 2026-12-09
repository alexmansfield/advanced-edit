/**
 * Puts static Apple Silicon builds of ffmpeg and ffprobe in `bin/`, which
 * electron-builder copies into the packaged app, so the team's Macs need
 * neither Homebrew nor their own ffmpeg.
 *
 * Two checks, neither of which trusts the download server:
 *  - each zip must match a SHA-256 kept in this file (recorded 2026-12-09,
 *    when it also matched the publisher's .sha256 and an earlier download);
 *  - each binary must carry a valid Apple Developer ID signature from the
 *    publisher's team before it is installed or run.
 * Moving to a new release means updating RELEASE_URL and both hashes.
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

/** SHA-256 of each release zip. */
const EXPECTED_SHA256 = {
  ffmpeg: '1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1',
  ffprobe: '6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd'
}

/** Apple Developer ID team of Martin Riedl, who signs these builds. */
const PUBLISHER_TEAM_ID = 'KU3N25YGLU'

const binDirectory = join(import.meta.dirname, '..', 'bin')
const force = process.argv.includes('--force')

mkdirSync(binDirectory, { recursive: true })

for (const binary of Object.keys(EXPECTED_SHA256)) {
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
    const actual = createHash('sha256').update(archive).digest('hex')

    if (actual !== EXPECTED_SHA256[binary]) {
      throw new Error(
        `The ${binary} download does not match the checksum pinned in this script. Nothing was installed.`
      )
    }

    const archivePath = join(workspace, `${binary}.zip`)
    writeFileSync(archivePath, archive)
    execFileSync('unzip', ['-q', '-o', archivePath, binary, '-d', workspace])
    verifySignature(join(workspace, binary))
    renameSync(join(workspace, binary), target)
    chmodSync(target, 0o755)

    const version = execFileSync(target, ['-hide_banner', '-version']).toString().split('\n')[0]
    console.log(`${binary}: ${version}`)
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
}

/** Throw unless `path` is validly signed by the publisher's Developer ID team. */
function verifySignature(path) {
  try {
    execFileSync('codesign', [
      '--verify',
      '--strict',
      `-R=anchor apple generic and certificate leaf[subject.OU] = "${PUBLISHER_TEAM_ID}"`,
      path
    ])
  } catch {
    throw new Error(
      `${path} is not signed by the expected publisher (team ${PUBLISHER_TEAM_ID}). Nothing was installed.`
    )
  }
}

async function download(url) {
  const response = await fetch(url)

  if (!response.ok) {
    throw new Error(`Downloading ${url} failed: HTTP ${response.status}`)
  }

  return response
}
