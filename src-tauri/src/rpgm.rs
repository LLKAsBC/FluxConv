use crate::image_conv::SimpleProgressEvent;
use crate::text_conv::{resolve_output_path, BatchFileResult};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};
use walkdir::WalkDir;

/// 所有合法 PNG 文件固定的前 16 字节：8 字节 PNG 签名 + 4 字节 IHDR 长度 (13) + 4 字节 "IHDR"
pub const PNG_HEADER_16: [u8; 16] = [
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RpgmRestoreOptions {
    pub hex_key: Option<String>,
    pub output_dir: Option<String>,
    pub overwrite_mode: String, // "skip" | "overwrite" | "rename"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RpgmBatchResponse {
    pub results: Vec<BatchFileResult>,
    pub detected_key: Option<String>,
}

pub fn parse_hex_key(raw: &str) -> Result<[u8; 16], String> {
    let cleaned: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.len() != 32 {
        return Err(format!(
            "密钥长度应为 32 位十六进制字符（当前 {} 位）",
            cleaned.len()
        ));
    }
    let mut key = [0u8; 16];
    for i in 0..16 {
        let byte_str = &cleaned[i * 2..i * 2 + 2];
        key[i] = u8::from_str_radix(byte_str, 16)
            .map_err(|_| format!("密钥包含无效的十六进制字符: '{byte_str}'"))?;
    }
    Ok(key)
}

pub fn encode_hex_key(key: &[u8; 16]) -> String {
    key.iter().map(|b| format!("{b:02x}")).collect()
}

/// 从单张 .rpgmvp / .png_ 图片直接反推出 16 字节加密密钥
pub fn derive_key_from_encrypted_png(path: &Path) -> Result<[u8; 16], String> {
    let data = fs::read(path).map_err(|e| format!("读取加密图片失败: {e}"))?;
    if data.len() < 32 {
        return Err("文件过小（不足 32 字节），不是有效的 RPG Maker 加密图片".into());
    }
    let mut key = [0u8; 16];
    for i in 0..16 {
        key[i] = data[16 + i] ^ PNG_HEADER_16[i];
    }
    Ok(key)
}

/// 从 System.json 读取 encryptionKey
pub fn read_key_from_system_json(path: &Path) -> Result<[u8; 16], String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("读取 System.json 失败: {e}"))?;
    let val: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("解析 System.json 失败: {e}"))?;
    let hex = val
        .get("encryptionKey")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "System.json 中未找到 encryptionKey 字段".to_string())?;
    parse_hex_key(hex)
}

/// 从任意路径（System.json、.rpgmvp/.png_ 图片、或游戏目录）提取 32 位 Hex 密钥
pub fn extract_rpgm_key(path_str: &str) -> Result<String, String> {
    let path = Path::new(path_str);
    if path.is_file() {
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let key = if ext == "json" {
            read_key_from_system_json(path)?
        } else if ext == "rpgmvp" || ext == "png_" {
            derive_key_from_encrypted_png(path)?
        } else {
            return Err("请选择 .rpgmvp / .png_ 加密图片或 data/System.json".into());
        };
        return Ok(encode_hex_key(&key));
    }

    if path.is_dir() {
        // 1. 优先查 System.json
        for rel in ["data/System.json", "www/data/System.json", "System.json"] {
            let cand = path.join(rel);
            if cand.is_file() {
                if let Ok(key) = read_key_from_system_json(&cand) {
                    return Ok(encode_hex_key(&key));
                }
            }
        }
        // 2. 否则递归查找第一张 .rpgmvp / .png_ 图片反推
        for entry in WalkDir::new(path).max_depth(6).into_iter().flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                    let low = ext.to_lowercase();
                    if low == "rpgmvp" || low == "png_" {
                        if let Ok(key) = derive_key_from_encrypted_png(p) {
                            return Ok(encode_hex_key(&key));
                        }
                    }
                }
            }
        }
        return Err("在该目录中未找到 System.json 或 .rpgmvp/.png_ 图片".into());
    }

    Err("路径不存在".into())
}

/// 递归扫描目录中的 RPG Maker 加密图片与音频文件
pub fn scan_rpgm_folder(dir: &str) -> Result<Vec<String>, String> {
    let root = Path::new(dir);
    if !root.is_dir() {
        return Err("所选路径不是有效文件夹".into());
    }
    let valid_exts = ["rpgmvp", "png_", "rpgmvo", "ogg_", "rpgmvm", "m4a_"];
    let mut found = Vec::new();
    for entry in WalkDir::new(root).into_iter().flatten() {
        let p = entry.path();
        if p.is_file() {
            if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                if valid_exts.contains(&ext.to_lowercase().as_str()) {
                    found.push(p.to_string_lossy().to_string());
                }
            }
        }
    }
    found.sort();
    Ok(found)
}

/// 无密钥还原 .rpgmvp / .png_ 为标准 PNG 字节
pub fn restore_png_bytes(encrypted: &[u8]) -> Result<Vec<u8>, String> {
    if encrypted.len() < 32 {
        return Err("文件大小不足 32 字节，无法还原".into());
    }
    let mut out = Vec::with_capacity(encrypted.len() - 16);
    out.extend_from_slice(&PNG_HEADER_16);
    out.extend_from_slice(&encrypted[32..]);
    Ok(out)
}

