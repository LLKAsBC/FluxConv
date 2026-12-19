#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
exec distrobox enter tauri-dev -- bash -lc "
  NODE_DIR=\"\$(ls -d \"\$HOME/.nvm/versions/node\"/* 2>/dev/null | sort -V | tail -n 1)\"
  export PATH=\"\$HOME/.cargo/bin:\${NODE_DIR:+\$NODE_DIR/bin}:/var/home/linuxbrew/.linuxbrew/bin:/home/linuxbrew/.linuxbrew/bin:\$PATH\"
  cd \"$PROJECT_DIR\"
  if command -v pnpm >/dev/null 2>&1; then
    pnpm tauri dev
  else
    npm run tauri -- dev
  fi
"
