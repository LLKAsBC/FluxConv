use crate::engine::resolve_binary;
use crate::text_conv::{resolve_output_path, BatchFileResult};
use image::codecs::avif::AvifEncoder;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::webp::WebPEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageEncoder, ImageFormat};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageConvertOptions {
    pub target_format: String, // "png" | "jpg" | "webp" | "avif" | "bmp" | "tiff" | "ico" | "gif"
    pub quality: u8,           // 1..=100
    pub resize_mode: String,   // "original" | "width" | "height" | "fit" | "exact" | "percent"
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub percent: Option<u32>,
    pub svg_scale: Option<f32>,
    pub overwrite_mode: String, // "skip" | "overwrite" | "rename"
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SimpleProgressEvent {
    pub module: String,
    pub job_id: String,
    pub file_index: usize,
    pub total_files: usize,
    pub current_file: String,
    pub percent: f64,
    pub status: String,
}

fn load_svg_image(path: &Path, scale: f32) -> Result<DynamicImage, String> {
    let data = fs::read(path).map_err(|e| format!("读取 SVG 失败: {e}"))?;
    let mut opt = resvg::usvg::Options::default();
    if let Some(parent) = path.parent() {
        opt.resources_dir = Some(parent.to_path_buf());
    }
    let tree =
        resvg::usvg::Tree::from_data(&data, &opt).map_err(|e| format!("解析 SVG 失败: {e}"))?;
    let size = tree.size();
    let scale = scale.clamp(0.1, 16.0);
    let target_w = ((size.width() * scale).round() as u32).max(1);
    let target_h = ((size.height() * scale).round() as u32).max(1);

    let mut pixmap = resvg::tiny_skia::Pixmap::new(target_w, target_h)
        .ok_or_else(|| "创建 SVG 渲染画布失败（尺寸过大）".to_string())?;
    let transform = resvg::tiny_skia::Transform::from_scale(scale, scale);
    resvg::render(&tree, transform, &mut pixmap.as_mut());

    // tiny_skia 使用预乘 alpha (premultiplied RGBA)，转为标准 straight RGBA
    let mut rgba = pixmap.data().to_vec();
    for px in rgba.chunks_exact_mut(4) {
        let a = px[3];
        if a > 0 && a < 255 {
            let af = a as f32 / 255.0;
            px[0] = ((px[0] as f32 / af).min(255.0)) as u8;
            px[1] = ((px[1] as f32 / af).min(255.0)) as u8;
            px[2] = ((px[2] as f32 / af).min(255.0)) as u8;
        }
    }

    let img_buf = image::RgbaImage::from_raw(target_w, target_h, rgba)
        .ok_or_else(|| "转换 SVG 像素缓冲失败".to_string())?;
    Ok(DynamicImage::ImageRgba8(img_buf))
}

/// 当输入为 image crate 未内置解码的格式（如 .avif / .heic）时，借内置 FFmpeg 解码为 PNG 缓冲
fn load_via_ffmpeg(app: &AppHandle, path: &Path) -> Result<DynamicImage, String> {
    let ffmpeg = resolve_binary(app, "ffmpeg");
    if ffmpeg.path.is_empty() {
        return Err("需要 FFmpeg 才能解码该图片格式，但未检测到 FFmpeg".into());
    }
    let mut cmd = Command::new(&ffmpeg.path);
    cmd.args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(path)
        .args(["-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd.output().map_err(|e| format!("调用 FFmpeg 解码图片失败: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("FFmpeg 解码图片失败: {}", err.trim()));
    }
    image::load_from_memory_with_format(&out.stdout, ImageFormat::Png)
        .map_err(|e| format!("解析解码后的 PNG 数据失败: {e}"))
}

pub fn load_any_image(app: &AppHandle, path: &Path, svg_scale: f32) -> Result<DynamicImage, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ext == "svg" {
        return load_svg_image(path, svg_scale);
    }
    match image::open(path) {
        Ok(img) => Ok(img),
        Err(first_err) => load_via_ffmpeg(app, path)
            .map_err(|_| format!("打开图片失败: {first_err}")),
    }
}