/// 使用 16 字节密钥还原加密音频（.rpgmvo/.ogg_ -> .ogg 或 .rpgmvm/.m4a_ -> .m4a）并校验魔数
pub fn restore_audio_bytes(encrypted: &[u8], key: &[u8; 16], target_ext: &str) -> Result<Vec<u8>, String> {
    if encrypted.len() < 32 {
        return Err("音频文件大小不足 32 字节，无法还原".into());
    }
    let mut out = Vec::with_capacity(encrypted.len() - 16);
    for i in 0..16 {
        out.push(encrypted[16 + i] ^ key[i]);
    }
    out.extend_from_slice(&encrypted[32..]);

    // 强校验魔数，确保还原出来的音频真实可用
    match target_ext {
        "ogg" => {
            if out.len() < 4 || &out[0..4] != b"OggS" {
                return Err("音频还原后校验失败（缺少 OggS 文件头），密钥可能与该游戏不匹配".into());
            }
        }
        "m4a" => {
            if out.len() < 8 || &out[4..8] != b"ftyp" {
                return Err("音频还原后校验失败（缺少 M4A ftyp 盒），密钥可能与该游戏不匹配".into());
            }
        }
        _ => {}
    }

    Ok(out)
}

fn auto_discover_key(files: &[String]) -> Option<[u8; 16]> {
    // 1. 先从队列内的加密图片直接反推
    for f in files {
        let p = Path::new(f);
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        if ext == "rpgmvp" || ext == "png_" {
            if let Ok(key) = derive_key_from_encrypted_png(p) {
                return Some(key);
            }
        }
    }

    // 2. 若队列里全是音频，尝试向上遍历 4 层目录自动找 System.json 或 img/ 里的加密图片
    if let Some(first) = files.first() {
        let start = Path::new(first);
        for ancestor in start.ancestors().skip(1).take(4) {
            for rel in ["data/System.json", "www/data/System.json"] {
                let sys = ancestor.join(rel);
                if sys.is_file() {
                    if let Ok(key) = read_key_from_system_json(&sys) {
                        return Some(key);
                    }
                }
            }
            for img_rel in ["img", "www/img"] {
                let img_dir = ancestor.join(img_rel);
                if img_dir.is_dir() {
                    for entry in WalkDir::new(&img_dir).max_depth(3).into_iter().flatten() {
                        let p = entry.path();
                        if p.is_file() {
                            if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                                let low = ext.to_lowercase();
                                if low == "rpgmvp" || low == "png_" {
                                    if let Ok(key) = derive_key_from_encrypted_png(p) {
                                        return Some(key);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

pub fn restore_rpgm_batch(
    app: &AppHandle,
    job_id: &str,
    files: Vec<String>,
    options: RpgmRestoreOptions,
) -> Result<RpgmBatchResponse, String> {
    let manual_key = match options.hex_key.as_deref().map(str::trim) {
        Some(k) if !k.is_empty() => Some(parse_hex_key(k)?),
        _ => None,
    };

    let auto_key = if manual_key.is_none() {
        auto_discover_key(&files)
    } else {
        None
    };
    let effective_key = manual_key.or(auto_key);
    let detected_key = effective_key.as_ref().map(encode_hex_key);

    let total = files.len();
    let is_batch = total > 1;
    let mut results = Vec::with_capacity(total);

    for (idx, file) in files.into_iter().enumerate() {
        let src = PathBuf::from(&file);
        let _ = app.emit(
            "fluxconv://simple-progress",
            SimpleProgressEvent {
                module: "rpgm".into(),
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

        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();

        let (target_ext, is_audio) = match ext.as_str() {
            "rpgmvp" | "png_" => ("png", false),
            "rpgmvo" | "ogg_" => ("ogg", true),
            "rpgmvm" | "m4a_" => ("m4a", true),
            other => {
                results.push(BatchFileResult {
                    input: file,
                    output: None,
                    status: "error".into(),
                    message: Some(format!("不支持的 RPG Maker 文件后缀: .{other}")),
                });
                continue;
            }
        };

        let dst = match resolve_output_path(
            &src,
            target_ext,
            &options.output_dir,
            &options.overwrite_mode,
            is_batch,
        ) {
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

        let raw = match fs::read(&src) {
            Ok(b) => b,
            Err(e) => {
                results.push(BatchFileResult {
                    input: file,
                    output: None,
                    status: "error".into(),
                    message: Some(format!("读取文件失败: {e}")),
                });
                continue;
            }
        };

        let restored = if !is_audio {
            restore_png_bytes(&raw)
        } else if let Some(key) = effective_key {
            restore_audio_bytes(&raw, &key, target_ext)
        } else {
            Err(
                "还原音频需要密钥：请同批加入任意一张该游戏的 .rpgmvp/.png_ 图片，或在右侧选择 System.json / 加密图片自动提取密钥"
                    .into(),
            )
        };

        match restored {
            Ok(bytes) => match fs::write(&dst, bytes) {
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
                    message: Some(format!("写入还原文件失败: {e}")),
                }),
            },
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
            module: "rpgm".into(),
            job_id: job_id.to_string(),
            file_index: total,
            total_files: total,
            current_file: String::new(),
            percent: 100.0,
            status: "done".into(),
        },
    );

    Ok(RpgmBatchResponse {
        results,
        detected_key,
    })
}
