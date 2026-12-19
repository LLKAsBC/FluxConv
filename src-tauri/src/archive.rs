use crate::image_conv::SimpleProgressEvent;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};
use sevenz_rust::{Password, SevenZArchiveEntry, SevenZReader, SevenZWriter};
use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{AesMode, CompressionMethod, ZipArchive, ZipWriter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordEntry {
    pub id: String,
    pub password: String,
    pub note: String,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractOptions {
    pub manual_password: Option<String>,
    pub use_password_book: bool,
    pub output_dir: Option<String>,
    pub smart_folder: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractFileResult {
    pub input: String,
    pub output_dir: Option<String>,
    pub status: String, // "done" | "error"
    pub matched_password: Option<String>,
    pub smart_mode: Option<String>, // "direct_single_folder" | "wrapped_in_named_folder" | "direct"
    pub extracted_count: usize,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackOptions {
    pub inputs: Vec<String>,
    pub output_path: String,
    pub format: String, // "zip" | "7z" | "tar.gz" | "tar.xz" | "tar"
    pub password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackResult {
    pub output: String,
    pub file_count: usize,
    pub size_bytes: u64,
    pub message: String,
}

// ==================== 本地常用密码库 ====================

fn passwords_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法获取配置目录: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建配置目录: {e}"))?;
    Ok(dir.join("archive_passwords.json"))
}

pub fn list_passwords(app: &AppHandle) -> Result<Vec<PasswordEntry>, String> {
    let path = passwords_file(app)?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("读取密码库失败: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("解析密码库 JSON 失败: {e}"))
}

fn write_passwords(app: &AppHandle, list: &[PasswordEntry]) -> Result<(), String> {
    let path = passwords_file(app)?;
    let raw = serde_json::to_string_pretty(list).map_err(|e| format!("序列化密码库失败: {e}"))?;
    fs::write(&path, raw).map_err(|e| format!("写入密码库失败: {e}"))
}

pub fn save_password(app: &AppHandle, mut entry: PasswordEntry) -> Result<Vec<PasswordEntry>, String> {
    if entry.password.is_empty() {
        return Err("密码不能为空".into());
    }
    let mut list = list_passwords(app)?;
    if entry.id.trim().is_empty() {
        entry.id = uuid::Uuid::new_v4().to_string();
    }
    if let Some(existing) = list.iter_mut().find(|p| p.id == entry.id || p.password == entry.password) {
        existing.password = entry.password;
        existing.note = entry.note;
    } else {
        list.push(entry);
    }
    write_passwords(app, &list)?;
    Ok(list)
}

pub fn delete_password(app: &AppHandle, id: &str) -> Result<Vec<PasswordEntry>, String> {
    let mut list = list_passwords(app)?;
    list.retain(|p| p.id != id);
    write_passwords(app, &list)?;
    Ok(list)
}

/// 批量导入文本（每行一个密码，支持 `密码 # 备注` 格式）
pub fn import_passwords_text(app: &AppHandle, text: &str) -> Result<Vec<PasswordEntry>, String> {
    let mut list = list_passwords(app)?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let (pw, note) = match trimmed.split_once(" # ") {
            Some((p, n)) => (p.trim(), n.trim()),
            None => (trimmed, ""),
        };
        if pw.is_empty() {
            continue;
        }
        if !list.iter().any(|e| e.password == pw) {
            list.push(PasswordEntry {
                id: uuid::Uuid::new_v4().to_string(),
                password: pw.to_string(),
                note: note.to_string(),
                created_at: now,
            });
        }
    }
    write_passwords(app, &list)?;
    Ok(list)
}

pub fn export_passwords_text(app: &AppHandle) -> Result<String, String> {
    let list = list_passwords(app)?;
    let lines: Vec<String> = list
        .iter()
        .map(|e| {
            if e.note.trim().is_empty() {
                e.password.clone()
            } else {
                format!("{} # {}", e.password, e.note.trim())
            }
        })
        .collect();
    Ok(lines.join("\n"))
}

// ==================== 智能解压辅助 ====================

fn sanitize_rel_path(raw: &str) -> Option<PathBuf> {
    let normalized = raw.replace('\\', "/");
    let mut out = PathBuf::new();
    for comp in Path::new(&normalized).components() {
        match comp {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

fn is_ignored_metadata_entry(rel: &Path) -> bool {
    let first = rel
        .components()
        .next()
        .and_then(|c| c.as_os_str().to_str())
        .unwrap_or("");
    first == "__MACOSX" || first == ".DS_Store" || first == "Thumbs.db"
}

/// 智能目录判定：若压缩包内（忽略 __MACOSX 等系统垃圾）仅包含唯一一个顶层文件夹，
/// 且没有其他顶层散落文件，返回 true（直接解压）；否则返回 false（套一层同名文件夹）。
pub fn has_single_top_folder(entries: &[(PathBuf, bool)]) -> bool {
    let mut top_dirs = BTreeSet::new();
    let mut top_files = 0usize;

    for (rel, is_dir) in entries {
        if is_ignored_metadata_entry(rel) {
            continue;
        }
        let comps: Vec<String> = rel
            .components()
            .filter_map(|c| c.as_os_str().to_str().map(|s| s.to_string()))
            .collect();
        if comps.is_empty() {
            continue;
        }
        if comps.len() == 1 && !*is_dir {
            top_files += 1;
        } else {
            top_dirs.insert(comps[0].clone());
        }
    }

    top_files == 0 && top_dirs.len() == 1
}

fn archive_stem(path: &Path) -> String {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("extracted");
    let lower = name.to_lowercase();
    for multi in [".tar.gz", ".tar.xz", ".tar.zst", ".tar.bz2"] {
        if lower.ends_with(multi) && name.len() > multi.len() {
            return name[..name.len() - multi.len()].to_string();
        }
    }
    path.file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("extracted")
        .to_string()
}

fn resolve_extract_base_dir(src: &Path, output_dir: &Option<String>) -> Result<PathBuf, String> {
    let src_str = src.to_string_lossy();
    let dir = match output_dir.as_deref().map(str::trim) {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => {
            if src_str.contains("flux_imports") {
                if let Ok(default_dir) = std::env::var("FLUXCONV_DEFAULT_OUTPUT_DIR") {
                    if !default_dir.trim().is_empty() {
                        PathBuf::from(default_dir)
                    } else {
                        src.parent().unwrap_or_else(|| Path::new(".")).to_path_buf()
                    }
                } else {
                    src.parent().unwrap_or_else(|| Path::new(".")).to_path_buf()
                }
            } else {
                src.parent().unwrap_or_else(|| Path::new(".")).to_path_buf()
            }
        }
    };
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建解压目标目录: {e}"))?;
    Ok(dir)
}

fn pick_extract_destination(
    src: &Path,
    base_dir: &Path,
    entries: &[(PathBuf, bool)],
    smart_folder: bool,
) -> (PathBuf, String) {
    if !smart_folder {
        return (base_dir.to_path_buf(), "direct".into());
    }
    if has_single_top_folder(entries) {
        (base_dir.to_path_buf(), "direct_single_folder".into())
    } else {
        (base_dir.join(archive_stem(src)), "wrapped_in_named_folder".into())
    }
}

struct PasswordCandidate {
    password: String,
    label: String,
}

fn build_password_candidates(
    manual: &Option<String>,
    book: &[PasswordEntry],
    use_book: bool,
) -> Vec<PasswordCandidate> {
    let mut list = Vec::new();
    let mut seen = BTreeSet::new();

    if let Some(m) = manual.as_deref() {
        if !m.is_empty() && seen.insert(m.to_string()) {
            list.push(PasswordCandidate {
                password: m.to_string(),
                label: "手动密码".into(),
            });
        }
    }
    if use_book {
        for entry in book {
            if !entry.password.is_empty() && seen.insert(entry.password.clone()) {
                let label = if entry.note.trim().is_empty() {
                    format!("密码库命中: {}", entry.password)
                } else {
                    format!("密码库命中: {} ({})", entry.note.trim(), entry.password)
                };
                list.push(PasswordCandidate {
                    password: entry.password.clone(),
                    label,
                });
            }
        }
    }
    list
}

// ==================== ZIP 解压 ====================

fn extract_zip_archive(
    src: &Path,
    base_dir: &Path,
    candidates: &[PasswordCandidate],
    smart_folder: bool,
) -> Result<(PathBuf, Option<String>, String, usize), String> {
    let file = File::open(src).map_err(|e| format!("打开 ZIP 失败: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("解析 ZIP 失败: {e}"))?;

    let mut entries_meta = Vec::new();
    let mut first_file_idx: Option<usize> = None;
    let mut encrypted_file_idx: Option<usize> = None;

    for i in 0..archive.len() {
        let entry = archive
            .by_index_raw(i)
            .map_err(|e| format!("读取 ZIP 条目失败: {e}"))?;
        let is_dir = entry.is_dir();
        let is_enc = entry.encrypted();
        if let Some(rel) = sanitize_rel_path(entry.name()) {
            entries_meta.push((rel, is_dir));
            if !is_dir {
                if first_file_idx.is_none() {
                    first_file_idx = Some(i);
                }
                if is_enc && encrypted_file_idx.is_none() {
                    encrypted_file_idx = Some(i);
                }
            }
        }
    }

    let mut matched_pw: Option<String> = None;
    let mut matched_label: Option<String> = None;

    if let Some(test_idx) = encrypted_file_idx.or(first_file_idx) {
        // 先试无密码
        let no_pw_ok = match archive.by_index(test_idx) {
            Ok(mut f) => {
                let mut sink = io::sink();
                io::copy(&mut f, &mut sink).is_ok()
            }
            Err(_) => false,
        };

        if !no_pw_ok {
            // 需要密码：遍历候选密码并完整读取首个加密条目以校验 CRC32 / AES MAC
            for cand in candidates {
                let ok = match archive.by_index_decrypt(test_idx, cand.password.as_bytes()) {
                    Ok(mut f) => {
                        let mut sink = io::sink();
                        io::copy(&mut f, &mut sink).is_ok()
                    }
                    Err(_) => false,
                };
                if ok {
                    matched_pw = Some(cand.password.clone());
                    matched_label = Some(cand.label.clone());
                    break;
                }
            }
            if matched_pw.is_none() {
                return Err(if candidates.is_empty() {
                    "该 ZIP 已加密，请先输入密码或在本地密码库中添加常用密码".into()
                } else {
                    format!(
                        "该 ZIP 已加密，已尝试 {} 条密码均未匹配",
                        candidates.len()
                    )
                });
            }
        }
    }

    let (dest_dir, smart_mode) = pick_extract_destination(src, base_dir, &entries_meta, smart_folder);
    fs::create_dir_all(&dest_dir).map_err(|e| format!("创建目标目录失败: {e}"))?;

    let mut count = 0usize;
    for i in 0..archive.len() {
        let mut entry = if let Some(ref pw) = matched_pw {
            archive
                .by_index_decrypt(i, pw.as_bytes())
                .map_err(|e| format!("解密 ZIP 条目失败: {e}"))?
        } else {
            archive
                .by_index(i)
                .map_err(|e| format!("读取 ZIP 条目失败: {e}"))?
        };

        let Some(rel) = sanitize_rel_path(entry.name()) else {
            continue;
        };
        if is_ignored_metadata_entry(&rel) {
            continue;
        }
        let out_path = dest_dir.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| format!("创建目录失败: {e}"))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {e}"))?;
            }
            let mut out_file =
                File::create(&out_path).map_err(|e| format!("创建解压文件失败: {e}"))?;
            io::copy(&mut entry, &mut out_file).map_err(|e| format!("写入解压文件失败: {e}"))?;
            count += 1;
        }
    }

    Ok((dest_dir, matched_label, smart_mode, count))
}

// ==================== 7z 解压 ====================

fn test_7z_password(src: &Path, pw: &str) -> Result<Vec<(PathBuf, bool)>, String> {
    let password = if pw.is_empty() {
        Password::empty()
    } else {
        Password::from(pw)
    };
    let mut reader =
        SevenZReader::open(src, password).map_err(|e| format!("打开 7z 失败: {e}"))?;

    let mut entries = Vec::new();
    let mut first_non_empty: Option<String> = None;
    for e in &reader.archive().files {
        if let Some(rel) = sanitize_rel_path(e.name()) {
            entries.push((rel, e.is_directory()));
            if !e.is_directory() && e.size() > 0 && first_non_empty.is_none() {
                first_non_empty = Some(e.name().to_string());
            }
        }
    }

    // 验证实际能解压出首个非空文件（避免 7z 文件头未加密但内容加密时的误判）
    if let Some(target_name) = first_non_empty {
        let mut tested = false;
        let check = reader.for_each_entries(|entry, r| {
            if entry.name() == target_name {
                let mut sink = io::sink();
                io::copy(r, &mut sink)?;
                tested = true;
                return Ok(false);
            }
            Ok(true)
        });
        if let Err(e) = check {
            return Err(format!("密码不匹配或数据错误: {e}"));
        }
        if !tested {
            return Err("无法校验 7z 条目".into());
        }
    }

    Ok(entries)
}

fn extract_7z_archive(
    src: &Path,
    base_dir: &Path,
    candidates: &[PasswordCandidate],
    smart_folder: bool,
) -> Result<(PathBuf, Option<String>, String, usize), String> {
    let mut chosen_pw = String::new();
    let mut matched_label: Option<String> = None;
    let entries_meta = match test_7z_password(src, "") {
        Ok(meta) => meta,
        Err(_) => {
            let mut found = None;
            for cand in candidates {
                if let Ok(meta) = test_7z_password(src, &cand.password) {
                    chosen_pw = cand.password.clone();
                    matched_label = Some(cand.label.clone());
                    found = Some(meta);
                    break;
                }
            }
            match found {
                Some(meta) => meta,
                None => {
                    return Err(if candidates.is_empty() {
                        "该 7z 已加密，请先输入密码或在本地密码库中添加常用密码".into()
                    } else {
                        format!(
                            "该 7z 已加密，已尝试 {} 条密码均未匹配",
                            candidates.len()
                        )
                    });
                }
            }
        }
    };

    let (dest_dir, smart_mode) = pick_extract_destination(src, base_dir, &entries_meta, smart_folder);
    fs::create_dir_all(&dest_dir).map_err(|e| format!("创建目标目录失败: {e}"))?;

    let password = if chosen_pw.is_empty() {
        Password::empty()
    } else {
        Password::from(chosen_pw.as_str())
    };
    let mut reader =
        SevenZReader::open(src, password).map_err(|e| format!("重新打开 7z 失败: {e}"))?;

    let mut count = 0usize;
    reader
        .for_each_entries(|entry, r| {
            let Some(rel) = sanitize_rel_path(entry.name()) else {
                return Ok(true);
            };
            if is_ignored_metadata_entry(&rel) {
                return Ok(true);
            }
            let out_path = dest_dir.join(&rel);
            if entry.is_directory() {
                fs::create_dir_all(&out_path)?;
            } else {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut out_file = File::create(&out_path)?;
                io::copy(r, &mut out_file)?;
                count += 1;
            }
            Ok(true)
        })
        .map_err(|e| format!("解压 7z 失败: {e}"))?;

    Ok((dest_dir, matched_label, smart_mode, count))
}

// ==================== TAR / TAR.GZ / TAR.XZ / TAR.ZST 解压 ====================

fn open_tar_stream(src: &Path, kind: &str) -> Result<Box<dyn Read>, String> {
    let file = File::open(src).map_err(|e| format!("打开归档失败: {e}"))?;
    let buf = BufReader::new(file);
    match kind {
        "tar" => Ok(Box::new(buf)),
        "tar.gz" => Ok(Box::new(GzDecoder::new(buf))),
        "tar.xz" => {
            let mut decoded = Vec::new();
            let mut br = buf;
            lzma_rs::xz_decompress(&mut br, &mut decoded)
                .map_err(|e| format!("解压 XZ 流失败: {e}"))?;
            Ok(Box::new(io::Cursor::new(decoded)))
        }
        "tar.zst" => {
            let dec = ruzstd::StreamingDecoder::new(buf)
                .map_err(|e| format!("初始化 Zstd 解码器失败: {e}"))?;
            Ok(Box::new(dec))
        }
        _ => Err(format!("不支持的 tar 类型: {kind}")),
    }
}

fn extract_tar_archive(
    src: &Path,
    kind: &str,
    base_dir: &Path,
    smart_folder: bool,
) -> Result<(PathBuf, Option<String>, String, usize), String> {
    // 第一遍扫描顶层结构（支持智能解压）
    let mut entries_meta = Vec::new();
    {
        let stream = open_tar_stream(src, kind)?;
        let mut ar = tar::Archive::new(stream);
        for entry in ar.entries().map_err(|e| format!("读取 tar 目录失败: {e}"))? {
            let entry = entry.map_err(|e| format!("读取 tar 条目失败: {e}"))?;
            let is_dir = entry.header().entry_type().is_dir();
            if let Ok(path) = entry.path() {
                if let Some(rel) = sanitize_rel_path(&path.to_string_lossy()) {
                    entries_meta.push((rel, is_dir));
                }
            }
        }
    }

    let (dest_dir, smart_mode) = pick_extract_destination(src, base_dir, &entries_meta, smart_folder);
    fs::create_dir_all(&dest_dir).map_err(|e| format!("创建目标目录失败: {e}"))?;

    let stream = open_tar_stream(src, kind)?;
    let mut ar = tar::Archive::new(stream);
    let mut count = 0usize;
    for entry in ar.entries().map_err(|e| format!("解压 tar 失败: {e}"))? {
        let mut entry = entry.map_err(|e| format!("读取 tar 条目失败: {e}"))?;
        let is_dir = entry.header().entry_type().is_dir();
        let rel = match entry.path() {
            Ok(p) => match sanitize_rel_path(&p.to_string_lossy()) {
                Some(r) => r,
                None => continue,
            },
            Err(_) => continue,
        };
        if is_ignored_metadata_entry(&rel) {
            continue;
        }
        let out_path = dest_dir.join(&rel);
        if is_dir {
            fs::create_dir_all(&out_path).map_err(|e| format!("创建目录失败: {e}"))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {e}"))?;
            }
            let mut out_file =
                File::create(&out_path).map_err(|e| format!("写入文件失败: {e}"))?;
            io::copy(&mut entry, &mut out_file).map_err(|e| format!("复制文件失败: {e}"))?;
            count += 1;
        }
    }

    Ok((dest_dir, None, smart_mode, count))
}

fn detect_archive_kind(path: &Path) -> Option<&'static str> {
    let lower = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();
    if lower.ends_with(".zip") {
        Some("zip")
    } else if lower.ends_with(".7z") {
        Some("7z")
    } else if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        Some("tar.gz")
    } else if lower.ends_with(".tar.xz") || lower.ends_with(".txz") {
        Some("tar.xz")
    } else if lower.ends_with(".tar.zst") || lower.ends_with(".tzst") {
        Some("tar.zst")
    } else if lower.ends_with(".tar") {
        Some("tar")
    } else {
        None
    }
}

pub fn extract_archives_batch(
    app: &AppHandle,
    job_id: &str,
    files: Vec<String>,
    options: ExtractOptions,
) -> Vec<ExtractFileResult> {
    let book = list_passwords(app).unwrap_or_default();
    let candidates = build_password_candidates(&options.manual_password, &book, options.use_password_book);
    let total = files.len();
    let mut results = Vec::with_capacity(total);

    for (idx, file) in files.into_iter().enumerate() {
        let src = PathBuf::from(&file);
        let _ = app.emit(
            "fluxconv://simple-progress",
            SimpleProgressEvent {
                module: "archive".into(),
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

        let Some(kind) = detect_archive_kind(&src) else {
            results.push(ExtractFileResult {
                input: file,
                output_dir: None,
                status: "error".into(),
                matched_password: None,
                smart_mode: None,
                extracted_count: 0,
                message: Some("不支持的压缩包格式（支持 ZIP / 7z / TAR / TAR.GZ / TAR.XZ / TAR.ZST）".into()),
            });
            continue;
        };

        let base_dir = match resolve_extract_base_dir(&src, &options.output_dir) {
            Ok(d) => d,
            Err(e) => {
                results.push(ExtractFileResult {
                    input: file,
                    output_dir: None,
                    status: "error".into(),
                    matched_password: None,
                    smart_mode: None,
                    extracted_count: 0,
                    message: Some(e),
                });
                continue;
            }
        };

        let res = match kind {
            "zip" => extract_zip_archive(&src, &base_dir, &candidates, options.smart_folder),
            "7z" => extract_7z_archive(&src, &base_dir, &candidates, options.smart_folder),
            other => extract_tar_archive(&src, other, &base_dir, options.smart_folder),
        };

        match res {
            Ok((out_dir, pw_label, smart_mode, count)) => {
                let mode_desc = match smart_mode.as_str() {
                    "direct_single_folder" => "单文件夹直解",
                    "wrapped_in_named_folder" => "已建同名文件夹",
                    _ => "直接解压",
                };
                results.push(ExtractFileResult {
                    input: file,
                    output_dir: Some(out_dir.to_string_lossy().to_string()),
                    status: "done".into(),
                    matched_password: pw_label.clone(),
                    smart_mode: Some(smart_mode),
                    extracted_count: count,
                    message: Some(match pw_label {
                        Some(p) => format!("解压 {count} 个文件（{mode_desc} · {p}）"),
                        None => format!("解压 {count} 个文件（{mode_desc}）"),
                    }),
                });
            }
            Err(e) => results.push(ExtractFileResult {
                input: file,
                output_dir: None,
                status: "error".into(),
                matched_password: None,
                smart_mode: None,
                extracted_count: 0,
                message: Some(e),
            }),
        }
    }

    let _ = app.emit(
        "fluxconv://simple-progress",
        SimpleProgressEvent {
            module: "archive".into(),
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

#[cfg(test)]
pub fn extract_zip_for_test(
    src: &Path,
    base_dir: &Path,
    passwords: &[&str],
    smart_folder: bool,
) -> Result<(PathBuf, Option<String>, String, usize), String> {
    let cands: Vec<PasswordCandidate> = passwords
        .iter()
        .map(|p| PasswordCandidate {
            password: (*p).to_string(),
            label: format!("pw:{p}"),
        })
        .collect();
    extract_zip_archive(src, base_dir, &cands, smart_folder)
}

#[cfg(test)]
pub fn extract_7z_for_test(
    src: &Path,
    base_dir: &Path,
    passwords: &[&str],
    smart_folder: bool,
) -> Result<(PathBuf, Option<String>, String, usize), String> {
    let cands: Vec<PasswordCandidate> = passwords
        .iter()
        .map(|p| PasswordCandidate {
            password: (*p).to_string(),
            label: format!("pw:{p}"),
        })
        .collect();
    extract_7z_archive(src, base_dir, &cands, smart_folder)
}

// ==================== 压缩打包 ====================

fn collect_pack_entries(inputs: &[String]) -> Result<Vec<(PathBuf, String)>, String> {
    let mut items = Vec::new();
    for raw in inputs {
        let p = PathBuf::from(raw);
        if p.is_file() {
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("file")
                .to_string();
            items.push((p, name));
        } else if p.is_dir() {
            let root_name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("folder")
                .to_string();
            for entry in WalkDir::new(&p).into_iter().flatten() {
                let ep = entry.path();
                if ep.is_file() {
                    if let Ok(rel) = ep.strip_prefix(&p) {
                        let rel_str = rel.to_string_lossy().replace('\\', "/");
                        items.push((ep.to_path_buf(), format!("{root_name}/{rel_str}")));
                    }
                }
            }
        }
    }
    if items.is_empty() {
        return Err("没有可打包的文件".into());
    }
    Ok(items)
}

pub fn pack_archive(opts: PackOptions) -> Result<PackResult, String> {
    let entries = collect_pack_entries(&opts.inputs)?;
    let out_path = PathBuf::from(&opts.output_path);
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("创建输出目录失败: {e}"))?;
        }
    }

    let pw = opts.password.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let fmt = opts.format.to_lowercase();
    let file_count = entries.len();

    match fmt.as_str() {
        "zip" => {
            let file = File::create(&out_path).map_err(|e| format!("创建 ZIP 失败: {e}"))?;
            let mut writer = ZipWriter::new(BufWriter::new(file));
            let base_opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            let file_opts = if let Some(password) = pw {
                base_opts.with_aes_encryption(AesMode::Aes256, password)
            } else {
                base_opts
            };
            for (src, rel_name) in &entries {
                writer
                    .start_file(rel_name, file_opts)
                    .map_err(|e| format!("写入 ZIP 条目失败: {e}"))?;
                let mut f = File::open(src).map_err(|e| format!("读取源文件失败: {e}"))?;
                io::copy(&mut f, &mut writer).map_err(|e| format!("压缩写入失败: {e}"))?;
            }
            writer
                .finish()
                .map_err(|e| format!("完成 ZIP 归档失败: {e}"))?;
        }
        "7z" => {
            let mut sz = SevenZWriter::create(&out_path)
                .map_err(|e| format!("创建 7z 失败: {e}"))?;
            if let Some(password) = pw {
                sz.set_content_methods(vec![
                    sevenz_rust::AesEncoderOptions::new(Password::from(password)).into(),
                    sevenz_rust::SevenZMethod::LZMA2.into(),
                ]);
            }
            for (src, rel_name) in &entries {
                let entry = SevenZArchiveEntry::from_path(src, rel_name.clone());
                let f = File::open(src).map_err(|e| format!("读取源文件失败: {e}"))?;
                sz.push_archive_entry(entry, Some(f))
                    .map_err(|e| format!("写入 7z 条目失败: {e}"))?;
            }
            sz.finish().map_err(|e| format!("完成 7z 归档失败: {e}"))?;
        }
        "tar" => {
            let file = File::create(&out_path).map_err(|e| format!("创建 TAR 失败: {e}"))?;
            let mut builder = tar::Builder::new(BufWriter::new(file));
            for (src, rel_name) in &entries {
                builder
                    .append_path_with_name(src, rel_name)
                    .map_err(|e| format!("写入 TAR 失败: {e}"))?;
            }
            builder.finish().map_err(|e| format!("完成 TAR 失败: {e}"))?;
        }
        "tar.gz" => {
            let file = File::create(&out_path).map_err(|e| format!("创建 TAR.GZ 失败: {e}"))?;
            let enc = GzEncoder::new(BufWriter::new(file), Compression::default());
            let mut builder = tar::Builder::new(enc);
            for (src, rel_name) in &entries {
                builder
                    .append_path_with_name(src, rel_name)
                    .map_err(|e| format!("写入 TAR.GZ 失败: {e}"))?;
            }
            let enc = builder.into_inner().map_err(|e| format!("完成 TAR 失败: {e}"))?;
            enc.finish().map_err(|e| format!("完成 Gzip 失败: {e}"))?;
        }
        "tar.xz" => {
            let mut tar_bytes = Vec::new();
            {
                let mut builder = tar::Builder::new(&mut tar_bytes);
                for (src, rel_name) in &entries {
                    builder
                        .append_path_with_name(src, rel_name)
                        .map_err(|e| format!("写入 TAR 失败: {e}"))?;
                }
                builder.finish().map_err(|e| format!("完成 TAR 失败: {e}"))?;
            }
            let file = File::create(&out_path).map_err(|e| format!("创建 TAR.XZ 失败: {e}"))?;
            let mut writer = BufWriter::new(file);
            let mut cursor = io::Cursor::new(tar_bytes);
            lzma_rs::xz_compress(&mut cursor, &mut writer)
                .map_err(|e| format!("XZ 压缩失败: {e}"))?;
            writer.flush().map_err(|e| format!("刷新输出失败: {e}"))?;
        }
        other => return Err(format!("不支持的打包格式: {other}")),
    }

    let size_bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    Ok(PackResult {
        output: out_path.to_string_lossy().to_string(),
        file_count,
        size_bytes,
        message: format!("已打包 {file_count} 个文件到 {}", out_path.display()),
    })
}
