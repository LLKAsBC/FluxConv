use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BinaryLocation {
    pub path: String,
    pub source: String, // "bundled" | "dev-bundled" | "android-jni" | "system" | "missing"
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub platform: String,
    pub arch: String,
    pub ffmpeg: BinaryLocation,
    pub ffprobe: BinaryLocation,
    pub pdfium: BinaryLocation,
    pub hw_encoders: Vec<String>,
}

fn target_triple_suffix() -> &'static str {
    if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        "x86_64-unknown-linux-gnu"
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        "aarch64-unknown-linux-gnu"
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        "x86_64-pc-windows-msvc"
    } else if cfg!(all(target_os = "windows", target_arch = "aarch64")) {
        "aarch64-pc-windows-msvc"
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "aarch64-apple-darwin"
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        "x86_64-apple-darwin"
    } else {
        ""
    }
}

fn exe_ext() -> &'static str {
    if cfg!(target_os = "windows") {
        ".exe"
    } else {
        ""
    }
}

fn probe_command_version(bin: &Path) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("-version");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    stdout.lines().next().map(|s| s.trim().to_string())
}

fn find_in_path(name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    let bin_name = format!("{}{}", name, exe_ext());
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(&bin_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// 按优先级定位内置/开发/Android/系统 FFmpeg 或 ffprobe
pub fn resolve_binary(app: &AppHandle, base_name: &str) -> BinaryLocation {
    // 1. Android: jniLibs 中以 libffmpeg.so / libffprobe.so 形式存放于 nativeLibraryDir
    #[cfg(target_os = "android")]
    {
        let so_name = format!("lib{}.so", base_name);
        if let Ok(native_dir) = std::env::var("FLUXCONV_NATIVE_LIB_DIR") {
            let candidate = PathBuf::from(native_dir).join(&so_name);
            if candidate.is_file() {
                let version = probe_command_version(&candidate);
                return BinaryLocation {
                    path: candidate.to_string_lossy().to_string(),
                    source: "android-jni".into(),
                    version,
                };
            }
        }
        // Fallback: 尝试读取 /proc/self/maps 查找 nativeLibraryDir
        if let Ok(maps) = std::fs::read_to_string("/proc/self/maps") {
            for line in maps.lines() {
                if let Some(pos) = line.find("/lib/") {
                    let path_part = line[line.find('/').unwrap_or(pos)..].trim();
                    if let Some(parent) = Path::new(path_part).parent() {
                        let candidate = parent.join(&so_name);
                        if candidate.is_file() {
                            let version = probe_command_version(&candidate);
                            return BinaryLocation {
                                path: candidate.to_string_lossy().to_string(),
                                source: "android-jni".into(),
                                version,
                            };
                        }
                    }
                }
            }
        }
    }

    let plain_name = format!("{}{}", base_name, exe_ext());
    let triple_name = format!("{}-{}{}", base_name, target_triple_suffix(), exe_ext());

    // 2. 生产打包 sidecar：通常与主程序位于同一目录
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            for name in [&plain_name, &triple_name] {
                let candidate = exe_dir.join(name);
                if candidate.is_file() {
                    let version = probe_command_version(&candidate);
                    return BinaryLocation {
                        path: candidate.to_string_lossy().to_string(),
                        source: "bundled".into(),
                        version,
                    };
                }
            }

            // 3. 开发模式：从 target/debug 向上查找 src-tauri/binaries/
            for ancestor in exe_dir.ancestors().take(4) {
                for rel in ["binaries", "src-tauri/binaries"] {
                    for name in [&triple_name, &plain_name] {
                        let candidate = ancestor.join(rel).join(name);
                        if candidate.is_file() {
                            let version = probe_command_version(&candidate);
                            return BinaryLocation {
                                path: candidate.to_string_lossy().to_string(),
                                source: "dev-bundled".into(),
                                version,
                            };
                        }
                    }
                }
            }
        }
    }

    // 4. resource_dir 中检查
    if let Ok(res_dir) = app.path().resource_dir() {
        for sub in ["", "binaries"] {
            for name in [&plain_name, &triple_name] {
                let candidate = if sub.is_empty() {
                    res_dir.join(name)
                } else {
                    res_dir.join(sub).join(name)
                };
                if candidate.is_file() {
                    let version = probe_command_version(&candidate);
                    return BinaryLocation {
                        path: candidate.to_string_lossy().to_string(),
                        source: "bundled".into(),
                        version,
                    };
                }
            }
        }
    }

    // 5. 回退到系统 PATH
    if let Some(sys_path) = find_in_path(base_name) {
        let version = probe_command_version(&sys_path);
        return BinaryLocation {
            path: sys_path.to_string_lossy().to_string(),
            source: "system".into(),
            version,
        };
    }

    BinaryLocation {
        path: String::new(),
        source: "missing".into(),
        version: None,
    }
}

