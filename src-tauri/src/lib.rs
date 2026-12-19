mod archive;
mod engine;
mod ffmpeg;
mod image_conv;
mod pdf_conv;
mod presets;
mod rpgm;
mod text_conv;

use archive::{ExtractFileResult, ExtractOptions, PackOptions, PackResult, PasswordEntry};
use engine::EngineStatus;
use ffmpeg::{CommandPreview, JobManager, MediaInfo};
use image_conv::ImageConvertOptions;
use pdf_conv::{
    ImagesToPdfOptions, PdfMergeOptions, PdfOperationResult, PdfSplitOptions, PdfToImagesOptions,
};
use presets::{CustomPreset, MediaParams};
use rpgm::{RpgmBatchResponse, RpgmRestoreOptions};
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
fn preview_ffmpeg_command(
    input: Option<String>,
    params: MediaParams,
    is_batch: Option<bool>,
) -> CommandPreview {
    ffmpeg::preview_command(input.as_deref(), &params, is_batch.unwrap_or(false))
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

// ==================== 压缩包 & 本地密码库 ====================

#[tauri::command]
fn list_archive_passwords(app: AppHandle) -> Result<Vec<PasswordEntry>, String> {
    archive::list_passwords(&app)
}

#[tauri::command]
fn save_archive_password(
    app: AppHandle,
    entry: PasswordEntry,
) -> Result<Vec<PasswordEntry>, String> {
    archive::save_password(&app, entry)
}

#[tauri::command]
fn delete_archive_password(app: AppHandle, id: String) -> Result<Vec<PasswordEntry>, String> {
    archive::delete_password(&app, &id)
}

#[tauri::command]
fn import_archive_passwords(app: AppHandle, text: String) -> Result<Vec<PasswordEntry>, String> {
    archive::import_passwords_text(&app, &text)
}

#[tauri::command]
fn export_archive_passwords(app: AppHandle) -> Result<String, String> {
    archive::export_passwords_text(&app)
}

#[tauri::command]
async fn extract_archives_batch(
    app: AppHandle,
    job_id: String,
    files: Vec<String>,
    options: ExtractOptions,
) -> Result<Vec<ExtractFileResult>, String> {
    tokio::task::spawn_blocking(move || archive::extract_archives_batch(&app, &job_id, files, options))
        .await
        .map_err(|e| format!("解压线程异常: {e}"))
}

#[tauri::command]
async fn pack_archive(options: PackOptions) -> Result<PackResult, String> {
    tokio::task::spawn_blocking(move || archive::pack_archive(options))
        .await
        .map_err(|e| format!("打包线程异常: {e}"))?
}

// ==================== RPG Maker MV / MZ 资源还原 ====================

#[tauri::command]
fn scan_rpgm_folder(dir: String) -> Result<Vec<String>, String> {
    rpgm::scan_rpgm_folder(&dir)
}

#[tauri::command]
fn extract_rpgm_key(path: String) -> Result<String, String> {
    rpgm::extract_rpgm_key(&path)
}

#[tauri::command]
async fn restore_rpgm_batch(
    app: AppHandle,
    job_id: String,
    files: Vec<String>,
    options: RpgmRestoreOptions,
) -> Result<RpgmBatchResponse, String> {
    tokio::task::spawn_blocking(move || rpgm::restore_rpgm_batch(&app, &job_id, files, options))
        .await
        .map_err(|e| format!("RPGM 还原线程异常: {e}"))?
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
            list_archive_passwords,
            save_archive_password,
            delete_archive_password,
            import_archive_passwords,
            export_archive_passwords,
            extract_archives_batch,
            pack_archive,
            scan_rpgm_folder,
            extract_rpgm_key,
            restore_rpgm_batch,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FluxConv");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_workspace(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("fluxconv_test_{}_{}", name, uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_rpgm_png_and_audio_restoration() {
        let dir = temp_workspace("rpgm");
        let hex_key = "d41d8cd98f00b204e9800998ecf8427e";
        let key = rpgm::parse_hex_key(hex_key).unwrap();
        let rpgmv_header: [u8; 16] = [
            0x52, 0x50, 0x47, 0x4D, 0x56, 0x00, 0x00, 0x00, 0x00, 0x03, 0x01, 0x00, 0x00, 0x00,
            0x00, 0x00,
        ];

        let encrypt_rpgm = |plain: &[u8]| -> Vec<u8> {
            let mut out = Vec::with_capacity(16 + plain.len());
            out.extend_from_slice(&rpgmv_header);
            for i in 0..16 {
                out.push(plain[i] ^ key[i]);
            }
            out.extend_from_slice(&plain[16..]);
            out
        };

        // 1. 构造加密 PNG (.rpgmvp)
        let mut orig_png = rpgm::PNG_HEADER_16.to_vec();
        orig_png.extend_from_slice(&[0x00, 0x00, 0x01, 0x00, 0xAA, 0xBB, 0xCC, 0xDD]);
        let enc_png = encrypt_rpgm(&orig_png);
        let enc_png_path = dir.join("hero.rpgmvp");
        std::fs::write(&enc_png_path, &enc_png).unwrap();

        // 无密钥还原 PNG 必须逐字节一致
        let restored_png = rpgm::restore_png_bytes(&enc_png).unwrap();
        assert_eq!(restored_png, orig_png);

        // 从 .rpgmvp 反推密钥必须与原 hex_key 完全一致
        let derived = rpgm::extract_rpgm_key(enc_png_path.to_str().unwrap()).unwrap();
        assert_eq!(derived, hex_key);

        // 2. 构造加密 OGG (.ogg_) 与 M4A (.m4a_) 并校验还原
        let mut orig_ogg = b"OggS\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00\x01\x02".to_vec();
        orig_ogg.extend_from_slice(b"vorbis_audio_payload");
        let enc_ogg = encrypt_rpgm(&orig_ogg);
        let restored_ogg = rpgm::restore_audio_bytes(&enc_ogg, &key, "ogg").unwrap();
        assert_eq!(restored_ogg, orig_ogg);

        // 错误密钥必须被魔数校验拦截
        let wrong_key = [0x11u8; 16];
        assert!(rpgm::restore_audio_bytes(&enc_ogg, &wrong_key, "ogg").is_err());

        let mut orig_m4a = b"\x00\x00\x00\x20ftypM4A \x00\x00\x00\x00".to_vec();
        orig_m4a.extend_from_slice(b"aac_m4a_payload");
        let enc_m4a = encrypt_rpgm(&orig_m4a);
        let restored_m4a = rpgm::restore_audio_bytes(&enc_m4a, &key, "m4a").unwrap();
        assert_eq!(restored_m4a, orig_m4a);
        assert!(rpgm::restore_audio_bytes(&enc_m4a, &wrong_key, "m4a").is_err());

        // 3. 验证 System.json 密钥提取
        let sys_json = dir.join("System.json");
        std::fs::write(&sys_json, format!(r#"{{"encryptionKey": "{hex_key}"}}"#)).unwrap();
        assert_eq!(
            rpgm::extract_rpgm_key(sys_json.to_str().unwrap()).unwrap(),
            hex_key
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_archive_smart_folder_and_encrypted_pack_extract() {
        let dir = temp_workspace("archive");

        // 1. 验证智能解压顶层结构判定
        assert!(archive::has_single_top_folder(&[
            (PathBuf::from("my_folder/a.txt"), false),
            (PathBuf::from("my_folder/sub/b.txt"), false),
            (PathBuf::from("__MACOSX/._a.txt"), false),
        ]));
        assert!(!archive::has_single_top_folder(&[
            (PathBuf::from("a.txt"), false),
            (PathBuf::from("b.txt"), false),
        ]));
        assert!(!archive::has_single_top_folder(&[
            (PathBuf::from("dir1/a.txt"), false),
            (PathBuf::from("dir2/b.txt"), false),
        ]));

        // 2. 打包加密 ZIP 与加密 7z
        let src_file = dir.join("hello.txt");
        std::fs::write(&src_file, "FluxConv v1.1.0 Secret Data").unwrap();

        let zip_path = dir.join("secret.zip");
        archive::pack_archive(PackOptions {
            inputs: vec![src_file.to_string_lossy().to_string()],
            output_path: zip_path.to_string_lossy().to_string(),
            format: "zip".into(),
            password: Some("my_secret_pw".into()),
        })
        .unwrap();
        assert!(zip_path.is_file());

        let sz_path = dir.join("secret.7z");
        archive::pack_archive(PackOptions {
            inputs: vec![src_file.to_string_lossy().to_string()],
            output_path: sz_path.to_string_lossy().to_string(),
            format: "7z".into(),
            password: Some("my_7z_pw".into()),
        })
        .unwrap();
        assert!(sz_path.is_file());

        // 2b. 用候选密码库（含干扰错误密码在前）测试加密 ZIP 和 7z 智能解压
        let zip_out_base = dir.join("out_zip");
        let (zip_dest, zip_pw_label, zip_mode, zip_cnt) = archive::extract_zip_for_test(
            &zip_path,
            &zip_out_base,
            &["wrong1", "wrong2", "my_secret_pw"],
            true,
        )
        .unwrap();
        assert_eq!(zip_cnt, 1);
        assert_eq!(zip_mode, "wrapped_in_named_folder");
        assert_eq!(zip_pw_label.as_deref(), Some("pw:my_secret_pw"));
        assert_eq!(
            std::fs::read_to_string(zip_dest.join("hello.txt")).unwrap(),
            "FluxConv v1.1.0 Secret Data"
        );

        let sz_out_base = dir.join("out_7z");
        let (sz_dest, sz_pw_label, sz_mode, sz_cnt) = archive::extract_7z_for_test(
            &sz_path,
            &sz_out_base,
            &["bad1", "my_7z_pw"],
            true,
        )
        .unwrap();
        assert_eq!(sz_cnt, 1);
        assert_eq!(sz_mode, "wrapped_in_named_folder");
        assert_eq!(sz_pw_label.as_deref(), Some("pw:my_7z_pw"));
        assert_eq!(
            std::fs::read_to_string(sz_dest.join("hello.txt")).unwrap(),
            "FluxConv v1.1.0 Secret Data"
        );

        // 3. 验证单文件 / 多文件 FCoutput 智能输出路径规则
        let single_out = text_conv::resolve_output_path(&src_file, "md", &None, "overwrite", false)
            .unwrap()
            .unwrap();
        assert_eq!(single_out, dir.join("hello.md"));

        let same_ext_out = text_conv::resolve_output_path(&src_file, "txt", &None, "overwrite", false)
            .unwrap()
            .unwrap();
        assert_eq!(same_ext_out, dir.join("hello_fc.txt"));

        let batch_out = text_conv::resolve_output_path(&src_file, "md", &None, "overwrite", true)
            .unwrap()
            .unwrap();
        assert_eq!(batch_out, dir.join("FCoutput/hello.md"));

        let _ = std::fs::remove_dir_all(&dir);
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
        let html =
            text_conv::convert_text_content("# Hello\n\n- **Rust**\n", &md_opts, "Test").unwrap();
        assert!(html.contains("<h1>Hello</h1>"));
        assert!(html.contains("<strong>Rust</strong>"));

        let json_in = r#"[{"name":"FluxConv","size":12},{"name":"FFmpeg","size":91}]"#;
        let to_yaml = TextConvertOptions {
            from_format: "json".into(),
            to_format: "yaml".into(),
            ..md_opts.clone()
        };
        let yaml = text_conv::convert_text_content(json_in, &to_yaml, "Test").unwrap();
        assert!(yaml.contains("FluxConv"));
    }
}
