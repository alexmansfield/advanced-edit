#!/usr/bin/env bash
#
# Installs Advanced Edit on an Apple Silicon Mac:
#
#   curl -fsSL https://github.com/alexmansfield/advanced-edit/releases/latest/download/install.sh | bash
#
# 1. Downloads the app from the GitHub release this script came with and
#    checks it against the release's SHA256SUMS.
# 2. Puts it in /Applications (or ~/Applications when that isn't writable).
# 3. Downloads the speech model for transcripts (about 1.6 GB, once).
#    Skip it with:  curl -fsSL …/install.sh | bash -s -- --skip-model
# 4. Registers the app's MCP server as `advanced-edit` with Claude Code and
#    Claude Desktop, whichever are installed. Claude Desktop's settings are
#    edited in place: other servers and settings stay as they were, and the
#    previous file is kept beside it as …json.before-advanced-edit.
# 5. Opens the app.
#
# Run it again to update. Nothing here needs sudo.
#
# The app is ad-hoc signed, not notarized. Files curl downloads carry no
# quarantine flag, so macOS opens the app without a Gatekeeper warning.
#
# For testing, these override the defaults:
#   ADVANCED_EDIT_VERSION       version to install (the release script stamps it in)
#   ADVANCED_EDIT_RELEASE_BASE  where the zip and SHA256SUMS are: a URL or a folder
#   ADVANCED_EDIT_APPS_DIR      folder to install the app in
#   ADVANCED_EDIT_USER_DATA     the app's data folder (passed to the MCP server)
#   ADVANCED_EDIT_MODEL_URL     where to download the model from
#   ADVANCED_EDIT_MCP_NAME      name to register the MCP server under
#   ADVANCED_EDIT_DESKTOP_CONFIG  Claude Desktop's settings file (treated as installed)
#   ADVANCED_EDIT_NO_OPEN       set to 1 to leave the app closed afterwards

