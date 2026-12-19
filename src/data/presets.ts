import { MediaParams } from "../types";

export interface VideoPresetOption {
  id: string;
  label: string;
  codec: string;
  defaultContainer: string;
  davinciReady: boolean;
  sizeHint: string;
  note: string;
  patch: Partial<MediaParams>;
}

export interface AudioPresetOption {
  id: string;
  label: string;
  codec: string;
  davinciReady: boolean;
  sizeHint: string;
  note: string;
  patch: Partial<MediaParams>;
}

export interface QuickScenePreset {
  id: string;
  name: string;
  badge: string;
  description: string;
  params: Partial<MediaParams>;
}

export const DEFAULT_MEDIA_PARAMS: MediaParams = {
  container: "mov",
  videoCodec: "dnxhr_lb",
  audioCodec: "pcm_s16le",
  crf: 24,
  videoBitrate: null,
  qscale: 3,
  speedPreset: "6",
  pixFmt: "yuv422p",
  resolution: "original",
  fps: "original",
  audioBitrate: "320k",
  audioSampleRate: 48000,
  audioChannels: null,
  extraArgs: null,
  overwriteMode: "skip",
  outputDir: null,
};

/** 独立可选的视频预设（达芬奇兼容项置顶并标注体积预估） */
export const VIDEO_PRESETS: VideoPresetOption[] = [
  {
    id: "davinci-dnxhr-lb",
    label: "DNxHR LB（达芬奇轻量剪辑 · 推荐）",
    codec: "dnxhr_lb",
    defaultContainer: "mov",
    davinciReady: true,
    sizeHint: "约 2.5~3.5× 原 MP4（比 SQ 省 65% 硬盘）",
    note: "帧内编码拖动丝滑，体积大幅低于 DNxHR SQ，适合 Linux 达芬奇日常剪辑",
    patch: { videoCodec: "dnxhr_lb", container: "mov", pixFmt: "yuv422p" },
  },
  {
    id: "davinci-av1",
    label: "AV1（达芬奇极省空间 · SVT-AV1）",
    codec: "libsvtav1",
    defaultContainer: "mkv",
    davinciReady: true,
    sizeHint: "约 0.6~1.0× 原 MP4（最省硬盘）",
    note: "体积接近或小于原 MP4，需较新版达芬奇（Resolve 19+）；软件编码较慢",
    patch: { videoCodec: "libsvtav1", container: "mkv", crf: 28, speedPreset: "6", pixFmt: "yuv420p" },
  },
  {
    id: "davinci-vp9",
    label: "VP9（达芬奇省空间平衡）",
    codec: "libvpx-vp9",
    defaultContainer: "mkv",
    davinciReady: true,
    sizeHint: "约 0.8~1.2× 原 MP4",
    note: "开源免专利、Linux 达芬奇支持解码，压缩率高",
    patch: { videoCodec: "libvpx-vp9", container: "mkv", crf: 30, speedPreset: "2", pixFmt: "yuv420p" },
  },
  {
    id: "davinci-mpeg4",
    label: "MPEG-4 Part 2（旧版达芬奇省空间兼容）",
    codec: "mpeg4",
    defaultContainer: "mov",
    davinciReady: true,
    sizeHint: "约 1.5~2.5× 原 MP4",
    note: "编码极快、兼容性好，比 DNxHR 小很多，适合轻度剪辑",
    patch: { videoCodec: "mpeg4", container: "mov", qscale: 3, pixFmt: "auto" },
  },
  {
    id: "davinci-dnxhr-sq",
    label: "DNxHR SQ（达芬奇标准画质）",
    codec: "dnxhr_sq",
    defaultContainer: "mov",
    davinciReady: true,
    sizeHint: "约 8~12× 原 MP4（原 to_mov.sh 方案）",
    note: "标准专业中间编码，画质高但占用硬盘大",
    patch: { videoCodec: "dnxhr_sq", container: "mov", pixFmt: "yuv422p" },
  },
  {
    id: "davinci-dnxhr-hq",
    label: "DNxHR HQ（达芬奇高画质精修）",
    codec: "dnxhr_hq",
    defaultContainer: "mov",
    davinciReady: true,
    sizeHint: "约 12~18× 原 MP4",
    note: "调色母带级 8-bit 4:2:2 帧内编码",
    patch: { videoCodec: "dnxhr_hq", container: "mov", pixFmt: "yuv422p" },
  },
  {
    id: "davinci-dnxhr-hqx",
    label: "DNxHR HQX（10-bit 调色精修）",
    codec: "dnxhr_hqx",
    defaultContainer: "mov",
    davinciReady: true,
    sizeHint: "约 14~20× 原 MP4",
    note: "10-bit 4:2:2 专业中间编码，适合 HDR / Log 素材",
    patch: { videoCodec: "dnxhr_hqx", container: "mov", pixFmt: "yuv422p10le" },
  },
  {
    id: "video-copy",
    label: "视频流直通 copy（不重编码 · 秒转）",
    codec: "copy",
    defaultContainer: "mkv",
    davinciReady: true,
    sizeHint: "≈ 1.0× 原大小",
    note: "原视频编码已支持、仅需换封装或重编音频时使用，零画质损失",
    patch: { videoCodec: "copy" },
  },
  {
    id: "general-h264",
    label: "H.264 / AVC（通用分享 · MP4）",
    codec: "libx264",
    defaultContainer: "mp4",
    davinciReady: false,
    sizeHint: "小体积 · 全平台播放",
    note: "适合成品导出、微信/网页/手机播放（Linux 免费版达芬奇不支持）",
    patch: { videoCodec: "libx264", container: "mp4", crf: 22, speedPreset: "medium", pixFmt: "yuv420p" },
  },
  {
    id: "general-h265",
    label: "H.265 / HEVC（高压缩存档）",
    codec: "libx265",
    defaultContainer: "mp4",
    davinciReady: false,
    sizeHint: "比 H.264 小 30%~40%",
    note: "高压缩率归档（Linux 免费版达芬奇不支持）",
    patch: { videoCodec: "libx265", container: "mp4", crf: 25, speedPreset: "medium", pixFmt: "yuv420p" },
  },
  {
    id: "anim-gif",
    label: "高画质 GIF 动图（自动调色板）",
    codec: "gif",
    defaultContainer: "gif",
    davinciReady: false,
    sizeHint: "中体积 · 15fps 720p 默认",
    note: "自动生成最优调色板，减少色带噪点",
    patch: { videoCodec: "gif", audioCodec: "none", container: "gif", fps: "15" },
  },
  {
    id: "anim-webp",
    label: "WebP 动图",
    codec: "libwebp",
    defaultContainer: "webp",
    davinciReady: false,
    sizeHint: "比 GIF 小 60%+",
    note: "支持透明通道与更小体积",
    patch: { videoCodec: "libwebp", audioCodec: "none", container: "webp", crf: 25 },
  },
  {
    id: "video-none",
    label: "无视频（仅提取/转换音频）",
    codec: "none",
    defaultContainer: "flac",
    davinciReady: true,
    sizeHint: "仅音频体积",
    note: "剥离视频画面，输出纯音频文件",
    patch: { videoCodec: "none" },
  },
];

