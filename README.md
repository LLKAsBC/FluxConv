# FluxConv

一款基于 **Tauri 2 + Rust + FFmpeg + Pdfium** 的轻量级跨平台全能格式转换工具，支持 **Linux / Windows / Android** 三端，专注**可视化参数调校**与**离线本地批量转换**。

## 下载使用

前往本仓库的 **[Releases](https://github.com/LLKAsBC/FluxConv/releases)** 页面下载对应平台安装包（均已内置完整版 FFmpeg 与 Pdfium，开箱即用）：

| 平台 | 安装包 | 说明 |
| :--- | :--- | :--- |
| **Linux (x64)** | `FluxConv_*_amd64.AppImage` | 免安装，`chmod +x` 后直接运行 |
| **Windows (x64)** | `FluxConv_*_x64-setup.exe` | NSIS 安装包 |
| **Android (arm64)** | `FluxConv_*_android-arm64.apk` | 适用于 `arm64-v8a` 设备，已签名直装 |

---

## 核心特性

### 1. 音视频 & 字幕（FFmpeg）
* **独立选择「视频预设」+「音频预设」+「封装格式」**，提供方案预设下拉管理，支持自定义预设的保存、删除与 JSON 导入/导出。
* **内置 Linux 达芬奇（DaVinci Resolve 免费版）兼容与省空间转码方案**：

| 达芬奇方案 | 视频 + 音频 + 容器 | 预估体积（相对原 MP4） | 适用场景 |
| :--- | :--- | :--- | :--- |
| **轻量剪辑（默认）** | `DNxHR LB` + `PCM 16-bit` (`.mov`) | 约 2.5~3.5×（比 SQ 省约 65%） | 帧内编码拖动丝滑，日常剪辑推荐 |
| **极省硬盘** | `AV1 (SVT-AV1)` + `FLAC` (`.mkv`) | 约 0.6~1.0× | 硬盘紧张、Resolve 19+ 兼容 |
| **省空间平衡** | `VP9` + `FLAC` (`.mkv`) / `MPEG-4` + `PCM` (`.mov`) | 约 1.0~2.5× | 兼顾体积与兼容性 |
| **经典标准 / 精修** | `DNxHR SQ / HQ / HQX` + `PCM` (`.mov`) | 约 8~20× | 专业调色与高质量母带 |
| **仅修音频** | 视频直通 `copy` + `PCM 16-bit` (`.mkv`) | ≈ 1.0× | 原视频可读、仅 AAC 无声时秒转 |

* **可视化调参**：CRF/QP 画质、码率、分辨率、帧率、像素格式、采样率、自动检测可用 GPU 硬件编码器（NVENC / VAAPI / QSV / AMF）、同名文件处理（跳过 / 覆盖 / 自动重命名）、实时预览等效 FFmpeg 命令、实时进度与随时取消。
* **字幕与动图**：`SRT ↔ ASS ↔ VTT` 字幕互转、调色板优化 GIF 动图、WebP 动图。
* **媒体信息探测**：自动调用系统 `ffprobe` 或内置 `ffmpeg` 探测时长、编码、分辨率、帧率与音轨信息。

### 2. 图片 & SVG（纯 Rust `image` + `resvg`）
* `PNG / JPG / WebP / AVIF / BMP / TIFF / ICO / GIF` 批量互转、画质压缩与等比缩放。
* `SVG` 矢量图自定义倍率光栅化导出位图。

### 3. PDF 工具箱（`pdfium-render` + `lopdf`）
* **PDF 转图片**：基于内置 Pdfium 高精度渲染，支持页码范围（如 `1-3, 5`）、96–300 DPI、PNG/JPG/WebP 导出。
* **多图合 PDF**：支持拖拽排序、自适应比例 / A4 / Letter、页边距与压缩画质调节。
* **PDF 合并 & 拆分**：多文件按序合并、逐页拆分或提取指定页码范围。

### 4. 文本 & 数据（纯 Rust）
* `Markdown ↔ HTML`（可选完整自适应网页样式）。
* `JSON ↔ YAML ↔ TOML ↔ CSV` 互转与格式化，支持双栏实时编辑及批量文件处理。

### 5. 压缩 / 归档 + 本地密码库（纯 Rust）
* 支持 `ZIP` / `7z` / `TAR` / `TAR.GZ` / `TAR.XZ` / `TAR.ZST` 解压，以及 `ZIP` / `7z`（支持 AES-256 加密）/ `TAR.GZ` / `TAR.XZ` / `TAR` 打包。
* **智能防套娃解压**：包内仅含单个顶层文件夹时直接解压，否则自动解压到同名文件夹。
* **本地常用密码库**：保存常用解压密码并支持备注与批量导入导出，解压加密 ZIP / 7z 时按顺序自动匹配。

### 6. RPG Maker MV / MZ 资源还原（纯 Rust）
* **图片免密钥还原**：`.rpgmvp` / `.png_` 无需密钥直接无损还原为 `.png`。
* **音频自动反推密钥**：`.rpgmvo` / `.ogg_` → `.ogg`、`.rpgmvm` / `.m4a_` → `.m4a`，支持从同游戏加密图片或 `System.json` 自动推导密钥并强校验音频头。

---

## 从源码构建

### 环境要求
* [Node.js](https://nodejs.org/) 20+ 与 [pnpm](https://pnpm.io/)
* [Rust](https://www.rust-lang.org/) 工具链
* Tauri 2 对应平台系统依赖（见 [Tauri 官方前置要求](https://v2.tauri.app/start/prerequisites/)）

### 1. 安装依赖并拉取内置 FFmpeg 与 Pdfium
源码仓库不包含大体积第三方二进制文件，开发或打包前需执行拉取脚本：

```bash
pnpm install

# 自动拉取当前平台最新完整版 FFmpeg 与 Pdfium（支持 linux-x64 / win-x64 / android-arm64）
node scripts/fetch-binaries.mjs
```

### 2. 本地开发与打包

```bash
# 桌面端开发热重载
pnpm tauri dev

# 桌面端构建发布包（自动内嵌 FFmpeg 与 Pdfium）
pnpm tauri build
```

#### Android 构建（arm64-v8a）
需配置 `JAVA_HOME`、`ANDROID_HOME`、`NDK_HOME` 并安装 `aarch64-linux-android` Rust target：

```bash
node scripts/fetch-binaries.mjs --platform android-arm64
pnpm tauri android init --ci
node scripts/patch-android.mjs
pnpm tauri android build --apk --target aarch64
```

*(项目 `scripts/` 目录下亦提供 `dev-linux.sh`、`build-linux.sh`、`build-windows.sh`、`build-android.sh` 辅助脚本，供不可变 Linux 发行版在 `distrobox` 中一键构建。)*

---

## 开源协议与第三方声明

本项目遵循 **GNU General Public License v3.0 ([LICENSE](./LICENSE))** 开源协议。

发布包内嵌的第三方组件：
* **FFmpeg**（GPL-3.0 / LGPL）：https://ffmpeg.org/
* **PDFium**（Apache-2.0 / BSD）：https://pdfium.googlesource.com/pdfium/
