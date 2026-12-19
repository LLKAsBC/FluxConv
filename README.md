# FluxConv

基于 **Tauri 2 + Rust + FFmpeg + Pdfium** 的轻量级跨平台全能格式转换工具，面向 **Windows / Linux / Android** 三端设计，专注于**可视化调参 + 达芬奇省空间转码预设 + 零冗余功能**。

## 核心特性

1. **音视频 & 字幕（内置完整版 FFmpeg）**
   - **达芬奇 Linux 专区预设**：支持**独立选择视频预设 + 音频预设**，解决 `DNxHR SQ` 体积暴涨 10× 的痛点：
     - `DNxHR LB`（流畅帧内剪辑，比 SQ 省约 65% 硬盘）
     - `AV1 (SVT-AV1)` / `VP9` / `MPEG-4`（极致省空间，体积接近原 MP4）
     - `视频直通 copy`（原视频可读、仅修 AAC 音轨时秒转）
     - 音频预设：`FLAC 无损压缩`（比 PCM 省约 50%）、`PCM 16/24-bit`、`MP3 320k`
   - 支持**用户自定义预设**保存、删除、JSON 导入/导出。
   - 实时 `ffprobe` 媒体流探测、等效 FFmpeg 命令行预览、自动检测可用 GPU 硬件编码器（NVENC / VAAPI / QSV / AMF）、实时进度条与随时取消。
   - 支持字幕批量互转（`SRT ↔ ASS ↔ VTT`）以及 GIF / WebP 动图生成。
2. **图片 & SVG（纯 Rust `image` + `resvg`）**
   - `PNG / JPG / WebP / AVIF / BMP / TIFF / ICO / GIF` 互转与压缩缩放、`SVG → 位图` 任意倍率渲染。
3. **PDF 工具箱（`pdfium-render` + `lopdf`）**
   - **PDF 转图片**（基于内置 Pdfium，支持页码范围、72–300 DPI、PNG/JPG/WebP）
   - **多图合 PDF**（自适应/A4/Letter、页边距与画质调节）
   - **PDF 合并** & **按页/按范围拆分**
4. **文本 & 数据（纯 Rust）**
   - `Markdown ↔ HTML`、`JSON ↔ YAML ↔ TOML ↔ CSV`，支持双栏实时编辑与批量文件转换。

## 本地开发与构建

### 1. 拉取内置最新完整版 FFmpeg 与 Pdfium
```bash
pnpm install
node scripts/fetch-binaries.mjs            # 自动匹配当前平台 (linux-x64 / win-x64)
# 或指定平台:
node scripts/fetch-binaries.mjs --platform android-arm64
```

### 2. 开发运行（Linux Bazzite / 不可变系统已配置 `tauri-dev` 容器）
```bash
./scripts/dev-linux.sh
```

### 3. 打包发布包（内嵌完整版 FFmpeg 9.1 + Pdfium）
```bash
./scripts/build-linux.sh              # 生成完整安装包
./scripts/build-linux.sh --no-bundle  # 仅编译优化后的轻量二进制
```

### 4. 三端自动构建与 GitHub 发布
推送代码到 GitHub 后（源码仓库不含大体积二进制），打一个版本标签（例如 `git tag v0.1.0 && git push --tags`），`.github/workflows/release.yml` 将自动拉取最新 FFmpeg 与 Pdfium 并构建 Windows / Linux / Android 三端安装包。

## 开源协议

本项目采用 **GNU General Public License v3.0 (GPL-3.0)** 开源，内置第三方组件说明：
- **FFmpeg**（GPL-3.0 / LGPL）：源码见 https://ffmpeg.org/
- **PDFium**（Apache-2.0 / BSD）：源码见 https://pdfium.googlesource.com/pdfium/