/** 独立可选的音频预设 */
export const AUDIO_PRESETS: AudioPresetOption[] = [
  {
    id: "davinci-flac",
    label: "FLAC 无损压缩（达芬奇省空间 · MKV 专用）",
    codec: "flac",
    davinciReady: true,
    sizeHint: "比 PCM 小 40%~60%",
    note: "无损音质且省硬盘，请搭配 .mkv / .flac 容器（.mov 容器不支持 FLAC）",
    patch: { audioCodec: "flac", audioSampleRate: 48000 },
  },
  {
    id: "davinci-pcm16",
    label: "PCM 16-bit（达芬奇最稳 · 原脚本方案）",
    codec: "pcm_s16le",
    davinciReady: true,
    sizeHint: "无压缩 · 约 11 MB/分钟",
    note: "行业标准线性 PCM，兼容性 100%，零解码延迟",
    patch: { audioCodec: "pcm_s16le", audioSampleRate: 48000 },
  },
  {
    id: "davinci-pcm24",
    label: "PCM 24-bit（专业母带音频）",
    codec: "pcm_s24le",
    davinciReady: true,
    sizeHint: "无压缩 · 约 16 MB/分钟",
    note: "高动态范围音频后期精修",
    patch: { audioCodec: "pcm_s24le", audioSampleRate: 48000 },
  },
  {
    id: "davinci-mp3",
    label: "MP3 320k（达芬奇极小音频）",
    codec: "libmp3lame",
    davinciReady: true,
    sizeHint: "极小 · 约 2.4 MB/分钟",
    note: "有损高码率，兼容 Linux 达芬奇",
    patch: { audioCodec: "libmp3lame", audioBitrate: "320k", audioSampleRate: 48000 },
  },
  {
    id: "general-aac",
    label: "AAC 192k（通用 MP4 · 非 Linux 达芬奇）",
    codec: "aac",
    davinciReady: false,
    sizeHint: "极小 · 通用性最强",
    note: "网页/手机/Windows 最佳，但 Linux 免费版达芬奇不支持",
    patch: { audioCodec: "aac", audioBitrate: "192k", audioSampleRate: 48000 },
  },
  {
    id: "general-opus",
    label: "Opus 128k（高压缩音频）",
    codec: "libopus",
    davinciReady: false,
    sizeHint: "极小 · 音质优异",
    note: "适合 WebM / MKV / 语音播客存档",
    patch: { audioCodec: "libopus", audioBitrate: "128k", audioSampleRate: 48000 },
  },
  {
    id: "audio-copy",
    label: "音频流直通 copy（不重编码）",
    codec: "copy",
    davinciReady: true,
    sizeHint: "原音轨大小",
    note: "保留原始音频流不做重编码",
    patch: { audioCodec: "copy" },
  },
  {
    id: "audio-none",
    label: "移除音轨（静音）",
    codec: "none",
    davinciReady: true,
    sizeHint: "0 KB 音频",
    note: "剔除所有音频流",
    patch: { audioCodec: "none" },
  },
];

