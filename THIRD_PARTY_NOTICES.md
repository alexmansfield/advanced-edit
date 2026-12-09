# Third-party software

Advanced Edit's own code is under the MIT license (see `LICENSE`). The app
also ships the programs below, each as a separate program under its own
license. Advanced Edit runs them as separate processes and does not link them.

## FFmpeg (`ffmpeg`, `ffprobe`)

- **Version:** FFmpeg 9.1, the static Apple Silicon build by Martin Riedl
  (<https://ffmpeg.martin-riedl.de>), downloaded from
  <https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1>.
- **License:** GNU General Public License, version 3 or later
  (<https://www.gnu.org/licenses/gpl-3.0.html>). It is built with
  `--enable-gpl --enable-version3` and includes GPL libraries such as libx264
  and libx265. Run `ffmpeg -L` for the full notice and `ffmpeg -version` for
  the exact build configuration.
- **Source:** FFmpeg's source for this version is at
  <https://ffmpeg.org/download.html>. To get the corresponding source for
  this exact build, contact the Advanced Edit maintainers through the
  project's GitHub repository (<https://github.com/alexmansfield/advanced-edit>).
  We will provide it for at least three years from the release that
  included it.

## whisper.cpp (`whisper-cli`)

- **Version:** v1.9.6 (commit `96ec4d9823e9d0211944172da35f9f29134af990`),
  built from <https://github.com/ggml-org/whisper.cpp> by
  `scripts/bundle-whisper.mjs`.
- **License:** MIT. Copyright (c) 2023-2026 The ggml authors.

## Whisper large-v3-turbo model (`ggml-large-v3-turbo.bin`)

The installer downloads this file. It is not part of the app itself.

- **Source:** OpenAI's Whisper (<https://github.com/openai/whisper>),
  converted to ggml format by the whisper.cpp project
  (<https://huggingface.co/ggerganov/whisper.cpp>).
- **License:** MIT. Copyright (c) 2022 OpenAI.

## Electron and Chromium

The app is built on Electron (MIT license). Electron's own license and the
licenses of Chromium and its components are in `LICENSE.electron.txt` and
`LICENSES.chromium.html` inside the app bundle.

## npm packages

The JavaScript packages bundled into the app (such as
`@modelcontextprotocol/sdk` and `zod`) are mostly under the MIT license; a
few use ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0 or BlueOak-1.0.0. Each
package's license file is inside `app.asar` under `node_modules/`, and
`npm ls --omit=dev` in the source repository lists them all.