/// 定位 Pdfium 动态库（libpdfium.so / pdfium.dll）
pub fn resolve_pdfium(app: &AppHandle) -> BinaryLocation {
    let lib_name = if cfg!(target_os = "windows") {
        "pdfium.dll"
    } else if cfg!(target_os = "macos") {
        "libpdfium.dylib"
    } else {
        "libpdfium.so"
    };

    #[cfg(target_os = "android")]
    {
        if let Ok(native_dir) = std::env::var("FLUXCONV_NATIVE_LIB_DIR") {
            let candidate = PathBuf::from(native_dir).join(lib_name);
            if candidate.is_file() {
                return BinaryLocation {
                    path: candidate.to_string_lossy().to_string(),
                    source: "android-jni".into(),
                    version: Some("Pdfium (Android JNI)".into()),
                };
            }
        }
    }

    // 1. Tauri resource_dir (打包后位置)
    if let Ok(res_dir) = app.path().resource_dir() {
        for rel in ["pdfium", "resources/pdfium", ""] {
            let candidate = if rel.is_empty() {
                res_dir.join(lib_name)
            } else {
                res_dir.join(rel).join(lib_name)
            };
            if candidate.is_file() {
                return BinaryLocation {
                    path: candidate.to_string_lossy().to_string(),
                    source: "bundled".into(),
                    version: Some("Pdfium".into()),
                };
            }
        }
    }

    // 2. 与主程序同级或开发目录 src-tauri/resources/pdfium/
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let beside = exe_dir.join(lib_name);
            if beside.is_file() {
                return BinaryLocation {
                    path: beside.to_string_lossy().to_string(),
                    source: "bundled".into(),
                    version: Some("Pdfium".into()),
                };
            }
            for ancestor in exe_dir.ancestors().take(4) {
                for rel in ["resources/pdfium", "src-tauri/resources/pdfium"] {
                    let candidate = ancestor.join(rel).join(lib_name);
                    if candidate.is_file() {
                        return BinaryLocation {
                            path: candidate.to_string_lossy().to_string(),
                            source: "dev-bundled".into(),
                            version: Some("Pdfium".into()),
                        };
                    }
                }
            }
        }
    }

    // 3. 系统库目录兜底
    for sys_dir in ["/usr/lib64", "/usr/lib", "/usr/local/lib"] {
        let candidate = Path::new(sys_dir).join(lib_name);
        if candidate.is_file() {
            return BinaryLocation {
                path: candidate.to_string_lossy().to_string(),
                source: "system".into(),
                version: Some("Pdfium (System)".into()),
            };
        }
    }

    BinaryLocation {
        path: String::new(),
        source: "missing".into(),
        version: None,
    }
}

/// 检测 FFmpeg 支持的硬件编码器（并结合设备可用性过滤）
pub fn detect_hw_encoders(ffmpeg_path: &str) -> Vec<String> {
    if ffmpeg_path.is_empty() {
        return Vec::new();
    }
    let mut cmd = Command::new(ffmpeg_path);
    cmd.args(["-hide_banner", "-encoders"]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let Ok(out) = cmd.output() else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&out.stdout);

    let candidates = [
        "h264_nvenc",
        "hevc_nvenc",
        "av1_nvenc",
        "h264_vaapi",
        "hevc_vaapi",
        "av1_vaapi",
        "vp9_vaapi",
        "h264_qsv",
        "hevc_qsv",
        "av1_qsv",
        "h264_amf",
        "hevc_amf",
        "av1_amf",
        "h264_mediacodec",
        "hevc_mediacodec",
    ];

    let has_vaapi_device = Path::new("/dev/dri/renderD128").exists();
    let has_nvidia = Path::new("/dev/nvidia0").exists() || cfg!(target_os = "windows");

    candidates
        .iter()
        .filter(|&&enc| {
            if !text.contains(enc) {
                return false;
            }
            if cfg!(target_os = "linux") {
                if enc.ends_with("_vaapi") && !has_vaapi_device {
                    return false;
                }
                if enc.ends_with("_nvenc") && !has_nvidia {
                    return false;
                }
            }
            true
        })
        .map(|s| s.to_string())
        .collect()
}

pub fn get_engine_status(app: &AppHandle) -> EngineStatus {
    let ffmpeg = resolve_binary(app, "ffmpeg");
    let ffprobe = resolve_binary(app, "ffprobe");
    let pdfium = resolve_pdfium(app);
    let hw_encoders = detect_hw_encoders(&ffmpeg.path);

    EngineStatus {
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        ffmpeg,
        ffprobe,
        pdfium,
        hw_encoders,
    }
}
