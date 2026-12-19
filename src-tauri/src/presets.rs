use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaParams {
    pub container: String,
    pub video_codec: String,
    pub audio_codec: String,
    pub crf: Option<u8>,
    pub video_bitrate: Option<String>,
    pub qscale: Option<u8>,
    pub speed_preset: Option<String>,
    pub pix_fmt: Option<String>,
    pub resolution: Option<String>,
    pub fps: Option<String>,
    pub audio_bitrate: Option<String>,
    pub audio_sample_rate: Option<u32>,
    pub audio_channels: Option<u8>,
    pub extra_args: Option<String>,
    pub overwrite_mode: String, // "skip" | "overwrite" | "rename"
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPreset {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String, // "davinci" | "video" | "audio" | "custom"
    pub params: MediaParams,
    pub created_at: u64,
}

fn presets_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法获取配置目录: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建配置目录: {e}"))?;
    Ok(dir.join("custom_presets.json"))
}

pub fn list_presets(app: &AppHandle) -> Result<Vec<CustomPreset>, String> {
    let path = presets_file(app)?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("读取预设文件失败: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("解析预设 JSON 失败: {e}"))
}

fn write_presets(app: &AppHandle, presets: &[CustomPreset]) -> Result<(), String> {
    let path = presets_file(app)?;
    let raw = serde_json::to_string_pretty(presets).map_err(|e| format!("序列化预设失败: {e}"))?;
    fs::write(&path, raw).map_err(|e| format!("写入预设文件失败: {e}"))
}

pub fn save_preset(app: &AppHandle, mut preset: CustomPreset) -> Result<Vec<CustomPreset>, String> {
    if preset.name.trim().is_empty() {
        return Err("预设名称不能为空".into());
    }
    let mut presets = list_presets(app)?;
    if preset.id.trim().is_empty() {
        preset.id = uuid::Uuid::new_v4().to_string();
    }
    if let Some(existing) = presets.iter_mut().find(|p| p.id == preset.id) {
        *existing = preset;
    } else {
        presets.push(preset);
    }
    write_presets(app, &presets)?;
    Ok(presets)
}

pub fn delete_preset(app: &AppHandle, id: &str) -> Result<Vec<CustomPreset>, String> {
    let mut presets = list_presets(app)?;
    presets.retain(|p| p.id != id);
    write_presets(app, &presets)?;
    Ok(presets)
}

pub fn import_presets_json(app: &AppHandle, json_str: &str) -> Result<Vec<CustomPreset>, String> {
    let incoming: Vec<CustomPreset> =
        serde_json::from_str(json_str).map_err(|e| format!("导入 JSON 格式无效: {e}"))?;
    let mut presets = list_presets(app)?;
    for mut item in incoming {
        if item.id.trim().is_empty() {
            item.id = uuid::Uuid::new_v4().to_string();
        }
        if let Some(existing) = presets.iter_mut().find(|p| p.id == item.id) {
            *existing = item;
        } else {
            presets.push(item);
        }
    }
    write_presets(app, &presets)?;
    Ok(presets)
}

pub fn export_presets_json(app: &AppHandle) -> Result<String, String> {
    let presets = list_presets(app)?;
    serde_json::to_string_pretty(&presets).map_err(|e| format!("导出预设失败: {e}"))
}
