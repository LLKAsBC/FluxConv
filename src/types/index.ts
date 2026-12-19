export type ModuleId = "media" | "image" | "pdf" | "text" | "archive" | "rpgm";

export type ThemeMode = "system" | "dark" | "light";

export type OverwriteMode = "skip" | "overwrite" | "rename";

export interface BinaryLocation {
  path: string;
  source: "bundled" | "dev-bundled" | "android-jni" | "system" | "missing" | string;
  version: string | null;
}

export interface EngineStatus {
  platform: string;
  arch: string;
  ffmpeg: BinaryLocation;
  ffprobe: BinaryLocation;
  pdfium: BinaryLocation;
  hwEncoders: string[];
}

export interface MediaInfo {
  path: string;
  fileName: string;
  fileSize: number;
  durationSec: number | null;
  formatName: string | null;
  videoCodec: string | null;
  width: number | null;
  height: number | null;
  fps: string | null;
  pixFmt: string | null;
  audioCodec: string | null;
  audioSampleRate: string | null;
  audioChannels: number | null;
  hasSubtitles: boolean;
}

export interface MediaParams {
  container: string;
  videoCodec: string;
  audioCodec: string;
  crf: number | null;
  videoBitrate: string | null;
  qscale: number | null;
  speedPreset: string | null;
  pixFmt: string | null;
  resolution: string | null;
  fps: string | null;
  audioBitrate: string | null;
  audioSampleRate: number | null;
  audioChannels: number | null;
  extraArgs: string | null;
  overwriteMode: OverwriteMode;
  outputDir: string | null;
}

export interface CustomPreset {
  id: string;
  name: string;
  description: string;
  category: "davinci" | "video" | "audio" | "custom" | string;
  params: MediaParams;
  createdAt: number;
}

export interface CommandPreview {
  commandLine: string;
  args: string[];
  outputPath: string;
  warnings: string[];
}

export interface MediaProgressEvent {
  jobId: string;
  fileIndex: number;
  totalFiles: number;
  currentFile: string;
  outputFile: string;
  filePercent: number;
  overallPercent: number;
  speed: string | null;
  outTimeSec: number;
  status: "running" | "done" | "skipped" | "error" | "cancelled";
  message: string | null;
}

export interface SimpleProgressEvent {
  module: string;
  jobId: string;
  fileIndex: number;
  totalFiles: number;
  currentFile: string;
  percent: number;
  status: string;
}

export interface BatchFileResult {
  input: string;
  output: string | null;
  status: "done" | "skipped" | "error" | "cancelled";
  message: string | null;
}

export interface ImageConvertOptions {
  targetFormat: "png" | "jpg" | "webp" | "avif" | "bmp" | "tiff" | "ico" | "gif";
  quality: number;
  resizeMode: "original" | "width" | "height" | "fit" | "exact" | "percent";
  width: number | null;
  height: number | null;
  percent: number | null;
  svgScale: number | null;
  overwriteMode: OverwriteMode;
  outputDir: string | null;
}

export interface PdfToImagesOptions {
  inputPdf: string;
  outputDir: string | null;
  format: "png" | "jpg" | "webp";
  dpi: number;
  quality: number;
  pageRange: string | null;
}

export interface ImagesToPdfOptions {
  inputs: string[];
  outputPath: string;
  pageSize: "auto" | "a4" | "letter";
  marginPt: number;
  jpegQuality: number;
}

export interface PdfMergeOptions {
  inputs: string[];
  outputPath: string;
}

export interface PdfSplitOptions {
  inputPdf: string;
  outputDir: string | null;
  mode: "each_page" | "extract_range";
  pageRange: string | null;
}

export interface PdfOperationResult {
  outputs: string[];
  pageCount: number;
  message: string;
}

export interface TextConvertOptions {
  fromFormat: "markdown" | "html" | "json" | "yaml" | "toml" | "csv";
  toFormat: "markdown" | "html" | "json" | "yaml" | "toml" | "csv";
  pretty: boolean;
  standaloneHtml: boolean;
  overwriteMode: OverwriteMode;
  outputDir: string | null;
}

export interface PasswordEntry {
  id: string;
  password: string;
  note: string;
  createdAt: number;
}

export interface ExtractOptions {
  manualPassword: string | null;
  usePasswordBook: boolean;
  outputDir: string | null;
  smartFolder: boolean;
}

export interface ExtractFileResult {
  input: string;
  outputDir: string | null;
  status: "done" | "error";
  matchedPassword: string | null;
  smartMode: string | null;
  extractedCount: number;
  message: string | null;
}

export interface PackOptions {
  inputs: string[];
  outputPath: string;
  format: "zip" | "7z" | "tar.gz" | "tar.xz" | "tar";
  password: string | null;
}

export interface PackResult {
  output: string;
  fileCount: number;
  sizeBytes: number;
  message: string;
}

export interface RpgmRestoreOptions {
  hexKey: string | null;
  outputDir: string | null;
  overwriteMode: OverwriteMode;
}

export interface RpgmBatchResponse {
  results: BatchFileResult[];
  detectedKey: string | null;
}
