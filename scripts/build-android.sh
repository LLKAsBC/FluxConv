#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(node -p "require('$PROJECT_DIR/package.json').version")"
OUT_DIR="release-v${VERSION}"
APK_NAME="FluxConv_${VERSION}_android-arm64.apk"

exec distrobox enter tauri-dev -- bash -lc "
  set -e
  NODE_DIR=\"\$(ls -d \"\$HOME/.nvm/versions/node\"/* 2>/dev/null | sort -V | tail -n 1)\"
  export PATH=\"\$HOME/.cargo/bin:\${NODE_DIR:+\$NODE_DIR/bin}:\$PATH\"
  export JAVA_HOME=\"/usr/lib/jvm/java-21-openjdk\"
  export ANDROID_HOME=\"\$HOME/.local/share/fluxconv-android-sdk\"
  export ANDROID_SDK_ROOT=\"\$ANDROID_HOME\"
  export NDK_HOME=\"\$ANDROID_HOME/ndk/27.2.12479018\"
  export PATH=\"\$ANDROID_HOME/platform-tools:\$ANDROID_HOME/build-tools/35.0.0:\$PATH\"
  cd \"$PROJECT_DIR\"
  node scripts/fetch-binaries.mjs --platform android-arm64
  if [[ ! -d \"src-tauri/gen/android\" ]]; then
    npm run tauri -- android init --ci
  fi
  node scripts/patch-android.mjs
  npm run tauri -- android build --apk --target aarch64
  # 构建结束后立刻停止 Gradle / Kotlin 后台守护进程，避免持续占数 GB 内存
  src-tauri/gen/android/gradlew --project-dir src-tauri/gen/android --stop || true
  mkdir -p \"$OUT_DIR\"
  APK=\"\$(find src-tauri/gen/android/app/build/outputs/apk -name '*.apk' | head -n 1)\"
  if [[ \"\$APK\" == *unsigned* ]]; then
    KEYSTORE=\"\$ANDROID_HOME/fluxconv-release.keystore\"
    if [[ ! -f \"\$KEYSTORE\" ]]; then
      keytool -genkeypair -v -keystore \"\$KEYSTORE\" -alias fluxconv \
        -keyalg RSA -keysize 2048 -validity 10000 \
        -storepass fluxconv123 -keypass fluxconv123 \
        -dname 'CN=FluxConv, OU=OpenSource, O=FluxConv, C=CN'
    fi
    \"\$ANDROID_HOME/build-tools/35.0.0/zipalign\" -f -p 4 \"\$APK\" /tmp/fluxconv-aligned.apk
    \"\$ANDROID_HOME/build-tools/35.0.0/apksigner\" sign --ks \"\$KEYSTORE\" \
      --ks-key-alias fluxconv --ks-pass pass:fluxconv123 --key-pass pass:fluxconv123 \
      --out \"$OUT_DIR/$APK_NAME\" /tmp/fluxconv-aligned.apk
    rm -f /tmp/fluxconv-aligned.apk \"$OUT_DIR/${APK_NAME}.idsig\"
  else
    cp \"\$APK\" \"$OUT_DIR/$APK_NAME\"
  fi
  echo \"Done: $OUT_DIR/$APK_NAME\"
"
