#!/usr/bin/env node
/**
 * 在 `pnpm tauri android init` 生成 src-tauri/gen/android 之后执行：
 * 1. 在 app/build.gradle.kts 启用 jniLibs.useLegacyPackaging = true（允许 Android 10+ 执行 libffmpeg.so）
 * 2. 在 AndroidManifest.xml 声明完整存储与媒体访问权限（含 Android 11+ MANAGE_EXTERNAL_STORAGE）
 * 3. 安装自定义 MainActivity.kt（提供原生权限请求、content:// URI 真实路径解析、原生文件夹选择器）
 * 4. 复制 src-tauri/binaries/android-arm64/*.so 到 jniLibs/arm64-v8a/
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

// 1. Patch app/build.gradle.kts
const gradlePath = path.join(ANDROID_DIR, "app", "build.gradle.kts");
if (fs.existsSync(gradlePath)) {
  let kts = fs.readFileSync(gradlePath, "utf8");
  if (!kts.includes("useLegacyPackaging")) {
    kts = kts.replace(
      /buildFeatures\s*\{\s*buildConfig\s*=\s*true\s*\}/,
      `buildFeatures {\n        buildConfig = true\n    }\n    packaging {\n        jniLibs {\n            useLegacyPackaging = true\n        }\n    }`
    );
    fs.writeFileSync(gradlePath, kts, "utf8");
    console.log("✓ 已在 build.gradle.kts 中启用 jniLibs.useLegacyPackaging = true");
  }
}

// 2. Patch AndroidManifest.xml permissions
const manifestPath = path.join(ANDROID_DIR, "app", "src", "main", "AndroidManifest.xml");
if (fs.existsSync(manifestPath)) {
  let xml = fs.readFileSync(manifestPath, "utf8");
  // 移除旧的 extractNativeLibs 属性（已由 build.gradle.kts 管理）
  xml = xml.replace(/\s*android:extractNativeLibs="true"/g, "");

  const permissionsBlock = `    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />
    <uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />
    <uses-permission android:name="android.permission.READ_MEDIA_VIDEO" />
    <uses-permission android:name="android.permission.READ_MEDIA_AUDIO" />
    <uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />`;

  if (!xml.includes("MANAGE_EXTERNAL_STORAGE")) {
    xml = xml.replace(
      '<uses-permission android:name="android.permission.INTERNET" />',
      `<uses-permission android:name="android.permission.INTERNET" />\n${permissionsBlock}`
    );
    console.log("✓ 已在 AndroidManifest.xml 声明 Android 存储与媒体权限");
  }
  if (!xml.includes("requestLegacyExternalStorage")) {
    xml = xml.replace(
      "<application",
      '<application\n        android:requestLegacyExternalStorage="true"'
    );
  }
  fs.writeFileSync(manifestPath, xml, "utf8");
}

// 3. Install MainActivity.kt from template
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

const templateKt = path.join(ROOT, "src-tauri", "android-templates", "MainActivity.kt");
const mainActivity = findMainActivity(path.join(ANDROID_DIR, "app", "src", "main"));
if (mainActivity && fs.existsSync(templateKt)) {
  fs.copyFileSync(templateKt, mainActivity);
  console.log(`✓ 已写入增强版 MainActivity.kt -> ${mainActivity}`);
}

// 4. Copy staged Android arm64 .so files into jniLibs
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
