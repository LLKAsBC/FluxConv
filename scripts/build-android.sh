#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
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
  mkdir -p release-v1.0.0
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
      --out release-v1.0.0/FluxConv_1.0.0_android-arm64.apk /tmp/fluxconv-aligned.apk
    rm -f /tmp/fluxconv-aligned.apk
  else
    cp \"\$APK\" release-v1.0.0/FluxConv_1.0.0_android-arm64.apk
  fi
  echo \"Done: release-v1.0.0/FluxConv_1.0.0_android-arm64.apk\"
"
