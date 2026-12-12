/**
 * Builds a release of Advanced Edit on this Mac and, after asking, publishes
 * it to GitHub as the latest release. Needs git, gh (signed in), cmake, pkg-config
 * and the Xcode command line tools.
 *
 * 1. Checks: a clean tree on main, no tag for this version yet, then tests,
 *    type checks and lint.
 * 2. Builds: ffmpeg and whisper-cli from source into bin/ (always afresh,
 *    so the binaries match the source attached below), then the app.
 * 3. Checks the built app: ad-hoc signed, the RunAsNode fuse the MCP server
 *    needs, the bundled tools, and the packaged MCP server answering over
 *    stdio from an empty data folder.
 * 4. Writes dist/release/: the zip, install.sh with this version stamped
 *    in, the ffmpeg and x264 source the bundled ffmpeg was built from (the
 *    GPL asks for it beside the binaries), and SHA256SUMS for all of them.
 * 5. Asks, then tags, pushes and creates the GitHub release, marked latest,
 *    so the install command (`releases/latest`) gets it straight away. With
 *    --prerelease it's published as a prerelease instead, for a risky change
 *    (the installer, a data migration) to try before anyone else gets it;
 *    promote it later with:
 *      gh release edit v<version> --prerelease=false --latest
 *
 * Usage: npm run release [-- --build-only | --prerelease]
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'

const root = join(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const tag = `v${version}`
const app = join(root, 'dist', 'mac-arm64', 'Advanced Edit.app')
const zipName = `advanced-edit-${version}-arm64.zip`
const releaseDirectory = join(root, 'dist', 'release')
const EXPECTED_TOOLS = 22

const buildOnly = process.argv.includes('--build-only')
const prerelease = process.argv.includes('--prerelease')
const kind = prerelease ? 'prerelease' : 'release, marked latest'

step(`Releasing Advanced Edit ${tag}`)

// 1. Before building
if (!buildOnly) {
  if (git('branch', '--show-current') !== 'main') {
    fail('Release from the main branch.')
  }

  if (git('status', '--porcelain') !== '') {
    fail('Commit or stash your changes first: the release must match a commit.')
  }

  if (git('tag', '--list', tag) !== '') {
    fail(`${tag} is already tagged. Raise the version in package.json first.`)
  }
}

step('Running tests, type checks and lint')
npm('test')
npm('run', 'typecheck')
npm('run', 'lint')

// 2. Build
step('Bundling ffmpeg and whisper-cli')
npm('run', 'bundle-ffmpeg', '--', '--force')
npm('run', 'bundle-whisper', '--', '--force')

step('Building the app')
rmSync(join(root, 'dist'), { recursive: true, force: true })
npm('run', 'build:mac')

// 3. Check what was built
step('Checking the built app')
// codesign describes a signature on stderr.
const signature = spawnSync('codesign', ['-dv', app], { encoding: 'utf8' }).stderr

if (!signature.includes('Signature=adhoc')) {
  fail(`The app isn't ad-hoc signed:\n${signature}`)
}

const fuses = run('npx', ['electron-fuses', 'read', '--app', app])

if (!/RunAsNode is Enabled/.test(fuses)) {
  fail('The RunAsNode fuse is off, so the MCP server could not run from the app.')
}

for (const binary of ['ffmpeg', 'ffprobe', 'whisper-cli']) {
  try {
    accessSync(join(app, 'Contents', 'Resources', 'bin', binary), constants.X_OK)
  } catch {
    fail(`${binary} is missing from the app.`)
  }
}

for (const notice of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  if (!existsSync(join(app, 'Contents', 'Resources', notice))) {
    fail(`${notice} is missing from the app.`)
  }
}

await checkMcpServer()

// 4. Release files
step('Writing dist/release')
mkdirSync(releaseDirectory, { recursive: true })
copyFileSync(join(root, 'dist', zipName), join(releaseDirectory, zipName))
writeFileSync(
  join(releaseDirectory, 'install.sh'),
  readFileSync(join(root, 'install.sh'), 'utf8').replace(
    'ADVANCED_EDIT_VERSION:-__VERSION__',
    `ADVANCED_EDIT_VERSION:-${version}`
  ),
  { mode: 0o755 }
)
const sources = readdirSync(join(root, 'sources'))

if (
  !sources.some((name) => name.startsWith('ffmpeg-')) ||
  !sources.some((name) => name.startsWith('x264-'))
) {
  fail('The ffmpeg and x264 source is missing from sources/.')
}

for (const name of sources) {
  copyFileSync(join(root, 'sources', name), join(releaseDirectory, name))
}

const assets = [zipName, 'install.sh', ...sources]
writeFileSync(
  join(releaseDirectory, 'SHA256SUMS'),
  assets.map((name) => `${sha256(join(releaseDirectory, name))}  ${name}\n`).join('')
)
assets.push('SHA256SUMS')

console.log(`\n${tag} is built in ${releaseDirectory}:`)
for (const name of assets) {
  console.log(`  ${name}`)
}

if (buildOnly) {
  console.log('\nBuilt only (--build-only). Nothing was tagged or published.')
  process.exit(0)
}

// 5. Publish, after asking
const prompt = createInterface({ input: process.stdin, output: process.stdout })
const answer = await prompt.question(
  `\nTag ${tag}, push main and the tag, and create a GitHub ${kind}, with these files? [y/N] `
)
prompt.close()

if (answer.trim().toLowerCase() !== 'y') {
  console.log('Nothing was published.')
  process.exit(0)
}

git('tag', '-a', tag, '-m', `Advanced Edit ${version}`)
git('push', 'origin', 'main', tag)
run(
  'gh',
  [
    'release',
    'create',
    tag,
    ...(prerelease ? ['--prerelease'] : ['--latest']),
    '--title',
    `Advanced Edit ${version}`,
    '--notes',
    `Install or update on an Apple Silicon Mac:\n\n\`\`\`\ncurl -fsSL https://github.com/alexmansfield/advanced-edit/releases/download/${tag}/install.sh | bash\n\`\`\`\n\nThe bundled ffmpeg is GPL software; the source it was built from is attached (${sources.join(', ')}). See THIRD_PARTY_NOTICES.md.`,
    ...assets.map((name) => join(releaseDirectory, name))
  ],
  { inherit: true }
)

if (prerelease) {
  console.log(`\nPublished ${tag} as a prerelease. Try it on another Mac with:`)
  console.log(
    `  curl -fsSL https://github.com/alexmansfield/advanced-edit/releases/download/${tag}/install.sh | bash`
  )
  console.log(
    `Then make it the one everyone gets:\n  gh release edit ${tag} --prerelease=false --latest`
  )
} else {
  console.log(`\nPublished ${tag} as the latest release: the install command now gets it.`)
}

/**
 * Start the packaged MCP server the way Claude Code will, with an empty
 * data folder, and check it lists every tool and creates its database.
 */