fn apply_resize(img: DynamicImage, opts: &ImageConvertOptions) -> DynamicImage {
    let (ow, oh) = img.dimensions();
    match opts.resize_mode.as_str() {
        "width" => {
            if let Some(w) = opts.width.filter(|&v| v > 0) {
                let h = ((oh as f64) * (w as f64 / ow as f64)).round().max(1.0) as u32;
                img.resize_exact(w, h, FilterType::Lanczos3)
            } else {
                img
            }
        }
        "height" => {
            if let Some(h) = opts.height.filter(|&v| v > 0) {
                let w = ((ow as f64) * (h as f64 / oh as f64)).round().max(1.0) as u32;
                img.resize_exact(w, h, FilterType::Lanczos3)
            } else {
                img
            }
        }
        "fit" => {
            let w = opts.width.unwrap_or(ow).max(1);
            let h = opts.height.unwrap_or(oh).max(1);
            img.resize(w, h, FilterType::Lanczos3)
        }
        "exact" => {
            let w = opts.width.unwrap_or(ow).max(1);
            let h = opts.height.unwrap_or(oh).max(1);
            img.resize_exact(w, h, FilterType::Lanczos3)
        }
        "percent" => {
            let p = opts.percent.unwrap_or(100).clamp(5, 400) as f64 / 100.0;
            let w = ((ow as f64) * p).round().max(1.0) as u32;
            let h = ((oh as f64) * p).round().max(1.0) as u32;
            img.resize_exact(w, h, FilterType::Lanczos3)
        }
        _ => img,
    }
}

/// 将图片保存为目标格式（JPG/PNG/WebP/AVIF/BMP/TIFF/ICO/GIF）
pub fn save_encoded_image(
    app: &AppHandle,
    img: &DynamicImage,
    dst: &Path,
    format: &str,
    quality: u8,
) -> Result<(), String> {
    let q = quality.clamp(1, 100);
    match format {
        "jpg" | "jpeg" => {
            let rgb = img.to_rgb8();
            let file = File::create(dst).map_err(|e| format!("创建目标文件失败: {e}"))?;
            let mut writer = BufWriter::new(file);
            let mut enc = JpegEncoder::new_with_quality(&mut writer, q);
            enc.encode_image(&rgb)
                .map_err(|e| format!("编码 JPEG 失败: {e}"))
        }
        "png" => img
            .save_with_format(dst, ImageFormat::Png)
            .map_err(|e| format!("编码 PNG 失败: {e}")),
        "bmp" => img
            .to_rgb8()
            .save_with_format(dst, ImageFormat::Bmp)
            .map_err(|e| format!("编码 BMP 失败: {e}")),
        "tiff" | "tif" => img
            .save_with_format(dst, ImageFormat::Tiff)
            .map_err(|e| format!("编码 TIFF 失败: {e}")),
        "gif" => img
            .save_with_format(dst, ImageFormat::Gif)
            .map_err(|e| format!("编码 GIF 失败: {e}")),
        "ico" => {
            // ICO 规范最大支持 256x256
            let (w, h) = img.dimensions();
            let resized = if w > 256 || h > 256 {
                img.resize(256, 256, FilterType::Lanczos3)
            } else {
                img.clone()
            };
            resized
                .save_with_format(dst, ImageFormat::Ico)
                .map_err(|e| format!("编码 ICO 失败: {e}"))
        }
        "avif" => {
            let rgba = img.to_rgba8();
            let file = File::create(dst).map_err(|e| format!("创建 AVIF 文件失败: {e}"))?;
            let writer = BufWriter::new(file);
            let enc = AvifEncoder::new_with_speed_quality(writer, 6, q);
            enc.write_image(
                rgba.as_raw(),
                rgba.width(),
                rgba.height(),
                image::ExtendedColorType::Rgba8,
            )
            .map_err(|e| format!("编码 AVIF 失败: {e}"))
        }
        "webp" => {
            // quality < 100 且有 FFmpeg 时用 libwebp 做真正的有损压缩；否则用纯 Rust 无损 WebP
            if q < 100 {
                let ffmpeg = resolve_binary(app, "ffmpeg");
                if !ffmpeg.path.is_empty() {
                    let mut png_bytes = Vec::new();
                    let mut cursor = std::io::Cursor::new(&mut png_bytes);
                    if img.write_to(&mut cursor, ImageFormat::Png).is_ok() {
                        let mut cmd = Command::new(&ffmpeg.path);
                        cmd.args([
                            "-hide_banner",
                            "-loglevel",
                            "error",
                            "-y",
                            "-f",
                            "image2pipe",
                            "-vcodec",
                            "png",
                            "-i",
                            "-",
                            "-c:v",
                            "libwebp",
                            "-quality",
                            &q.to_string(),
                        ])
                        .arg(dst)
                        .stdin(std::process::Stdio::piped())
                        .stderr(std::process::Stdio::piped());
                        #[cfg(target_os = "windows")]
                        {
                            use std::os::windows::process::CommandExt;
                            cmd.creation_flags(0x08000000);
                        }
                        if let Ok(mut child) = cmd.spawn() {
                            if let Some(mut stdin) = child.stdin.take() {
                                use std::io::Write;
                                let _ = stdin.write_all(&png_bytes);
                            }
                            if let Ok(out) = child.wait_with_output() {
                                if out.status.success() {
                                    return Ok(());
                                }
                            }
                        }
                    }
                }
            }
            let rgba = img.to_rgba8();
            let file = File::create(dst).map_err(|e| format!("创建 WebP 文件失败: {e}"))?;
            let writer = BufWriter::new(file);
            let enc = WebPEncoder::new_lossless(writer);
            enc.encode(
                rgba.as_raw(),
                rgba.width(),
                rgba.height(),
                image::ExtendedColorType::Rgba8,
            )
            .map_err(|e| format!("编码 WebP 失败: {e}"))
        }
        other => Err(format!("不支持的图片输出格式: {other}")),
    }
}