/** 一键场景组合预设 */
export const QUICK_SCENE_PRESETS: QuickScenePreset[] = [
  {
    id: "scene-davinci-lite",
    name: "达芬奇 · 轻量剪辑",
    badge: "省 65% 空间",
    description: "DNxHR LB + PCM 16-bit (MOV)，拖动丝滑且比 SQ 小很多",
    params: {
      container: "mov",
      videoCodec: "dnxhr_lb",
      audioCodec: "pcm_s16le",
      pixFmt: "yuv422p",
      audioSampleRate: 48000,
    },
  },
  {
    id: "scene-davinci-tiny",
    name: "达芬奇 · 极省硬盘",
    badge: "≈ 原 MP4 体积",
    description: "AV1 (CRF 28) + FLAC (MKV)，体积与原 MP4 接近",
    params: {
      container: "mkv",
      videoCodec: "libsvtav1",
      audioCodec: "flac",
      crf: 28,
      speedPreset: "6",
      pixFmt: "yuv420p",
      audioSampleRate: 48000,
    },
  },
  {
    id: "scene-davinci-classic",
    name: "达芬奇 · 经典标准",
    badge: "原脚本同款",
    description: "DNxHR SQ + PCM 16-bit (MOV)，与 to_mov.sh 一致",
    params: {
      container: "mov",
      videoCodec: "dnxhr_sq",
      audioCodec: "pcm_s16le",
      pixFmt: "yuv422p",
      audioSampleRate: 48000,
    },
  },
  {
    id: "scene-davinci-audio-fix",
    name: "达芬奇 · 仅修音频",
    badge: "秒转无损",
    description: "视频直通 copy + PCM 16-bit (MKV)，专治有画无声",
    params: {
      container: "mkv",
      videoCodec: "copy",
      audioCodec: "pcm_s16le",
      audioSampleRate: 48000,
    },
  },
  {
    id: "scene-share-mp4",
    name: "通用视频 · MP4",
    badge: "H.264 + AAC",
    description: "H.264 (CRF 22) + AAC 192k，全平台播放与分享通用",
    params: {
      container: "mp4",
      videoCodec: "libx264",
      audioCodec: "aac",
      crf: 22,
      speedPreset: "medium",
      pixFmt: "yuv420p",
      audioBitrate: "192k",
      audioSampleRate: 48000,
    },
  },
  {
    id: "scene-audio-mp3",
    name: "通用音频 · MP3",
    badge: "320k 高音质",
    description: "剥离画面或转换音频为 320kbps MP3，手机/车机/播放器通用",
    params: {
      container: "mp3",
      videoCodec: "none",
      audioCodec: "libmp3lame",
      audioBitrate: "320k",
      audioSampleRate: 48000,
    },
  },
  {
    id: "scene-extract-flac",
    name: "提取无损音频 · FLAC",
    badge: "纯音频",
    description: "剥离画面，无损提取 48kHz FLAC 音频",
    params: {
      container: "flac",
      videoCodec: "none",
      audioCodec: "flac",
      audioSampleRate: 48000,
    },
  },
  {
    id: "scene-subtitle-srt",
    name: "字幕转换 · SRT",
    badge: "字幕",
    description: "将 ASS / VTT 等字幕文件批量转为通用 SRT",
    params: {
      container: "srt",
      videoCodec: "none",
      audioCodec: "none",
    },
  },
];

export const CONTAINER_OPTIONS = [
  { group: "视频容器", items: ["mov", "mkv", "mp4", "webm", "avi", "gif", "webp"] },
  { group: "纯音频容器", items: ["flac", "wav", "mp3", "m4a", "ogg", "opus"] },
  { group: "字幕格式", items: ["srt", "ass", "vtt"] },
];

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(sec: number | null): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "--:--";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}