# Everything is inside main, so a download cut off halfway runs nothing.
main() {
  set -euo pipefail

  local version="${ADVANCED_EDIT_VERSION:-__VERSION__}"
  local repository="https://github.com/alexmansfield/advanced-edit"
  local app_name="Advanced Edit"
  local bundle_id="com.advancedevaluations.advancededit"
  local mcp_name="${ADVANCED_EDIT_MCP_NAME:-advanced-edit}"
  local model_file="ggml-large-v3-turbo.bin"
  # whisper.cpp's models on Hugging Face, pinned to one revision and checksum.
  local model_url="${ADVANCED_EDIT_MODEL_URL:-https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/${model_file}}"
  local model_sha256="1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69"
  local skip_model=false

  for argument in "$@"; do
    case "$argument" in
      --skip-model) skip_model=true ;;
      *) fail "Unknown option: $argument (the only option is --skip-model)" ;;
    esac
  done

  if [[ "$version" == "__VERSION__" ]]; then
    fail "This copy of the installer has no version in it. Use the one attached to a release: ${repository}/releases"
  fi

  # 1. This Mac
  [[ "$(uname -s)" == "Darwin" ]] || fail "Advanced Edit runs on macOS only."
  [[ "$(uname -m)" == "arm64" ]] || fail "Advanced Edit needs a Mac with Apple silicon (M1 or later)."
  local macos_major
  macos_major="$(sw_vers -productVersion | cut -d. -f1)"
  ((macos_major >= 13)) || fail "Advanced Edit needs macOS 13 Ventura or later. This Mac has $(sw_vers -productVersion)."

  local release_base="${ADVANCED_EDIT_RELEASE_BASE:-${repository}/releases/download/v${version}}"
  local user_data="${ADVANCED_EDIT_USER_DATA:-$HOME/Library/Application Support/${app_name}}"
  local zip="advanced-edit-${version}-arm64.zip"
  # Global, not local: the EXIT trap runs after main has returned.
  workspace="$(mktemp -d)"
  trap 'rm -rf "$workspace"' EXIT

  say "Installing Advanced Edit ${version}"

  # 2. Download and check the app
  step "Downloading the app"
  fetch "${release_base}/${zip}" "${workspace}/${zip}"
  fetch "${release_base}/SHA256SUMS" "${workspace}/SHA256SUMS"
  (cd "$workspace" && grep " ${zip}\$" SHA256SUMS | shasum -a 256 -c --status) ||
    fail "The download doesn't match the release's checksum. Nothing was installed. Try again."

  # 3. Put it in place
  local apps_dir="${ADVANCED_EDIT_APPS_DIR:-}"
  if [[ -z "$apps_dir" ]]; then
    if [[ -w /Applications ]]; then
      apps_dir="/Applications"
    else
      apps_dir="$HOME/Applications"
    fi
  fi
  mkdir -p "$apps_dir"
  local app="${apps_dir}/${app_name}.app"

  if [[ "$(osascript -e "application id \"${bundle_id}\" is running" 2>/dev/null)" == "true" ]]; then
    step "Quitting the running copy of Advanced Edit"
    osascript -e "tell application id \"${bundle_id}\" to quit" >/dev/null 2>&1 || true
    for _ in {1..20}; do
      [[ "$(osascript -e "application id \"${bundle_id}\" is running" 2>/dev/null)" == "true" ]] || break
      sleep 0.5
    done
  fi

  step "Installing to ${app}"
  ditto -x -k "${workspace}/${zip}" "${workspace}/unpacked"
  [[ -d "${workspace}/unpacked/${app_name}.app" ]] || fail "The download didn't contain ${app_name}.app."
  rm -rf "$app"
  mv "${workspace}/unpacked/${app_name}.app" "$app"

  # 4. The speech model
  local model_status
  local model="${user_data}/models/${model_file}"
  # Where a setup made by hand before the installer existed kept it.
  local hand_made="$HOME/Library/Application Support/whisper-models/${model_file}"

  if [[ "$skip_model" == true ]]; then
    model_status="skipped (transcripts won't work until you run the installer without --skip-model)"
  elif matches "$model" "$model_sha256"; then
    model_status="already there"
  else
    mkdir -p "${user_data}/models"
    if matches "$hand_made" "$model_sha256"; then
      step "Copying the speech model from ${hand_made}"
      # A clone on APFS: instant, and takes no extra disk space.
      cp -c "$hand_made" "$model" 2>/dev/null || cp "$hand_made" "$model"
    else
      local free_kb
      free_kb="$(df -k "${user_data}/models" | awk 'NR == 2 { print $4 }')"
      ((free_kb > 2 * 1024 * 1024)) ||
        fail "Downloading the speech model needs about 2 GB of free disk space. Free some up and run the installer again, or add --skip-model."
      step "Downloading the speech model (1.6 GB, once)"
      # -C - resumes a download that was cut off.
      curl -fL --retry 3 -C - --progress-bar -o "${model}.partial" "$model_url" ||
        fail "The speech model didn't download. Run the installer again to pick up where it stopped."
      matches "${model}.partial" "$model_sha256" || {
        rm -f "${model}.partial"
        fail "The speech model doesn't match its checksum, so it was deleted. Run the installer again."
      }
      mv "${model}.partial" "$model"
    fi
    model_status="installed"
  fi

  # 5. Claude Code
  local mcp_status
  local node_entry="${app}/Contents/Resources/app.asar/out/main/mcp.js"
  local executable="${app}/Contents/MacOS/${app_name}"
  local env_args=(-e ELECTRON_RUN_AS_NODE=1)
  if [[ -n "${ADVANCED_EDIT_USER_DATA:-}" ]]; then
    env_args+=(-e "EDITOR_USER_DATA=${ADVANCED_EDIT_USER_DATA}")
  fi

  if command -v claude >/dev/null 2>&1; then
    step "Registering the MCP server with Claude Code"
    claude mcp remove "$mcp_name" -s user >/dev/null 2>&1 || true
    if claude mcp add -s user "$mcp_name" "${env_args[@]}" -- "$executable" "$node_entry" >/dev/null; then
      mcp_status="registered as \`${mcp_name}\`. Start a new Claude Code session (or run /mcp) to use it."
    else
      mcp_status="not registered: \`claude mcp add\` failed. Run the command below by hand."
    fi
  else
    mcp_status="not registered: Claude Code isn't installed. After installing it, run:"
  fi

  # 6. Claude Desktop
  local desktop_status
  local desktop_config="${ADVANCED_EDIT_DESKTOP_CONFIG:-$HOME/Library/Application Support/Claude/claude_desktop_config.json}"

  if [[ -z "${ADVANCED_EDIT_DESKTOP_CONFIG:-}" && ! -d /Applications/Claude.app &&
    ! -d "$HOME/Applications/Claude.app" && ! -d "$(dirname "$desktop_config")" ]]; then
    desktop_status="not installed, so nothing was changed."
  else
    step "Registering the MCP server with Claude Desktop"
    if [[ -f "$desktop_config" ]]; then
      cp "$desktop_config" "${desktop_config}.before-advanced-edit"
    fi
    if register_with_desktop "$desktop_config" "$mcp_name" "$executable" "$node_entry" \
      "${ADVANCED_EDIT_USER_DATA:-}" "$workspace"; then
      desktop_status="registered as \`${mcp_name}\`."
      if [[ "$(osascript -e 'application id "com.anthropic.claudefordesktop" is running' 2>/dev/null)" == "true" ]]; then
        desktop_status+=" Quit Claude Desktop (Cmd-Q) and open it again to use it."
      fi
    else
      desktop_status="not registered: its settings file isn't valid JSON, so it was left alone (${desktop_config})."
    fi
  fi

  say ""
  say "Done."
  say "  App:            ${app}"
  say "  Speech model:   ${model_status}"
  say "  Claude Code:    ${mcp_status}"
  if [[ "$mcp_status" == not* ]]; then
    say "      claude mcp add -s user ${mcp_name} ${env_args[*]} -- \"${executable}\" \"${node_entry}\""
  fi
  say "  Claude Desktop: ${desktop_status}"
  say ""
  say "To uninstall: delete \"${app}\" and \"${user_data}\", run: claude mcp remove ${mcp_name} -s user"
  say "and remove \"${mcp_name}\" from Claude Desktop's settings (Settings > Developer > Edit Config)."

  # 7. Open it
  if [[ "${ADVANCED_EDIT_NO_OPEN:-}" != 1 ]]; then
    say ""
    step "Opening Advanced Edit"
    open "$app" || say "Couldn't open it. Find it in ${apps_dir}."
  fi
}

# Add or replace server $2 in Claude Desktop's settings file $1, keeping
# everything else in it. macOS's own JavaScript does the JSON (a new Mac may
# have no Python). Fails, changing nothing, if the file isn't valid JSON.
register_with_desktop() {
  local script="$6/desktop.js"
  cat >"$script" <<'JS'
ObjC.import('Foundation')

function run(argv) {
  const [path, name, command, entry, userData] = argv
  const files = $.NSFileManager.defaultManager
  let settings = {}

  if (files.fileExistsAtPath(path)) {
    const text = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null)
    if (text.isNil()) {
      throw new Error('unreadable')
    }
    if (text.js.trim() !== '') {
      settings = JSON.parse(text.js)
    }
  }

  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    throw new Error('not an object')
  }

  const env = { ELECTRON_RUN_AS_NODE: '1' }
  if (userData) {
    env.EDITOR_USER_DATA = userData
  }
  settings.mcpServers = settings.mcpServers || {}
  settings.mcpServers[name] = { command, args: [entry], env }

  const folder = $(path).stringByDeletingLastPathComponent
  files.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(folder, true, $(), null)
  const written = $(JSON.stringify(settings, null, 2) + '\n').writeToFileAtomicallyEncodingError(
    path, true, $.NSUTF8StringEncoding, null)
  if (!written) {
    throw new Error('not written')
  }
}
JS
  osascript -l JavaScript "$script" "$1" "$2" "$3" "$4" "$5" >/dev/null 2>&1
}

say() { printf '%s\n' "$*"; }
step() { printf '==> %s\n' "$*"; }
fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

# Copy a URL, or a file when the release base is a local folder, to $2.
fetch() {
  if [[ "$1" == http* ]]; then
    curl -fsSL --retry 3 -o "$2" "$1" || fail "Couldn't download $1"
  else
    cp "$1" "$2" || fail "Couldn't find $1"
  fi
}

# Whether file $1 exists and has SHA-256 $2.
matches() {
  [[ -f "$1" ]] && [[ "$(shasum -a 256 "$1" | cut -d' ' -f1)" == "$2" ]]
}

main "$@"
