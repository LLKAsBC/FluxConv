mod engine;
mod ffmpeg;
mod image_conv;
mod pdf_conv;
mod presets;
mod text_conv;

use engine::EngineStatus;
use ffmpeg::{CommandPreview, JobManager, MediaInfo};
use image_conv::ImageConvertOptions;
use pdf_conv::{
    ImagesToPdfOptions, PdfMergeOptions, PdfOperationResult, PdfSplitOptions, PdfToImagesOptions,
};
use presets::{CustomPreset, MediaParams};
use std::sync::Arc;
use tauri::{AppHandle, State};
use text_conv::{BatchFileResult, TextConvertOptions};

pub struct AppState {
    pub jobs: Arc<JobManager>,
}

#[tauri::command]
fn get_engine_status(app: AppHandle) -> EngineStatus {
    engine::get_engine_status(&app)
}

#[tauri::command]
async fn probe_media(app: AppHandle, path: String) -> Result<MediaInfo, String> {
    ffmpeg::probe_media(&app, &path).await
}

#[tauri::command]
fn scan_media_folder(dir: String) -> Result<Vec<String>, String> {
    ffmpeg::scan_media_folder(&dir)
}

#[tauri::command]
fn preview_ffmpeg_command(input: Option<String>, params: MediaParams) -> CommandPreview {
    ffmpeg::preview_command(input.as_deref(), &params)
}

#[tauri::command]
async fn convert_media_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    job_id: String,
    files: Vec<String>,
    params: MediaParams,
) -> Result<Vec<BatchFileResult>, String> {
    ffmpeg::convert_media_batch(app, state.jobs.clone(), job_id, files, params).await
}

#[tauri::command]
async fn cancel_media_job(state: State<'_, AppState>, job_id: String) -> Result<(), String> {
    ffmpeg::cancel_job(&state.jobs, &job_id).await
}

#[tauri::command]
fn list_custom_presets(app: AppHandle) -> Result<Vec<CustomPreset>, String> {
    presets::list_presets(&app)
}

#[tauri::command]
fn save_custom_preset(app: AppHandle, preset: CustomPreset) -> Result<Vec<CustomPreset>, String> {
    presets::save_preset(&app, preset)
}

#[tauri::command]
fn delete_custom_preset(app: AppHandle, id: String) -> Result<Vec<CustomPreset>, String> {
    presets::delete_preset(&app, &id)
}

#[tauri::command]
fn export_presets_json(app: AppHandle) -> Result<String, String> {
    presets::export_presets_json(&app)
}

#[tauri::command]
fn import_presets_json(app: AppHandle, json: String) -> Result<Vec<CustomPreset>, String> {
    presets::import_presets_json(&app, &json)
}

#[tauri::command]
async fn convert_images_batch(
    app: AppHandle,
    job_id: String,
    files: Vec<String>,
    options: ImageConvertOptions,
) -> Result<Vec<BatchFileResult>, String> {
    tokio::task::spawn_blocking(move || image_conv::convert_images_batch(&app, &job_id, files, options))
        .await
        .map_err(|e| format!("图片转换线程异常: {e}"))
}

#[tauri::command]
async fn pdf_to_images(
    app: AppHandle,
    job_id: String,
    options: PdfToImagesOptions,
) -> Result<PdfOperationResult, String> {
    tokio::task::spawn_blocking(move || pdf_conv::pdf_to_images(&app, &job_id, options))
        .await
        .map_err(|e| format!("PDF 渲染线程异常: {e}"))?
}

#[tauri::command]
async fn images_to_pdf(
    app: AppHandle,
    options: ImagesToPdfOptions,
) -> Result<PdfOperationResult, String> {
    tokio::task::spawn_blocking(move || pdf_conv::images_to_pdf(&app, options))
        .await
        .map_err(|e| format!("合成 PDF 线程异常: {e}"))?
}

#[tauri::command]
async fn merge_pdfs(options: PdfMergeOptions) -> Result<PdfOperationResult, String> {
    tokio::task::spawn_blocking(move || pdf_conv::merge_pdfs(options))
        .await
        .map_err(|e| format!("合并 PDF 线程异常: {e}"))?
}

