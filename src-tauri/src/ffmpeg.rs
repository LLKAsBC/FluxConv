use crate::engine::resolve_binary;
use crate::presets::MediaParams;
use crate::text_conv::{resolve_output_path, BatchFileResult};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::Mutex;

#[derive(Default)]
pub struct JobManager {
    /// job_id -> cancel flag & active child pid
    pub active: Arc<Mutex<HashMap<String, ActiveJob>>>,
}

pub struct ActiveJob {
    pub cancelled: bool,
    pub child_pid: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    pub file_name: String,
    pub file_size: u64,
    pub duration_sec: Option<f64>,
    pub format_name: Option<String>,
    pub video_codec: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<String>,
    pub pix_fmt: Option<String>,
    pub audio_codec: Option<String>,
    pub audio_sample_rate: Option<String>,
    pub audio_channels: Option<u32>,
    pub has_subtitles: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandPreview {
    pub command_line: String,
    pub args: Vec<String>,
    pub output_path: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaProgressEvent {
    pub job_id: String,
    pub file_index: usize,
    pub total_files: usize,
    pub current_file: String,
    pub output_file: String,
    pub file_percent: f64,
    pub overall_percent: f64,
    pub speed: Option<String>,
    pub out_time_sec: f64,
    pub status: String, // "running" | "done" | "skipped" | "error" | "cancelled"
    pub message: Option<String>,
}

/// 扫描目录下的所有音视频/字幕文件（非递归，与原 to_mov.sh 一致）
pub fn scan_media_folder(dir: &str) -> Result<Vec<String>, String> {
    let media_exts = [
        "mp4", "mkv", "mov", "webm", "avi", "flv", "m4v", "wmv", "ts", "m2ts", "mpg", "mpeg",
        "3gp", "mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "wma", "srt", "ass", "vtt",
    ];
    let mut found = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| format!("读取目录失败: {e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                if media_exts.contains(&ext.to_lowercase().as_str()) {
                    found.push(p.to_string_lossy().to_string());
                }
            }
        }
    }
    found.sort();
    Ok(found)
}

