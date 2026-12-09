/**
 * Builds whisper.cpp's `whisper-cli` from source and puts it in `bin/`,
 * which electron-builder copies into the packaged app, so transcripts work
 * on Macs without Homebrew. Needs git, cmake and the Xcode command line tools.
 *
 * The build is pinned to one release tag, and the checkout must be the
 * commit recorded here (so a moved tag can't change what ships). It is
 * static, with Metal's shaders embedded and no OpenMP, and is checked to
 * link nothing outside macOS itself: a Homebrew library would be missing on
 * another Mac.
 * Moving to a new release means updating TAG and COMMIT.
 *
 * Usage: npm run bundle-whisper [-- --force]
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPOSITORY = 'https://github.com/ggml-org/whisper.cpp.git'
const TAG = 'v1.9.6'
/** The commit TAG pointed at when it was pinned (2026-12-09). */
const COMMIT = '96ec4d9823e9d0211944172da35f9f29134af990'

/** Libraries a binary may link: macOS's own. */
const SYSTEM_LIBRARY = /^(\/usr\/lib\/|\/System\/Library\/)/

const binDirectory = join(import.meta.dirname, '..', 'bin')
const target = join(binDirectory, 'whisper-cli')

if (existsSync(target) && !process.argv.includes('--force')) {
  console.log('whisper-cli is already in bin/. Use --force to build it again.')
  process.exit(0)
}

const workspace = mkdtempSync(join(tmpdir(), 'bundle-whisper-'))
const source = join(workspace, 'whisper.cpp')
const build = join(source, 'build')

try {
  console.log(`Fetching whisper.cpp ${TAG}…`)
  run('git', [
    '-c',
    'advice.detachedHead=false',
    'clone',
    '--quiet',
    '--depth',
    '1',
    '--branch',
    TAG,
    REPOSITORY,
    source
  ])

  const checkedOut = run('git', ['-C', source, 'rev-parse', 'HEAD']).trim()

  if (checkedOut !== COMMIT) {
    throw new Error(
      `${TAG} is now commit ${checkedOut}, not the ${COMMIT} pinned in this script. Nothing was installed.`
    )
  }

  console.log('Building whisper-cli (a few minutes)…')
  run('cmake', [
    '-S',
    source,
    '-B',
    build,
    '-DCMAKE_BUILD_TYPE=Release',
    '-DCMAKE_OSX_ARCHITECTURES=arm64',
    '-DBUILD_SHARED_LIBS=OFF',
    '-DGGML_NATIVE=OFF',
    '-DGGML_METAL=ON',
    '-DGGML_METAL_EMBED_LIBRARY=ON',
    '-DGGML_OPENMP=OFF',
    '-DWHISPER_BUILD_TESTS=OFF',
    '-DWHISPER_BUILD_SERVER=OFF',
    '-DWHISPER_SDL2=OFF',
    '-DWHISPER_CURL=OFF'
  ])
  run('cmake', ['--build', build, '--config', 'Release', '--target', 'whisper-cli', '-j'])

  const built = join(build, 'bin', 'whisper-cli')
  const foreign = linkedLibraries(built).filter((library) => !SYSTEM_LIBRARY.test(library))

  if (foreign.length > 0) {
    throw new Error(
      `whisper-cli links libraries another Mac won't have: ${foreign.join(', ')}. Nothing was installed.`
    )
  }

  mkdirSync(binDirectory, { recursive: true })
  copyFileSync(built, target)
  chmodSync(target, 0o755)
  console.log(`whisper-cli ${TAG} is in bin/.`)
} finally {
  rmSync(workspace, { recursive: true, force: true })
}

/** Every library `path` loads, as `otool -L` lists them (minus the file itself). */
function linkedLibraries(path) {
  return run('otool', ['-L', path])
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(' (')[0])
    .filter(Boolean)
}

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}