#[tauri::command]
async fn split_pdf(options: PdfSplitOptions) -> Result<PdfOperationResult, String> {
    tokio::task::spawn_blocking(move || pdf_conv::split_pdf(options))
        .await
        .map_err(|e| format!("拆分 PDF 线程异常: {e}"))?
}

#[tauri::command]
fn convert_text_string(
    input: String,
    options: TextConvertOptions,
) -> Result<String, String> {
    text_conv::convert_text_content(&input, &options, "FluxConv Document")
}

#[tauri::command]
async fn convert_text_files(
    files: Vec<String>,
    options: TextConvertOptions,
) -> Result<Vec<BatchFileResult>, String> {
    tokio::task::spawn_blocking(move || text_conv::convert_text_files(files, options))
        .await
        .map_err(|e| format!("文本转换线程异常: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            jobs: Arc::new(JobManager::default()),
        })
        .invoke_handler(tauri::generate_handler![
            get_engine_status,
            probe_media,
            scan_media_folder,
            preview_ffmpeg_command,
            convert_media_batch,
            cancel_media_job,
            list_custom_presets,
            save_custom_preset,
            delete_custom_preset,
            export_presets_json,
            import_presets_json,
            convert_images_batch,
            pdf_to_images,
            images_to_pdf,
            merge_pdfs,
            split_pdf,
            convert_text_string,
            convert_text_files,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FluxConv");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_workspace(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fluxconv_test_{}_{}", name, uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_text_and_data_conversions() {
        let md_opts = TextConvertOptions {
            from_format: "markdown".into(),
            to_format: "html".into(),
            pretty: true,
            standalone_html: false,
            overwrite_mode: "overwrite".into(),
            output_dir: None,
        };
        let html = text_conv::convert_text_content("# Hello\n\n- **Rust**\n", &md_opts, "Test").unwrap();
        assert!(html.contains("<h1>Hello</h1>"));
        assert!(html.contains("<strong>Rust</strong>"));

        let back_opts = TextConvertOptions {
            from_format: "html".into(),
            to_format: "markdown".into(),
            ..md_opts.clone()
        };
        let md_back = text_conv::convert_text_content(&html, &back_opts, "Test").unwrap();
        assert!(md_back.contains("Hello"));

        let json_in = r#"[{"name":"FluxConv","size":12},{"name":"FFmpeg","size":91}]"#;
        let to_yaml = TextConvertOptions {
            from_format: "json".into(),
            to_format: "yaml".into(),
            ..md_opts.clone()
        };
        let yaml = text_conv::convert_text_content(json_in, &to_yaml, "Test").unwrap();
        assert!(yaml.contains("FluxConv"));

        let to_csv = TextConvertOptions {
            from_format: "yaml".into(),
            to_format: "csv".into(),
            ..md_opts.clone()
        };
        let csv_out = text_conv::convert_text_content(&yaml, &to_csv, "Test").unwrap();
        assert!(csv_out.contains("name,size"));
        assert!(csv_out.contains("FluxConv,12"));

        let to_toml = TextConvertOptions {
            from_format: "csv".into(),
            to_format: "toml".into(),
            ..md_opts
        };
        let toml_out = text_conv::convert_text_content(&csv_out, &to_toml, "Test").unwrap();
        assert!(toml_out.contains("[[items]]"));
    }

    #[test]
    fn test_ffmpeg_command_builder_and_real_bundled_transcode() {
        let dir = temp_workspace("ffmpeg");
        let ffmpeg_bin = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries/ffmpeg-x86_64-unknown-linux-gnu");
        assert!(ffmpeg_bin.is_file(), "bundled linux ffmpeg should exist");

        // 1. 生成 1 秒测试 H.264 + AAC mp4
        let sample_mp4 = dir.join("sample.mp4");
        let gen = std::process::Command::new(&ffmpeg_bin)
            .args([
                "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "testsrc=duration=1:size=640x360:rate=24",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=1:sample_rate=48000",
                "-c:v", "libx264", "-pix_fmt", "yuv420p",
                "-c:a", "aac",
            ])
            .arg(&sample_mp4)
            .status()
            .unwrap();
        assert!(gen.success(), "failed generating test mp4");

        // 2. 用内置 DaVinci 轻量预设 (DNxHR LB + PCM 16-bit -> .mov) 构建命令并实测转码
        let dnx_params = MediaParams {
            container: "mov".into(),
            video_codec: "dnxhr_lb".into(),
            audio_codec: "pcm_s16le".into(),
            crf: None,
            video_bitrate: None,
            qscale: None,
            speed_preset: None,
            pix_fmt: Some("yuv422p".into()),
            resolution: Some("original".into()),
            fps: Some("original".into()),
            audio_bitrate: None,
            audio_sample_rate: Some(48000),
            audio_channels: None,
            extra_args: None,
            overwrite_mode: "overwrite".into(),
            output_dir: Some(dir.to_string_lossy().to_string()),
        };
        let out_mov = dir.join("davinci_lb.mov");
        let args = ffmpeg::build_ffmpeg_args(&sample_mp4, &out_mov, &dnx_params);
        let run_mov = std::process::Command::new(&ffmpeg_bin)
            .args(&args)
            .status()
            .unwrap();
        assert!(run_mov.success(), "DaVinci DNxHR LB + PCM transcode failed");
        assert!(out_mov.metadata().unwrap().len() > 1000);

        // 3. 测试达芬奇 AV1 + FLAC -> .mkv (极省空间方案)
        let av1_params = MediaParams {
            container: "mkv".into(),
            video_codec: "libsvtav1".into(),
            audio_codec: "flac".into(),
            crf: Some(32),
            speed_preset: Some("10".into()),
            pix_fmt: Some("yuv420p".into()),
            ..dnx_params.clone()
        };
        let out_mkv = dir.join("davinci_av1.mkv");
        let av1_args = ffmpeg::build_ffmpeg_args(&sample_mp4, &out_mkv, &av1_params);
        let run_mkv = std::process::Command::new(&ffmpeg_bin)
            .args(&av1_args)
            .status()
            .unwrap();
        assert!(run_mkv.success(), "DaVinci AV1 + FLAC transcode failed");
        assert!(out_mkv.metadata().unwrap().len() > 1000);

        // 4. 测试达芬奇 MPEG-4 + PCM -> .mov & 字幕 SRT -> ASS
        let mpeg4_params = MediaParams {
            container: "mov".into(),
            video_codec: "mpeg4".into(),
            audio_codec: "pcm_s16le".into(),
            qscale: Some(4),
            pix_fmt: Some("auto".into()),
            ..dnx_params.clone()
        };
        let out_mpeg4 = dir.join("davinci_mpeg4.mov");
        let mpeg4_args = ffmpeg::build_ffmpeg_args(&sample_mp4, &out_mpeg4, &mpeg4_params);
        let run_mpeg4 = std::process::Command::new(&ffmpeg_bin)
            .args(&mpeg4_args)
            .status()
            .unwrap();
        assert!(run_mpeg4.success(), "DaVinci MPEG-4 + PCM transcode failed");

        let sample_srt = dir.join("sub.srt");
        std::fs::write(&sample_srt, "1\n00:00:00,000 --> 00:00:01,000\nHello FluxConv\n").unwrap();
        let out_ass = dir.join("sub.ass");
        let sub_params = MediaParams {
            container: "ass".into(),
            video_codec: "none".into(),
            audio_codec: "none".into(),
            ..dnx_params
        };
        let sub_args = ffmpeg::build_ffmpeg_args(&sample_srt, &out_ass, &sub_params);
        let run_sub = std::process::Command::new(&ffmpeg_bin)
            .args(&sub_args)
            .status()
            .unwrap();
        assert!(run_sub.success(), "SRT -> ASS subtitle conversion failed");
        assert!(std::fs::read_to_string(&out_ass).unwrap().contains("Hello FluxConv"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_svg_pdf_merge_split_and_pdfium_render() {
        let dir = temp_workspace("pdf_img");

        // 1. 创建极简测试 SVG 并使用 resvg 渲染 + lopdf 生成多页 PDF
        let svg_path = dir.join("sample.svg");
        std::fs::write(
            &svg_path,
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#1e293b"/><rect x="20" y="20" width="160" height="80" fill="#22c55e"/></svg>"##,
        )
        .unwrap();

        let svg_bytes = std::fs::read(&svg_path).unwrap();
        let tree = resvg::usvg::Tree::from_data(&svg_bytes, &resvg::usvg::Options::default()).unwrap();
        let mut pixmap = resvg::tiny_skia::Pixmap::new(200, 120).unwrap();
        resvg::render(&tree, resvg::tiny_skia::Transform::identity(), &mut pixmap.as_mut());
        let png1 = dir.join("p1.png");
        let png2 = dir.join("p2.png");
        pixmap.save_png(&png1).unwrap();
        pixmap.save_png(&png2).unwrap();

        // 2. 用 lopdf 直接构建一个测试 PDF 再测 split & merge
        let pdf1 = dir.join("doc1.pdf");
        let pdf2 = dir.join("doc2.pdf");
        let build_minimal_pdf = |dst: &PathBuf| {
            use lopdf::{dictionary, Document, Object, Stream};
            let mut doc = Document::with_version("1.5");
            let pages_id = doc.new_object_id();
            let content_id = doc.add_object(Stream::new(dictionary! {}, b"0 1 0 rg 20 20 100 100 re f".to_vec()));
            let page_id = doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), 300.into(), 300.into()],
                "Contents" => content_id,
            });
            doc.objects.insert(
                pages_id,
                Object::Dictionary(dictionary! {
                    "Type" => "Pages",
                    "Kids" => vec![page_id.into()],
                    "Count" => 1,
                }),
            );
            let catalog_id = doc.add_object(dictionary! {
                "Type" => "Catalog",
                "Pages" => pages_id,
            });
            doc.trailer.set("Root", catalog_id);
            doc.save(dst).unwrap();
        };
        build_minimal_pdf(&pdf1);
        build_minimal_pdf(&pdf2);

        let merged_pdf = dir.join("merged.pdf");
        let merge_res = pdf_conv::merge_pdfs(PdfMergeOptions {
            inputs: vec![
                pdf1.to_string_lossy().to_string(),
                pdf2.to_string_lossy().to_string(),
            ],
            output_path: merged_pdf.to_string_lossy().to_string(),
        })
        .unwrap();
        assert_eq!(merge_res.page_count, 2);

        let split_res = pdf_conv::split_pdf(PdfSplitOptions {
            input_pdf: merged_pdf.to_string_lossy().to_string(),
            output_dir: Some(dir.join("split").to_string_lossy().to_string()),
            mode: "each_page".into(),
            page_range: None,
        })
        .unwrap();
        assert_eq!(split_res.outputs.len(), 2);

        // 3. 使用已下载的 libpdfium.so 真实渲染 PDF 页面为图片
        let pdfium_lib = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources/pdfium/libpdfium.so");
        assert!(pdfium_lib.is_file(), "bundled libpdfium.so should exist");
        let bindings = pdfium_render::prelude::Pdfium::bind_to_library(&pdfium_lib).unwrap();
        let pdfium = pdfium_render::prelude::Pdfium::new(bindings);
        let doc = pdfium.load_pdf_from_file(&merged_pdf, None).unwrap();
        assert_eq!(doc.pages().len(), 2);
        let img = doc
            .pages()
            .get(0)
            .unwrap()
            .render_with_config(&pdfium_render::prelude::PdfRenderConfig::new().set_target_width(300))
            .unwrap()
            .as_image();
        let rendered_png = dir.join("rendered_page1.png");
        img.save(&rendered_png).unwrap();
        assert!(rendered_png.metadata().unwrap().len() > 200);

        let _ = std::fs::remove_dir_all(&dir);
    }
}

