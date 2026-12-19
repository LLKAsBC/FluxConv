#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
exec distrobox enter tauri-dev -- bash -lc "
  set -e
  NODE_DIR=\"\$(ls -d \"\$HOME/.nvm/versions/node\"/* 2>/dev/null | sort -V | tail -n 1)\"
  export PATH=\"\$HOME/.cargo/bin:\${NODE_DIR:+\$NODE_DIR/bin}:\$PATH\"
  export XWIN_CACHE_DIR=\"\$HOME/.cache/xwin\"
  export XWIN_ACCEPT_LICENSE=yes
  cd \"$PROJECT_DIR\"
  node scripts/fetch-binaries.mjs --platform win-x64
  npm run tauri -- build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis -c src-tauri/tauri.windows.conf.json
"
