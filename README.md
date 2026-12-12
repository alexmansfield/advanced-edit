# Advanced Edit

A Mac app for turning screen recordings into one demo video. A **project** is a
list of **sections**, each playing one recorded file. You trim each section,
cut out the stretches you don't want, put the sections in order, and export a
single MP4. Your recordings are never changed: trims and cuts are only notes
the export follows.

It comes with an MCP server, so Claude (in Claude Code or the Claude desktop
app) can do the editing with you: read
what's said in each recording, find dead air, look at what's on screen, and
make labelled cuts you can review in the app.

## Install

You need a Mac with Apple silicon (M1 or later) running macOS 13 Ventura or
later, and about 2 GB of free disk space.

```bash
curl -fsSL https://github.com/alexmansfield/advanced-edit/releases/latest/download/install.sh | bash
```

The installer:

1. downloads the app and checks it against the release's checksums;
2. puts it in `/Applications` (or `~/Applications` if you can't write to
   `/Applications`);
3. downloads the speech model used for transcripts (1.6 GB, once). To skip
   it, add `-s -- --skip-model` after `bash`;
4. registers the MCP server as `advanced-edit` with
   [Claude Code](https://claude.com/claude-code) and the
   [Claude desktop app](https://claude.ai/download), whichever you have. For
   the desktop app it adds one entry to its settings file and leaves your other
   servers and settings alone, keeping the previous file beside it as
   `claude_desktop_config.json.before-advanced-edit`. If you install Claude
   Code or the desktop app later, run the installer again.

Nothing needs `sudo`. ffmpeg and whisper.cpp come inside the app, so you don't
need Homebrew.

**Why there's no security warning:** the app is ad-hoc signed but not
notarized by Apple. macOS only warns about apps that carry a "downloaded from
the internet" flag, which browsers add but `curl` doesn't. If you download the
zip in a browser instead, macOS will refuse to open it; use the install
command.

### Update

Run the install command again. It replaces the app and keeps your projects.

### Uninstall

```bash
rm -rf "/Applications/Advanced Edit.app" "$HOME/Library/Application Support/Advanced Edit"
claude mcp remove advanced-edit -s user
```

In the Claude desktop app, also remove the `advanced-edit` entry under
**Settings → Developer → Edit Config**, then quit and reopen the app.

Your recordings and exported videos are your own files and stay where they
are.

## Using it with Claude

After installing, start a new Claude Code session, or quit and reopen the
Claude desktop app. Claude can then see your projects and library, and you can
ask for things like:

- "Transcribe section 2 of my demo project and suggest what to cut to get it
  under a minute."
- "Find the long pauses in the Overview section and cut them."
- "Move the Settings section to the end and export the project to
  ~/Movies/demo.mp4."

Claude labels every cut it makes, and the app shows changes within a second or
two, so you can check each one in the player. Claude asks before making large
cuts. Before its first change in each session, the MCP server backs up your
projects to `~/Library/Application Support/Advanced Edit/backups` (the last 10
are kept).

The server runs on your Mac only. It listens on no network port, and
transcripts are made locally with whisper.cpp.

## Development

```bash
npm install
npm run bundle-ffmpeg    # builds ffmpeg and ffprobe (with x264) into bin/, keeping their source in sources/
npm run bundle-whisper   # builds whisper-cli into bin/
npm run dev              # the app, rebuilding on changes
npm test
npm run typecheck
npm run lint
```

Both bundle scripts build from pinned source and need the Xcode command line
tools, plus `cmake` (whisper) and `pkg-config` (ffmpeg), e.g. from Homebrew.

A development copy and an installed Advanced Edit can be used side by side.
Run from the source, the app and its MCP server keep their data in
`~/Library/Application Support/Advanced Edit Dev` (on first use, a copy of
the installed app's projects and transcripts) and the window is titled
"Advanced Edit (Dev)". Register the development MCP server under its own name
so the installer's `advanced-edit` entry stays separate (`npm run dev` builds
it to `out/main/mcp.js`):

```bash
claude mcp add -s user advanced-edit-dev -e ELECTRON_RUN_AS_NODE=1 -- \
  "$PWD/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" "$PWD/out/main/mcp.js"
```

Run `/mcp` in Claude Code to reconnect after changing the server's code. The
environment variables the server reads are listed at the top of
`src/mcp/index.ts`.

### Releasing

```bash
npm run release -- --build-only   # build and check, publish nothing
npm run release                   # then tag, push and publish the latest release, after asking
npm run release -- --prerelease   # the same, but as a prerelease to try first
```

Raise `version` in `package.json` first. The release script runs the tests,
builds ffmpeg, whisper-cli and the app, checks it (ad-hoc signature, bundled
tools, and the packaged MCP server answering), and writes the zip, a
version-stamped `install.sh`, the ffmpeg and x264 source and `SHA256SUMS` to
`dist/release`. A release is published as the latest, so the install command
gets it straight away. For a risky change (the installer, a data migration),
publish with `--prerelease` instead: the install command keeps installing the
previous version until you've tried it on another Mac and run:

```bash
gh release edit v<version> --prerelease=false --latest
```

## License

MIT; see [LICENSE](LICENSE). The app ships ffmpeg (GPL) and whisper.cpp (MIT)
as separate programs; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
