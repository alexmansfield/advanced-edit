/**
 * Builds ffmpeg and ffprobe from source and puts them in `bin/`, which
 * electron-builder copies into the packaged app.
 *
 * The build has only what the app uses: ffmpeg's own decoders, filters and
 * encoders (AAC, MJPEG), plus x264 for H.264 export. x264 makes the result
 * GPL, so each release carries the exact source used. That source is kept
 * in `sources/`, and the release script attaches it to the GitHub release:
 *  - the official ffmpeg release tarball, checked against a SHA-256 pinned
 *    here (recorded 2026-12-09 from https://ffmpeg.org/releases/);
 *  - x264 at a pinned commit of its stable branch, archived with
 *    `git archive`.
 * This script is the rest of the corresponding source: the build
 * configuration.
 *
 * Both are static, and the binaries are checked to link nothing outside
 * macOS itself. Needs git, pkg-config and the Xcode command line tools.
 * Moving to a new release means updating the versions and pins below.
 *
 * Usage: npm run bundle-ffmpeg [-- --force]
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'

const FFMPEG_VERSION = '9.1'
const FFMPEG_URL = `https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz`
const FFMPEG_SHA256 = '1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433'

const X264_REPOSITORY = 'https://code.videolan.org/videolan/x264.git'
/** The head of x264's stable branch when it was pinned (2026-12-09). */
const X264_COMMIT = 'b35605ace3ddf7c1a5d67a2eb553f034aef41d55'

/** Libraries a binary may link: macOS's own. */
const SYSTEM_LIBRARY = /^(\/usr\/lib\/|\/System\/Library\/)/

const root = join(import.meta.dirname, '..')
const binDirectory = join(root, 'bin')
const sourcesDirectory = join(root, 'sources')
const ffmpegArchive = join(sourcesDirectory, `ffmpeg-${FFMPEG_VERSION}.tar.xz`)
const x264Archive = join(sourcesDirectory, `x264-${X264_COMMIT}.tar.gz`)
const binaries = ['ffmpeg', 'ffprobe']
const jobs = String(availableParallelism())

const alreadyBuilt = binaries.every((binary) => existsSync(join(binDirectory, binary)))

if (alreadyBuilt && existsSync(ffmpegArchive) && existsSync(x264Archive)) {
  if (!process.argv.includes('--force')) {
    console.log('ffmpeg and ffprobe are already in bin/. Use --force to build them again.')
    process.exit(0)
  }
}

mkdirSync(sourcesDirectory, { recursive: true })
const workspace = mkdtempSync(join(tmpdir(), 'bundle-ffmpeg-'))
const prefix = join(workspace, 'prefix')

try {
  // Sources
  if (!existsSync(ffmpegArchive) || sha256(ffmpegArchive) !== FFMPEG_SHA256) {
    console.log(`Downloading ffmpeg ${FFMPEG_VERSION}…`)
    const response = await fetch(FFMPEG_URL)

    if (!response.ok) {
      throw new Error(`Downloading ${FFMPEG_URL} failed: HTTP ${response.status}`)
    }

    const archive = Buffer.from(await response.arrayBuffer())

    if (createHash('sha256').update(archive).digest('hex') !== FFMPEG_SHA256) {
      throw new Error(
        'The ffmpeg download does not match the checksum pinned in this script. Nothing was built.'
      )
    }

    writeFileSync(ffmpegArchive, archive)
  }

  console.log('Fetching x264…')
  const x264Source = join(workspace, 'x264')
  run('git', ['init', '--quiet', x264Source])
  run('git', ['-C', x264Source, 'fetch', '--quiet', '--depth', '1', X264_REPOSITORY, X264_COMMIT])
  run('git', ['-C', x264Source, 'checkout', '--quiet', 'FETCH_HEAD'])
  run('git', [
    '-C',
    x264Source,
    'archive',
    '--format=tar.gz',
    `--prefix=x264-${X264_COMMIT}/`,
    '-o',
    x264Archive,
    'HEAD'
  ])

  // x264
  console.log('Building x264…')
  run(
    './configure',
    [`--prefix=${prefix}`, '--enable-static', '--enable-pic', '--disable-cli', '--disable-opencl'],
    x264Source
  )
  run('make', ['-j', jobs], x264Source)
  run('make', ['install'], x264Source)

  // ffmpeg
  console.log(`Building ffmpeg ${FFMPEG_VERSION} (a few minutes)…`)
  run('tar', ['-xJf', ffmpegArchive, '-C', workspace])
  const ffmpegSource = join(workspace, `ffmpeg-${FFMPEG_VERSION}`)
  run(
    './configure',
    [
      `--prefix=${prefix}`,
      '--arch=arm64',
      '--enable-gpl',
      '--enable-libx264',
      '--enable-static',
      '--disable-shared',
      '--disable-ffplay',
      '--disable-doc',
      '--disable-network',
      // Nothing found on the build Mac by chance (Homebrew libraries would be
      // missing on another Mac); only what is asked for here.
      '--disable-autodetect',
      '--enable-zlib',
      '--enable-videotoolbox',
      '--enable-audiotoolbox',
      '--pkg-config-flags=--static',
      `--extra-cflags=-I${join(prefix, 'include')}`,
      `--extra-ldflags=-L${join(prefix, 'lib')}`
    ],
    ffmpegSource,
    { PKG_CONFIG_PATH: join(prefix, 'lib', 'pkgconfig') }
  )
  run('make', ['-j', jobs], ffmpegSource)

  mkdirSync(binDirectory, { recursive: true })

  for (const binary of binaries) {
    const built = join(ffmpegSource, binary)
    const foreign = linkedLibraries(built).filter((library) => !SYSTEM_LIBRARY.test(library))

    if (foreign.length > 0) {
      throw new Error(
        `${binary} links libraries another Mac won't have: ${foreign.join(', ')}. Nothing was installed.`
      )
    }

    copyFileSync(built, join(binDirectory, binary))
    chmodSync(join(binDirectory, binary), 0o755)
  }

  const version = run(join(binDirectory, 'ffmpeg'), ['-hide_banner', '-version']).split('\n')[0]
  console.log(`${version}\nffmpeg and ffprobe are in bin/; their source is in sources/.`)
} finally {
  rmSync(workspace, { recursive: true, force: true })
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/** Every library `path` loads, as `otool -L` lists them (minus the file itself). */
function linkedLibraries(path) {
  return run('otool', ['-L', path])
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(' (')[0])
    .filter(Boolean)
}

function run(command, args, cwd = root, env = {}) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024
  })
}