async function checkMcpServer() {
  const userData = mkdtempSync(join(tmpdir(), 'advanced-edit-release-'))
  const client = new Client({ name: 'release-check', version })

  try {
    await client.connect(
      new StdioClientTransport({
        command: join(app, 'Contents', 'MacOS', 'Advanced Edit'),
        args: [join(app, 'Contents', 'Resources', 'app.asar', 'out', 'main', 'mcp.js')],
        env: { ELECTRON_RUN_AS_NODE: '1', EDITOR_USER_DATA: userData, HOME: process.env.HOME },
        stderr: 'inherit'
      })
    )
    const { tools } = await client.listTools()

    if (tools.length !== EXPECTED_TOOLS) {
      fail(`The packaged MCP server lists ${tools.length} tools, not ${EXPECTED_TOOLS}.`)
    }

    if (!existsSync(join(userData, 'editor.sqlite'))) {
      fail("The packaged MCP server didn't create its database.")
    }

    console.log(`The packaged MCP server answers with ${tools.length} tools.`)
  } finally {
    await client.close()
    rmSync(userData, { recursive: true, force: true })
  }
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function git(...args) {
  return run('git', args).trim()
}

function npm(...args) {
  run('npm', args, { inherit: true })
}

function run(command, args, { inherit = false } = {}) {
  try {
    return (
      execFileSync(command, args, {
        cwd: root,
        encoding: 'utf8',
        stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'inherit']
      }) ?? ''
    )
  } catch {
    fail(`${command} ${args.join(' ')} failed.`)
  }
}

function step(message) {
  console.log(`\n==> ${message}`)
}

function fail(message) {
  console.error(`\nError: ${message}`)
  process.exit(1)
}