pub async fn probe_media(app: &AppHandle, path: &str) -> Result<MediaInfo, String> {
    let p = Path::new(path);
    let file_name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(path)
        .to_string();
    let file_size = fs::metadata(p).map(|m| m.len()).unwrap_or(0);

    let mut info = MediaInfo {
        path: path.to_string(),
        file_name,
        file_size,
        duration_sec: None,
        format_name: None,
        video_codec: None,
        width: None,
        height: None,
        fps: None,
        pix_fmt: None,
        audio_codec: None,
        audio_sample_rate: None,
        audio_channels: None,
        has_subtitles: false,
    };

    let ffprobe = resolve_binary(app, "ffprobe");
    if ffprobe.path.is_empty() {
        // 当无独立 ffprobe（如 Android 仅打包 ffmpeg）时，使用 `ffmpeg -i` 回退探测时长与流信息
        let ffmpeg = resolve_binary(app, "ffmpeg");
        if !ffmpeg.path.is_empty() {
            let mut cmd = Command::new(&ffmpeg.path);
            cmd.args(["-hide_banner", "-i", path]);
            #[cfg(target_os = "windows")]
            {
                cmd.creation_flags(0x08000000);
            }
            if let Ok(out) = cmd.output().await {
                let stderr = String::from_utf8_lossy(&out.stderr);
                for line in stderr.lines() {
                    let trimmed = line.trim();
                    if let Some(rest) = trimmed.strip_prefix("Duration: ") {
                        if let Some(ts) = rest.split(',').next() {
                            let parts: Vec<&str> = ts.trim().split(':').collect();
                            if parts.len() == 3 {
                                if let (Ok(h), Ok(m), Ok(s)) = (
                                    parts[0].parse::<f64>(),
                                    parts[1].parse::<f64>(),
                                    parts[2].parse::<f64>(),
                                ) {
                                    info.duration_sec = Some(h * 3600.0 + m * 60.0 + s);
                                }
                            }
                        }
                    } else if trimmed.contains("Video: ") && info.video_codec.is_none() {
                        if let Some(after) = trimmed.split("Video: ").nth(1) {
                            info.video_codec = after
                                .split(|c: char| c == ' ' || c == ',' || c == '(')
                                .next()
                                .map(|s| s.to_string());
                            for tok in after.split(',') {
                                let t = tok.trim();
                                if info.width.is_none() {
                                    if let Some(res_part) = t.split_whitespace().next() {
                                        if let Some((w, h)) = res_part.split_once('x') {
                                            if let (Ok(wv), Ok(hv)) = (w.parse::<u32>(), h.parse::<u32>()) {
                                                if wv >= 16 && hv >= 16 {
                                                    info.width = Some(wv);
                                                    info.height = Some(hv);
                                                }
                                            }
                                        }
                                    }
                                }
                                if info.fps.is_none() && t.ends_with(" fps") {
                                    if let Some(v) = t.strip_suffix(" fps") {
                                        info.fps = Some(v.trim().to_string());
                                    }
                                }
                            }
                        }
                    } else if trimmed.contains("Audio: ") && info.audio_codec.is_none() {
                        if let Some(after) = trimmed.split("Audio: ").nth(1) {
                            info.audio_codec = after
                                .split(|c: char| c == ' ' || c == ',' || c == '(')
                                .next()
                                .map(|s| s.to_string());
                            for tok in after.split(',') {
                                let t = tok.trim();
                                if info.audio_sample_rate.is_none() && t.ends_with(" Hz") {
                                    if let Some(sr) = t.strip_suffix(" Hz") {
                                        info.audio_sample_rate = Some(sr.trim().to_string());
                                    }
                                }
                            }
                        }
                    } else if trimmed.contains("Subtitle: ") {
                        info.has_subtitles = true;
                    }
                }
            }
        }
        return Ok(info);
    }

    let mut cmd = Command::new(&ffprobe.path);
    cmd.args([
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        path,
    ]);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x08000000);
    }
    let Ok(out) = cmd.output().await else {
        return Ok(info);
    };
    if !out.status.success() {
        return Ok(info);
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
        return Ok(info);
    };

    if let Some(fmt) = val.get("format") {
        info.duration_sec = fmt
            .get("duration")
            .and_then(|d| d.as_str())
            .and_then(|s| s.parse::<f64>().ok());
        info.format_name = fmt
            .get("format_name")
            .and_then(|f| f.as_str())
            .map(|s| s.to_string());
    }

    if let Some(streams) = val.get("streams").and_then(|s| s.as_array()) {
        for st in streams {
            let codec_type = st.get("codec_type").and_then(|t| t.as_str()).unwrap_or("");
            match codec_type {
                "video" if info.video_codec.is_none() => {
                    info.video_codec = st
                        .get("codec_name")
                        .and_then(|c| c.as_str())
                        .map(|s| s.to_string());
                    info.width = st.get("width").and_then(|v| v.as_u64()).map(|v| v as u32);
                    info.height = st.get("height").and_then(|v| v.as_u64()).map(|v| v as u32);
                    info.pix_fmt = st
                        .get("pix_fmt")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    if let Some(rate) = st.get("avg_frame_rate").and_then(|v| v.as_str()) {
                        if let Some((num, den)) = rate.split_once('/') {
                            if let (Ok(n), Ok(d)) = (num.parse::<f64>(), den.parse::<f64>()) {
                                if d > 0.0 && n > 0.0 {
                                    info.fps = Some(format!("{:.2}", n / d));
                                }
                            }
                        }
                    }
                }
                "audio" if info.audio_codec.is_none() => {
                    info.audio_codec = st
                        .get("codec_name")
                        .and_then(|c| c.as_str())
                        .map(|s| s.to_string());
                    info.audio_sample_rate = st
                        .get("sample_rate")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    info.audio_channels = st
                        .get("channels")
                        .and_then(|v| v.as_u64())
                        .map(|v| v as u32);
                }
                "subtitle" => {
                    info.has_subtitles = true;
                }
                _ => {}
            }
        }
    }

    Ok(info)
}