pub fn convert_images_batch(
    app: &AppHandle,
    job_id: &str,
    files: Vec<String>,
    options: ImageConvertOptions,
) -> Vec<BatchFileResult> {
    let total = files.len();
    let is_batch = total > 1;
    let fmt = options.target_format.to_lowercase();
    let ext = if fmt == "jpeg" { "jpg" } else { fmt.as_str() };
    let svg_scale = options.svg_scale.unwrap_or(2.0);
    let mut results = Vec::with_capacity(total);

    for (idx, file) in files.into_iter().enumerate() {
        let src = PathBuf::from(&file);
        let _ = app.emit(
            "fluxconv://simple-progress",
            SimpleProgressEvent {
                module: "image".into(),
                job_id: job_id.to_string(),
                file_index: idx,
                total_files: total,
                current_file: file.clone(),
                percent: if total > 0 {
                    (idx as f64 / total as f64) * 100.0
                } else {
                    0.0
                },
                status: "running".into(),
            },
        );

        let dst = match resolve_output_path(&src, ext, &options.output_dir, &options.overwrite_mode, is_batch)
        {
            Ok(Some(p)) => p,
            Ok(None) => {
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

        match load_any_image(app, &src, svg_scale) {
            Ok(img) => {
                let processed = apply_resize(img, &options);
                match save_encoded_image(app, &processed, &dst, &fmt, options.quality) {
                    Ok(_) => results.push(BatchFileResult {
                        input: file,
                        output: Some(dst.to_string_lossy().to_string()),
                        status: "done".into(),
                        message: None,
                    }),
                    Err(e) => results.push(BatchFileResult {
                        input: file,
                        output: None,
                        status: "error".into(),
                        message: Some(e),
                    }),
                }
            }
            Err(e) => results.push(BatchFileResult {
                input: file,
                output: None,
                status: "error".into(),
                message: Some(e),
            }),
        }
    }

    let _ = app.emit(
        "fluxconv://simple-progress",
        SimpleProgressEvent {
            module: "image".into(),
            job_id: job_id.to_string(),
            file_index: total,
            total_files: total,
            current_file: String::new(),
            percent: 100.0,
            status: "done".into(),
        },
    );

    results
}
