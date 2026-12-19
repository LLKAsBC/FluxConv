#!/usr/bin/env node
/**
 * 在 `pnpm tauri android init` 生成 src-tauri/gen/android 之后执行：
 * 1. 给 AndroidManifest.xml 添加 android:extractNativeLibs="true"
 * 2. 在 MainActivity.kt 的 onCreate 中设置 FLUXCONV_NATIVE_LIB_DIR 供 Rust 定位 libffmpeg.so / libpdfium.so
 * 3. 复制 src-tauri/binaries/android-arm64/*.so 到 jniLibs/arm64-v8a/
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ANDROID_DIR = path.join(ROOT, "src-tauri", "gen", "android");

if (!fs.existsSync(ANDROID_DIR)) {
  console.error("✗ 未找到 src-tauri/gen/android，请先运行 `pnpm tauri android init`");
  process.exit(1);
}

const manifestPath = path.join(ANDROID_DIR, "app", "src", "main", "AndroidManifest.xml");
if (fs.existsSync(manifestPath)) {
  let xml = fs.readFileSync(manifestPath, "utf8");
  if (!xml.includes("extractNativeLibs")) {
    xml = xml.replace("<application", '<application\n        android:extractNativeLibs="true"');
    fs.writeFileSync(manifestPath, xml, "utf8");
    console.log('✓ 已写入 android:extractNativeLibs="true"');
  }
}

function findMainActivity(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findMainActivity(full);
      if (found) return found;
    } else if (entry.name === "MainActivity.kt") {
      return full;
    }
  }
  return null;
}

const mainActivity = findMainActivity(path.join(ANDROID_DIR, "app", "src", "main"));
if (mainActivity) {
  let kt = fs.readFileSync(mainActivity, "utf8");
  if (!kt.includes("FLUXCONV_NATIVE_LIB_DIR")) {
    const imports = "import android.os.Bundle\nimport android.system.Os\n";
    kt = kt.replace(/(package [^\n]+\n)/, `$1\n${imports}`);
    if (kt.includes("override fun onCreate")) {
      kt = kt.replace(
        /super\.onCreate\(([^)]*)\)/,
        'Os.setenv("FLUXCONV_NATIVE_LIB_DIR", applicationInfo.nativeLibraryDir, true)\n    super.onCreate($1)'
      );
    } else {
      kt = kt.replace(
        /class MainActivity\s*:\s*TauriActivity\(\)\s*\{?/,
        `class MainActivity : TauriActivity() {\n  override fun onCreate(savedInstanceState: Bundle?) {\n    Os.setenv("FLUXCONV_NATIVE_LIB_DIR", applicationInfo.nativeLibraryDir, true)\n    super.onCreate(savedInstanceState)\n  }\n}`
      );
    }
    fs.writeFileSync(mainActivity, kt, "utf8");
    console.log(`✓ 已注入 FLUXCONV_NATIVE_LIB_DIR 到 ${mainActivity}`);
  }
}

const stagedDir = path.join(ROOT, "src-tauri", "binaries", "android-arm64");
const jniDir = path.join(ANDROID_DIR, "app", "src", "main", "jniLibs", "arm64-v8a");
if (fs.existsSync(stagedDir)) {
  fs.mkdirSync(jniDir, { recursive: true });
  for (const file of fs.readdirSync(stagedDir)) {
    if (file.endsWith(".so")) {
      fs.copyFileSync(path.join(stagedDir, file), path.join(jniDir, file));
      console.log(`✓ 已复制 ${file} -> jniLibs/arm64-v8a/`);
    }
  }
}