/// 简单的 shell 参数拆分（支持双引号/单引号），用于用户附加自定义参数
fn split_extra_args(raw: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;

    for ch in raw.chars() {
        match quote {
            Some(q) if ch == q => quote = None,
            Some(_) => current.push(ch),
            None if ch == '"' || ch == '\'' => quote = Some(ch),
            None if ch.is_whitespace() => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            None => current.push(ch),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

fn check_compatibility_warnings(params: &MediaParams) -> Vec<String> {
    let mut warnings = Vec::new();
    let c = params.container.to_lowercase();
    let v = params.video_codec.as_str();
    let a = params.audio_codec.as_str();

    if v.starts_with("dnxhr_") && c != "mov" && c != "mxf" {
        warnings.push("DNxHR 视频编码建议使用 .mov 或 .mxf 容器".into());
    }
    if c == "mov" && a == "flac" {
        warnings.push("FFmpeg 的 .mov 容器不支持封装 FLAC 音轨：请改用 PCM 16-bit / MP3 音频，或将容器改为 .mkv".into());
    }
    if c == "mp4" && (a == "pcm_s16le" || a == "pcm_s24le") {
        warnings.push("MP4 容器通常不兼容 PCM 音轨，建议改用 .mov / .mkv 容器或改用 AAC/FLAC 音频".into());
    }
    if c == "webm" && !matches!(v, "libvpx-vp9" | "libsvtav1" | "av1_vaapi" | "av1_nvenc" | "vp9_vaapi" | "none" | "copy") {
        warnings.push("WebM 容器仅推荐搭配 VP9 / AV1 视频与 Opus / Vorbis 音频".into());
    }
    if a == "aac" && (v.starts_with("dnxhr_") || c == "mov") {
        warnings.push("注意：Linux 免费版达芬奇不支持 AAC 音频解码，导入达芬奇请改选 FLAC 或 PCM".into());
    }
    warnings
}

fn build_scale_filter(resolution: Option<&str>) -> Option<String> {
    let res = resolution?.trim();
    if res.is_empty() || res == "original" {
        return None;
    }
    if let Some(w) = res.strip_prefix("scale_w:") {
        return Some(format!("scale={w}:-2"));
    }
    if let Some(h) = res.strip_prefix("scale_h:") {
        return Some(format!("scale=-2:{h}"));
    }
    if let Some((w, h)) = res.split_once('x') {
        if !w.is_empty() && !h.is_empty() {
            return Some(format!("scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2"));
        }
    }
    None
}

/// 构建确定的 FFmpeg 参数列表（预览与实际执行共用同一套逻辑）
pub fn build_ffmpeg_args(input: &Path, output: &Path, params: &MediaParams) -> Vec<String> {
    let mut args = vec![
        "-nostdin".to_string(),
        "-hide_banner".to_string(),
        "-y".to_string(),
    ];

    let c = params.container.to_lowercase();
    let v = params.video_codec.as_str();
    let a = params.audio_codec.as_str();

    // 字幕格式直接转换（SRT <-> ASS <-> VTT）
    if matches!(c.as_str(), "srt" | "ass" | "vtt") {
        args.push("-i".into());
        args.push(input.to_string_lossy().to_string());
        if let Some(extra) = params.extra_args.as_deref().map(str::trim) {
            if !extra.is_empty() {
                args.extend(split_extra_args(extra));
            }
        }
        args.push(output.to_string_lossy().to_string());
        return args;
    }

    // VAAPI 硬件编码需要先挂载渲染节点
    let is_vaapi = v.ends_with("_vaapi");
    if is_vaapi {
        args.push("-vaapi_device".into());
        args.push("/dev/dri/renderD128".into());
    }

    args.push("-i".into());
    args.push(input.to_string_lossy().to_string());

    // 音频专用容器自动跳过视频流
    let audio_only_container = matches!(c.as_str(), "wav" | "flac" | "mp3" | "ogg" | "opus" | "m4a");
    let effective_v = if audio_only_container { "none" } else { v };

    // === 视频部分 ===
    if effective_v == "none" {
        args.push("-vn".into());
    } else if effective_v == "copy" {
        args.push("-c:v".into());
        args.push("copy".into());
    } else if effective_v == "gif" || c == "gif" {
        // 高画质调色板 GIF 滤镜链
        let mut vf_parts = Vec::new();
        let fps = params
            .fps
            .as_deref()
            .filter(|s| !s.is_empty() && *s != "original")
            .unwrap_or("15");
        vf_parts.push(format!("fps={fps}"));
        if let Some(scale) = build_scale_filter(params.resolution.as_deref()) {
            vf_parts.push(scale);
        } else {
            vf_parts.push("scale=720:-1:flags=lanczos".into());
        }
        let chain = format!(
            "{},split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3",
            vf_parts.join(",")
        );
        args.push("-vf".into());
        args.push(chain);
        args.push("-loop".into());
        args.push("0".into());
    } else {
        let mut vf_filters = Vec::new();
        if let Some(scale) = build_scale_filter(params.resolution.as_deref()) {
            vf_filters.push(scale);
        }
        if is_vaapi {
            vf_filters.push("format=nv12,hwupload".into());
        }
        if !vf_filters.is_empty() {
            args.push("-vf".into());
            args.push(vf_filters.join(","));
        }

        if let Some(fps) = params.fps.as_deref().map(str::trim) {
            if !fps.is_empty() && fps != "original" {
                args.push("-r".into());
                args.push(fps.to_string());
            }
        }

        match effective_v {
            "dnxhr_lb" | "dnxhr_sq" | "dnxhr_hq" | "dnxhr_hqx" => {
                args.extend(["-c:v".into(), "dnxhd".into(), "-profile:v".into(), effective_v.into()]);
                let pf = params
                    .pix_fmt
                    .as_deref()
                    .filter(|s| !s.is_empty() && *s != "auto")
                    .unwrap_or(if effective_v == "dnxhr_hqx" {
                        "yuv422p10le"
                    } else {
                        "yuv422p"
                    });
                args.extend(["-pix_fmt".into(), pf.into()]);
            }
            "libsvtav1" => {
                args.extend(["-c:v".into(), "libsvtav1".into()]);
                let crf = params.crf.unwrap_or(28);
                args.extend(["-crf".into(), crf.to_string()]);
                let preset = params
                    .speed_preset
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("6");
                args.extend(["-preset".into(), preset.into()]);
                if let Some(pf) = params.pix_fmt.as_deref().filter(|s| !s.is_empty() && *s != "auto") {
                    args.extend(["-pix_fmt".into(), pf.into()]);
                }
            }
            "libvpx-vp9" => {
                args.extend(["-c:v".into(), "libvpx-vp9".into()]);
                let crf = params.crf.unwrap_or(30);
                args.extend(["-crf".into(), crf.to_string(), "-b:v".into(), "0".into()]);
                args.extend(["-row-mt".into(), "1".into()]);
                let cpu_used = params
                    .speed_preset
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("2");
                args.extend(["-cpu-used".into(), cpu_used.into()]);
                if let Some(pf) = params.pix_fmt.as_deref().filter(|s| !s.is_empty() && *s != "auto") {
                    args.extend(["-pix_fmt".into(), pf.into()]);
                }
            }
            "mpeg4" => {
                args.extend(["-c:v".into(), "mpeg4".into()]);
                let q = params.qscale.unwrap_or(3).clamp(1, 31);
                args.extend(["-q:v".into(), q.to_string()]);
                args.extend(["-vtag".into(), "mp4v".into()]);
            }
            "libx264" | "libx265" => {
                args.extend(["-c:v".into(), effective_v.into()]);
                if let Some(br) = params.video_bitrate.as_deref().filter(|s| !s.trim().is_empty()) {
                    args.extend(["-b:v".into(), br.trim().into()]);
                } else {
                    let crf = params.crf.unwrap_or(if effective_v == "libx265" { 25 } else { 22 });
                    args.extend(["-crf".into(), crf.to_string()]);
                }
                let preset = params
                    .speed_preset
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("medium");
                args.extend(["-preset".into(), preset.into()]);
                let pf = params
                    .pix_fmt
                    .as_deref()
                    .filter(|s| !s.is_empty() && *s != "auto")
                    .unwrap_or("yuv420p");
                args.extend(["-pix_fmt".into(), pf.into()]);
            }
            "libwebp" => {
                args.extend(["-c:v".into(), "libwebp".into(), "-loop".into(), "0".into()]);
                let q = params.crf.map(|c| 100u8.saturating_sub(c)).unwrap_or(75);
                args.extend(["-quality".into(), q.to_string()]);
            }
            enc if enc.ends_with("_nvenc") => {
                args.extend(["-c:v".into(), enc.into()]);
                let cq = params.crf.unwrap_or(24);
                args.extend(["-rc".into(), "vbr".into(), "-cq".into(), cq.to_string()]);
                args.extend(["-preset".into(), "p4".into()]);
            }
            enc if enc.ends_with("_vaapi") => {
                args.extend(["-c:v".into(), enc.into()]);
                let qp = params.crf.unwrap_or(24);
                args.extend(["-qp".into(), qp.to_string()]);
            }
            other => {
                args.extend(["-c:v".into(), other.into()]);
                if let Some(br) = params.video_bitrate.as_deref().filter(|s| !s.trim().is_empty()) {
                    args.extend(["-b:v".into(), br.trim().into()]);
                }
            }
        }
    }

    // === 音频部分 ===
    if c == "gif" || effective_v == "gif" || a == "none" {
        args.push("-an".into());
    } else if a == "copy" {
        args.extend(["-c:a".into(), "copy".into()]);
    } else {
        args.extend(["-c:a".into(), a.into()]);
        if !matches!(a, "pcm_s16le" | "pcm_s24le" | "flac") {
            if let Some(abr) = params.audio_bitrate.as_deref().filter(|s| !s.trim().is_empty()) {
                args.extend(["-b:a".into(), abr.trim().into()]);
            }
        }
        if let Some(sr) = params.audio_sample_rate.filter(|&v| v > 0) {
            args.extend(["-ar".into(), sr.to_string()]);
        }
        if let Some(ch) = params.audio_channels.filter(|&v| v > 0) {
            args.extend(["-ac".into(), ch.to_string()]);
        }
    }

    if c == "mp4" {
        args.extend(["-movflags".into(), "+faststart".into()]);
    }

    if let Some(extra) = params.extra_args.as_deref().map(str::trim) {
        if !extra.is_empty() {
            args.extend(split_extra_args(extra));
        }
    }

    args.push(output.to_string_lossy().to_string());
    args
}

fn quote_shell_arg(s: &str) -> String {
    if s.chars().any(|c| c.is_whitespace() || c == '"' || c == '\'') {
        format!("\"{}\"", s.replace('"', "\\\""))
    } else {
        s.to_string()
    }
}

pub fn preview_command(input: Option<&str>, params: &MediaParams, is_batch: bool) -> CommandPreview {
    let sample_in = input
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("input.mp4"));

    let stem = sample_in
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("input");
    let out_dir = match params.output_dir.as_deref().map(str::trim) {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => {
            let parent = sample_in
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or_else(|| Path::new("."));
            if is_batch {
                parent.join("FCoutput")
            } else {
                parent.to_path_buf()
            }
        }
    };
    let mut sample_out = out_dir.join(format!("{stem}.{}", params.container.to_lowercase()));
    if sample_out == sample_in {
        sample_out = out_dir.join(format!("{stem}_fc.{}", params.container.to_lowercase()));
    }
    let args = build_ffmpeg_args(&sample_in, &sample_out, params);
    let command_line = format!(
        "ffmpeg {}",
        args.iter()
            .map(|a| quote_shell_arg(a))
            .collect::<Vec<_>>()
            .join(" ")
    );
    let warnings = check_compatibility_warnings(params);

    CommandPreview {
        command_line,
        args,
        output_path: sample_out.to_string_lossy().to_string(),
        warnings,
    }
}

pub async fn cancel_job(manager: &JobManager, job_id: &str) -> Result<(), String> {
    let mut map = manager.active.lock().await;
    if let Some(job) = map.get_mut(job_id) {
        job.cancelled = true;
        if let Some(pid) = job.child_pid {
            #[cfg(unix)]
            {
                let _ = std::process::Command::new("kill")
                    .args(["-TERM", &pid.to_string()])
                    .status();
            }
            #[cfg(windows)]
            {
                let _ = std::process::Command::new("taskkill")
                    .args(["/PID", &pid.to_string(), "/F"])
                    .status();
            }
        }
    }
    Ok(())
}

pub async fn convert_media_batch(
    app: AppHandle,
    manager: Arc<JobManager>,
    job_id: String,
    files: Vec<String>,
    params: MediaParams,
) -> Result<Vec<BatchFileResult>, String> {
    let ffmpeg = resolve_binary(&app, "ffmpeg");
    if ffmpeg.path.is_empty() {
        return Err("未找到可用的 FFmpeg 可执行文件，请运行 `pnpm fetch-binaries` 或安装系统 FFmpeg".into());
    }

    {
        let mut map = manager.active.lock().await;
        map.insert(
            job_id.clone(),
            ActiveJob {
                cancelled: false,
                child_pid: None,
            },
        );
    }

    let total = files.len();
    let is_batch = total > 1;
    let ext = params.container.to_lowercase();
    let mut results = Vec::with_capacity(total);

    for (idx, file) in files.into_iter().enumerate() {
        // 检查取消标志
        if manager
            .active
            .lock()
            .await
            .get(&job_id)
            .map(|j| j.cancelled)
            .unwrap_or(false)
        {
            results.push(BatchFileResult {
                input: file,
                output: None,
                status: "cancelled".into(),
                message: Some("用户已取消任务".into()),
            });
            continue;
        }

        let src = PathBuf::from(&file);
        let dst = match resolve_output_path(&src, &ext, &params.output_dir, &params.overwrite_mode, is_batch)
        {
            Ok(Some(p)) => p,
            Ok(None) => {
                let _ = app.emit(
                    "fluxconv://media-progress",
                    MediaProgressEvent {
                        job_id: job_id.clone(),
                        file_index: idx,
                        total_files: total,
                        current_file: file.clone(),
                        output_file: String::new(),
                        file_percent: 100.0,
                        overall_percent: ((idx + 1) as f64 / total.max(1) as f64) * 100.0,
                        speed: None,
                        out_time_sec: 0.0,
                        status: "skipped".into(),
                        message: Some("目标文件已存在，已跳过".into()),
                    },
                );
                results.push(BatchFileResult {
                    input: file,
                    output: None,
                    status: "skipped".into(),
                    message: Some("目标文件已存在，已跳过".into()),
                });
                continue;
            }
            Err(e) => {
                results.push(BatchFileResult {
                    input: file,
                    output: None,
                    status: "error".into(),
                    message: Some(e),
                });
                continue;
            }
        };

        let duration_sec = probe_media(&app, &file)
            .await
            .ok()
            .and_then(|i| i.duration_sec)
            .unwrap_or(0.0);

        let mut args = build_ffmpeg_args(&src, &dst, &params);
        // 在 -i 之前注入机器可读进度输出
        args.insert(0, "pipe:1".into());
        args.insert(0, "-progress".into());
        args.insert(0, "-nostats".into());
        args.insert(0, "error".into());
        args.insert(0, "-loglevel".into());

        let mut cmd = Command::new(&ffmpeg.path);
        cmd.args(&args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(target_os = "windows")]
        {
            cmd.creation_flags(0x08000000);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                results.push(BatchFileResult {
                    input: file,
                    output: None,
                    status: "error".into(),
                    message: Some(format!("启动 FFmpeg 失败: {e}")),
                });
                continue;
            }
        };

        if let Some(pid) = child.id() {
            if let Some(job) = manager.active.lock().await.get_mut(&job_id) {
                job.child_pid = Some(pid);
            }
        }

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        // 后台收集 stderr 以便报错时给出真实 FFmpeg 错误原因
        let stderr_handle = tokio::spawn(async move {
            let mut buf = String::new();
            if let Some(err_stream) = stderr {
                let mut reader = BufReader::new(err_stream);
                let mut line = String::new();
                while let Ok(n) = reader.read_line(&mut line).await {
                    if n == 0 {
                        break;
                    }
                    buf.push_str(&line);
                    line.clear();
                }
            }
            buf
        });

        let mut current_speed: Option<String> = None;
        let mut current_sec: f64 = 0.0;
        let dst_str = dst.to_string_lossy().to_string();

        if let Some(out_stream) = stdout {
            let mut reader = BufReader::new(out_stream);
            let mut line = String::new();
            while let Ok(n) = reader.read_line(&mut line).await {
                if n == 0 {
                    break;
                }
                let trimmed = line.trim();
                if let Some(val) = trimmed.strip_prefix("out_time_us=") {
                    if let Ok(us) = val.parse::<f64>() {
                        current_sec = (us / 1_000_000.0).max(0.0);
                    }
                } else if let Some(val) = trimmed.strip_prefix("speed=") {
                    current_speed = Some(val.trim().to_string());
                } else if trimmed == "progress=continue" || trimmed == "progress=end" {
                    let file_pct = if duration_sec > 0.05 {
                        ((current_sec / duration_sec) * 100.0).clamp(0.0, 99.9)
                    } else if trimmed == "progress=end" {
                        100.0
                    } else {
                        0.0
                    };
                    let overall_pct =
                        ((idx as f64 + file_pct / 100.0) / total.max(1) as f64) * 100.0;
                    let _ = app.emit(
                        "fluxconv://media-progress",
                        MediaProgressEvent {
                            job_id: job_id.clone(),
                            file_index: idx,
                            total_files: total,
                            current_file: file.clone(),
                            output_file: dst_str.clone(),
                            file_percent: file_pct,
                            overall_percent: overall_pct,
                            speed: current_speed.clone(),
                            out_time_sec: current_sec,
                            status: "running".into(),
                            message: None,
                        },
                    );
                }
                line.clear();
            }
        }

        let status = child.wait().await;
        let err_msg = stderr_handle.await.unwrap_or_default();

        let was_cancelled = manager
            .active
            .lock()
            .await
            .get(&job_id)
            .map(|j| j.cancelled)
            .unwrap_or(false);

        if was_cancelled {
            let _ = fs::remove_file(&dst);
            let _ = app.emit(
                "fluxconv://media-progress",
                MediaProgressEvent {
                    job_id: job_id.clone(),
                    file_index: idx,
                    total_files: total,
                    current_file: file.clone(),
                    output_file: dst_str,
                    file_percent: 0.0,
                    overall_percent: (idx as f64 / total.max(1) as f64) * 100.0,
                    speed: None,
                    out_time_sec: current_sec,
                    status: "cancelled".into(),
                    message: Some("任务已取消，已清理未完成文件".into()),
                },
            );
            results.push(BatchFileResult {
                input: file,
                output: None,
                status: "cancelled".into(),
                message: Some("任务已取消".into()),
            });
            continue;
        }

        match status {
            Ok(s) if s.success() => {
                let _ = app.emit(
                    "fluxconv://media-progress",
                    MediaProgressEvent {
                        job_id: job_id.clone(),
                        file_index: idx,
                        total_files: total,
                        current_file: file.clone(),
                        output_file: dst_str.clone(),
                        file_percent: 100.0,
                        overall_percent: ((idx + 1) as f64 / total.max(1) as f64) * 100.0,
                        speed: current_speed,
                        out_time_sec: duration_sec.max(current_sec),
                        status: "done".into(),
                        message: None,
                    },
                );
                results.push(BatchFileResult {
                    input: file,
                    output: Some(dst_str),
                    status: "done".into(),
                    message: None,
                });
            }
            _ => {
                let _ = fs::remove_file(&dst);
                let clean_err = err_msg.trim().to_string();
                let msg = if clean_err.is_empty() {
                    "FFmpeg 转换失败（请检查编码器与容器兼容性）".to_string()
                } else {
                    clean_err
                };
                let _ = app.emit(
                    "fluxconv://media-progress",
                    MediaProgressEvent {
                        job_id: job_id.clone(),
                        file_index: idx,
                        total_files: total,
                        current_file: file.clone(),
                        output_file: dst_str,
                        file_percent: 0.0,
                        overall_percent: ((idx + 1) as f64 / total.max(1) as f64) * 100.0,
                        speed: None,
                        out_time_sec: current_sec,
                        status: "error".into(),
                        message: Some(msg.clone()),
                    },
                );
                results.push(BatchFileResult {
                    input: file,
                    output: None,
                    status: "error".into(),
                    message: Some(msg),
                });
            }
        }
    }

    manager.active.lock().await.remove(&job_id);
    Ok(results)
}
