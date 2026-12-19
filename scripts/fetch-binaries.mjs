#!/usr/bin/env node
/**
 * 自动下载最新完整版 FFmpeg (+ ffprobe) 与 Pdfium 动态库，
 * 并放置到 Tauri 2 对应平台的打包目录中。
 *
 * 用法:
 *   node scripts/fetch-binaries.mjs                       # 自动检测当前平台
 *   node scripts/fetch-binaries.mjs --platform linux-x64
 *   node scripts/fetch-binaries.mjs --platform win-x64
 *   node scripts/fetch-binaries.mjs --platform android-arm64
 *   node scripts/fetch-binaries.mjs --force               # 强制重新下载
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BIN_DIR = path.join(ROOT, "src-tauri", "binaries");
const PDFIUM_DIR = path.join(ROOT, "src-tauri", "resources", "pdfium");

const args = process.argv.slice(2);
const force = args.includes("--force");
const withFfprobe = args.includes("--with-ffprobe");
const platformIdx = args.indexOf("--platform");
let targetPlatform = platformIdx >= 0 ? args[platformIdx + 1] : detectPlatform();

function detectPlatform() {
  const p = process.platform;
  const a = process.arch;
  if (p === "linux" && a === "x64") return "linux-x64";
  if (p === "win32" && a === "x64") return "win-x64";
  throw new Error(`暂未自动映射当前平台: ${p}-${a}，请通过 --platform 指定 linux-x64 / win-x64 / android-arm64`);
}

async function fetchJson(url) {
  const headers = {
    "User-Agent": "FluxConv-FetchBinaries/0.1",
    Accept: "application/vnd.github+json",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.json();
}

async function downloadFile(url, destPath) {
  console.log(`  ↓ 下载: ${url}`);
  const headers = { "User-Agent": "FluxConv-FetchBinaries/0.1" };
  const res = await fetch(url, { headers, redirect: "follow" });
  if (!res.ok) {
    throw new Error(`下载失败 (${res.status}): ${url}`);
  }
  const total = Number(res.headers.get("content-length") || 0);
  const fileStream = fs.createWriteStream(destPath);
  const reader = res.body.getReader();
  let downloaded = 0;
  let lastLog = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    fileStream.write(Buffer.from(value));
    downloaded += value.length;
    const now = Date.now();
    if (now - lastLog > 1200) {
      lastLog = now;
      const mb = (downloaded / 1024 / 1024).toFixed(1);
      if (total > 0) {
        const pct = ((downloaded / total) * 100).toFixed(0);
        const totalMb = (total / 1024 / 1024).toFixed(1);
        process.stdout.write(`\r    进度: ${mb} / ${totalMb} MB (${pct}%)   `);
      } else {
        process.stdout.write(`\r    已下载: ${mb} MB   `);
      }
    }
  }
  await new Promise((resolve, reject) => {
    fileStream.on("finish", resolve);
    fileStream.on("error", reject);
    fileStream.end();
  });
  process.stdout.write(`\r    完成: ${(downloaded / 1024 / 1024).toFixed(1)} MB          \n`);
}

function findFileRecursive(dir, predicate) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, predicate);
      if (found) return found;
    } else if (predicate(entry.name, full)) {
      return full;
    }
  }
  return null;
}

function extractArchive(archivePath, extractDir) {
  fs.mkdirSync(extractDir, { recursive: true });
  const winTar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
  if (process.platform === "win32" && fs.existsSync(winTar)) {
    // Windows 内置 bsdtar 原生支持 .zip / .tgz / .tar.gz / .tar.xz 且不会把盘符 C: 误判为远程主机
    execFileSync(winTar, ["-xf", archivePath, "-C", extractDir], { stdio: "inherit" });
    return;
  }
  if (archivePath.endsWith(".tar.xz")) {
    execFileSync("tar", ["-xJf", archivePath, "-C", extractDir], { stdio: "inherit" });
  } else if (archivePath.endsWith(".tgz") || archivePath.endsWith(".tar.gz")) {
    execFileSync("tar", ["-xzf", archivePath, "-C", extractDir], { stdio: "inherit" });
  } else if (archivePath.endsWith(".zip")) {
    if (process.platform === "win32") {
      execFileSync(
        "powershell",
        ["-NoProfile", "-Command", `Expand-Archive -Force -Path '${archivePath}' -DestinationPath '${extractDir}'`],
        { stdio: "inherit" }
      );
    } else {
      execFileSync("unzip", ["-oq", archivePath, "-d", extractDir], { stdio: "inherit" });
    }
  } else {
    throw new Error(`不支持的压缩格式: ${archivePath}`);
  }
}

function pickLatestVersionedAsset(assets, pattern, fallbackName) {
  const matched = assets
    .map((a) => {
      const m = a.name.match(pattern);
      if (!m) return null;
      return { asset: a, major: Number(m[1]), minor: Number(m[2]) };
    })
    .filter(Boolean)
    .sort((a, b) => b.major - a.major || b.minor - a.minor);
  if (matched.length > 0) return matched[0].asset;
  return assets.find((a) => a.name === fallbackName) || null;
}

async function fetchFfmpegLinuxX64(tmpDir) {
  const ffmpegDest = path.join(BIN_DIR, "ffmpeg-x86_64-unknown-linux-gnu");
  const ffprobeDest = path.join(BIN_DIR, "ffprobe-x86_64-unknown-linux-gnu");
  if (!force && fs.existsSync(ffmpegDest) && (!withFfprobe || fs.existsSync(ffprobeDest))) {
    console.log("✓ Linux x64 FFmpeg 已存在（使用 --force 强制更新）");
    return;
  }

  console.log("→ 查询 BtbN/FFmpeg-Builds 最新 Linux x64 完整 GPL 版...");
  const rel = await fetchJson("https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest");
  const asset = pickLatestVersionedAsset(
    rel.assets,
    /^ffmpeg-n(\d+)\.(\d+)-latest-linux64-gpl-\d+\.\d+\.tar\.xz$/,
    "ffmpeg-master-latest-linux64-gpl.tar.xz"
  );
  if (!asset) throw new Error("未在 BtbN/FFmpeg-Builds 中找到 linux64-gpl 压缩包");
  console.log(`  选定资产: ${asset.name}`);

  const archivePath = path.join(tmpDir, asset.name);
  await downloadFile(asset.browser_download_url, archivePath);

  const extractDir = path.join(tmpDir, "ffmpeg-linux");
  extractArchive(archivePath, extractDir);

  const ffmpegSrc = findFileRecursive(extractDir, (n, p) => n === "ffmpeg" && p.includes(`${path.sep}bin${path.sep}`));
  if (!ffmpegSrc) throw new Error("解压后未找到 bin/ffmpeg");

  fs.mkdirSync(BIN_DIR, { recursive: true });
  fs.copyFileSync(ffmpegSrc, ffmpegDest);
  fs.chmodSync(ffmpegDest, 0o755);

  if (withFfprobe) {
    const ffprobeSrc = findFileRecursive(extractDir, (n, p) => n === "ffprobe" && p.includes(`${path.sep}bin${path.sep}`));
    if (ffprobeSrc) {
      fs.copyFileSync(ffprobeSrc, ffprobeDest);
      fs.chmodSync(ffprobeDest, 0o755);
    }
  }
  console.log(`✓ 已安装内置 FFmpeg 到 ${BIN_DIR}`);
}

async function fetchFfmpegWinX64(tmpDir) {
  const ffmpegDest = path.join(BIN_DIR, "ffmpeg-x86_64-pc-windows-msvc.exe");
  const ffprobeDest = path.join(BIN_DIR, "ffprobe-x86_64-pc-windows-msvc.exe");
  if (!force && fs.existsSync(ffmpegDest) && (!withFfprobe || fs.existsSync(ffprobeDest))) {
    console.log("✓ Windows x64 FFmpeg 已存在（使用 --force 强制更新）");
    return;
  }

  console.log("→ 查询 BtbN/FFmpeg-Builds 最新 Windows x64 完整 GPL 版...");
  const rel = await fetchJson("https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest");
  const asset = pickLatestVersionedAsset(
    rel.assets,
    /^ffmpeg-n(\d+)\.(\d+)-latest-win64-gpl-\d+\.\d+\.zip$/,
    "ffmpeg-master-latest-win64-gpl.zip"
  );
  if (!asset) throw new Error("未在 BtbN/FFmpeg-Builds 中找到 win64-gpl 压缩包");
  console.log(`  选定资产: ${asset.name}`);

  const archivePath = path.join(tmpDir, asset.name);
  await downloadFile(asset.browser_download_url, archivePath);

  const extractDir = path.join(tmpDir, "ffmpeg-win");
  extractArchive(archivePath, extractDir);

  const ffmpegSrc = findFileRecursive(extractDir, (n, p) => n === "ffmpeg.exe" && p.includes(`${path.sep}bin${path.sep}`));
  if (!ffmpegSrc) throw new Error("解压后未找到 bin/ffmpeg.exe");

  fs.mkdirSync(BIN_DIR, { recursive: true });
  fs.copyFileSync(ffmpegSrc, ffmpegDest);

  if (withFfprobe) {
    const ffprobeSrc = findFileRecursive(extractDir, (n, p) => n === "ffprobe.exe" && p.includes(`${path.sep}bin${path.sep}`));
    if (ffprobeSrc) {
      fs.copyFileSync(ffprobeSrc, ffprobeDest);
    }
  }
  console.log(`✓ 已安装内置 Windows FFmpeg 到 ${BIN_DIR}`);
}

async function fetchFfmpegAndroidArm64(tmpDir) {
  const jniDir = path.join(ROOT, "src-tauri", "gen", "android", "app", "src", "main", "jniLibs", "arm64-v8a");
  const stagingDir = path.join(BIN_DIR, "android-arm64");
  fs.mkdirSync(stagingDir, { recursive: true });
  const stagedFfmpeg = path.join(stagingDir, "libffmpeg.so");

  if (!force && fs.existsSync(stagedFfmpeg)) {
    console.log("✓ Android arm64 FFmpeg 已存在（使用 --force 强制更新）");
  } else {
    console.log("→ 查询 Tyrrrz/FFmpegBin 最新 Android arm64 版...");
    const rels = await fetchJson("https://api.github.com/repos/Tyrrrz/FFmpegBin/releases?per_page=1");
    const rel = rels[0];
    if (!rel) throw new Error("未在 Tyrrrz/FFmpegBin 找到发布版本");
    const asset = rel.assets.find((a) => a.name === "ffmpeg-android-arm64.zip");
    if (!asset) throw new Error("未找到 ffmpeg-android-arm64.zip");
    console.log(`  选定资产: ${rel.tag_name} / ${asset.name}`);

    const archivePath = path.join(tmpDir, asset.name);
    await downloadFile(asset.browser_download_url, archivePath);

    const extractDir = path.join(tmpDir, "ffmpeg-android");
    extractArchive(archivePath, extractDir);

    const ffmpegSrc = findFileRecursive(extractDir, (n) => n === "ffmpeg");
    if (!ffmpegSrc) throw new Error("解压后未找到 Android ffmpeg 可执行文件");
    fs.copyFileSync(ffmpegSrc, stagedFfmpeg);
    fs.chmodSync(stagedFfmpeg, 0o755);

    const ffprobeSrc = findFileRecursive(extractDir, (n) => n === "ffprobe");
    if (ffprobeSrc) {
      const stagedProbe = path.join(stagingDir, "libffprobe.so");
      fs.copyFileSync(ffprobeSrc, stagedProbe);
      fs.chmodSync(stagedProbe, 0o755);
    }
  }

  // 如果已生成 Tauri Android 工程，则同步复制到 jniLibs/arm64-v8a
  if (fs.existsSync(path.join(ROOT, "src-tauri", "gen", "android"))) {
    fs.mkdirSync(jniDir, { recursive: true });
    fs.copyFileSync(stagedFfmpeg, path.join(jniDir, "libffmpeg.so"));
    const stagedProbe = path.join(stagingDir, "libffprobe.so");
    if (fs.existsSync(stagedProbe)) {
      fs.copyFileSync(stagedProbe, path.join(jniDir, "libffprobe.so"));
    }
    console.log(`✓ 已同步 Android FFmpeg 到 ${jniDir}`);
  }
}

async function fetchPdfium(platform, tmpDir) {
  const map = {
    "linux-x64": { assetName: "pdfium-linux-x64.tgz", libName: "libpdfium.so" },
    "win-x64": { assetName: "pdfium-win-x64.tgz", libName: "pdfium.dll" },
    "android-arm64": { assetName: "pdfium-android-arm64.tgz", libName: "libpdfium.so" },
  };
  const cfg = map[platform];
  const destDir = platform === "android-arm64" ? path.join(BIN_DIR, "android-arm64") : PDFIUM_DIR;
  const destFile = path.join(destDir, cfg.libName);

  if (!force && fs.existsSync(destFile)) {
    console.log(`✓ ${platform} Pdfium (${cfg.libName}) 已存在`);
  } else {
    console.log(`→ 查询 bblanchon/pdfium-binaries 最新 ${cfg.assetName}...`);
    const rel = await fetchJson("https://api.github.com/repos/bblanchon/pdfium-binaries/releases/latest");
    const asset = rel.assets.find((a) => a.name === cfg.assetName);
    if (!asset) throw new Error(`未找到 Pdfium 资产: ${cfg.assetName}`);
    console.log(`  选定资产: ${rel.tag_name} / ${asset.name}`);

    const archivePath = path.join(tmpDir, asset.name);
    await downloadFile(asset.browser_download_url, archivePath);

    const extractDir = path.join(tmpDir, `pdfium-${platform}`);
    extractArchive(archivePath, extractDir);

    const libSrc = findFileRecursive(extractDir, (n) => n === cfg.libName);
    if (!libSrc) throw new Error(`解压后未找到 ${cfg.libName}`);

    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(libSrc, destFile);
    console.log(`✓ 已安装 Pdfium 到 ${destFile}`);
  }

  if (platform === "android-arm64" && fs.existsSync(path.join(ROOT, "src-tauri", "gen", "android"))) {
    const jniDir = path.join(ROOT, "src-tauri", "gen", "android", "app", "src", "main", "jniLibs", "arm64-v8a");
    fs.mkdirSync(jniDir, { recursive: true });
    fs.copyFileSync(destFile, path.join(jniDir, "libpdfium.so"));
    console.log(`✓ 已同步 Android Pdfium 到 ${jniDir}`);
  }
}

async function main() {
  console.log(`=== FluxConv 二进制拉取器 (目标平台: ${targetPlatform}) ===`);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fluxconv-bin-"));
  try {
    if (targetPlatform === "linux-x64") {
      await fetchFfmpegLinuxX64(tmpDir);
      await fetchPdfium("linux-x64", tmpDir);
    } else if (targetPlatform === "win-x64") {
      await fetchFfmpegWinX64(tmpDir);
      await fetchPdfium("win-x64", tmpDir);
    } else if (targetPlatform === "android-arm64") {
      await fetchFfmpegAndroidArm64(tmpDir);
      await fetchPdfium("android-arm64", tmpDir);
    } else {
      throw new Error(`未知平台: ${targetPlatform}`);
    }
    console.log("=== 全部二进制准备完毕 ===");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("✗ 拉取失败:", err.message || err);
  process.exit(1);
});
