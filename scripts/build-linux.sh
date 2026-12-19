#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXTRA_ARGS="$*"
exec distrobox enter tauri-dev -- bash -lc "
  NODE_DIR=\"\$(ls -d \"\$HOME/.nvm/versions/node\"/* 2>/dev/null | sort -V | tail -n 1)\"
  export PATH=\"\$HOME/.cargo/bin:\${NODE_DIR:+\$NODE_DIR/bin}:/var/home/linuxbrew/.linuxbrew/bin:/home/linuxbrew/.linuxbrew/bin:\$PATH\"
  export APPIMAGE_EXTRACT_AND_RUN=1
  export NO_STRIP=true
  cd \"$PROJECT_DIR\"
  node scripts/fetch-binaries.mjs --platform linux-x64
  if command -v pnpm >/dev/null 2>&1; then
    pnpm tauri build $EXTRA_ARGS
  else
    npm run tauri -- build $EXTRA_ARGS
  fi
"
