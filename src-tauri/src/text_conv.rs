use pulldown_cmark::{html, Options, Parser};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextConvertOptions {
    pub from_format: String, // "markdown" | "html" | "json" | "yaml" | "toml" | "csv"
    pub to_format: String,
    pub pretty: bool,
    pub standalone_html: bool,
    pub overwrite_mode: String, // "skip" | "overwrite" | "rename"
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchFileResult {
    pub input: String,
    pub output: Option<String>,
    pub status: String, // "done" | "skipped" | "error"
    pub message: Option<String>,
}

fn wrap_standalone_html(body: &str, title: &str) -> String {
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title}</title>
  <style>
    :root {{ color-scheme: light dark; }}
    body {{
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      line-height: 1.65;
      max-width: 820px;
      margin: 2rem auto;
      padding: 0 1.25rem;
    }}
    pre, code {{ font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }}
    pre {{ padding: 0.9rem 1rem; border-radius: 8px; overflow-x: auto; background: rgba(127,127,127,0.12); }}
    code {{ padding: 0.12rem 0.3rem; border-radius: 4px; background: rgba(127,127,127,0.12); }}
    pre code {{ padding: 0; background: transparent; }}
    table {{ border-collapse: collapse; width: 100%; margin: 1rem 0; }}
    th, td {{ border: 1px solid rgba(127,127,127,0.35); padding: 0.45rem 0.7rem; text-align: left; }}
    blockquote {{ border-left: 3px solid #22c55e; margin-left: 0; padding-left: 1rem; opacity: 0.85; }}
  </style>
</head>
<body>
{body}
</body>
</html>"#
    )
}

fn parse_csv_to_json(input: &str) -> Result<Value, String> {
    let mut rdr = csv::ReaderBuilder::new()
        .has_headers(true)
        .from_reader(input.as_bytes());
    let headers: Vec<String> = rdr
        .headers()
        .map_err(|e| format!("解析 CSV 表头失败: {e}"))?
        .iter()
        .map(|s| s.to_string())
        .collect();

    let mut rows = Vec::new();
    for rec in rdr.records() {
        let record = rec.map_err(|e| format!("解析 CSV 行失败: {e}"))?;
        let mut obj = serde_json::Map::new();
        for (idx, key) in headers.iter().enumerate() {
            let val = record.get(idx).unwrap_or("");
            // 智能保留数字/布尔值，否则字符串
            let parsed = if val.eq_ignore_ascii_case("true") {
                Value::Bool(true)
            } else if val.eq_ignore_ascii_case("false") {
                Value::Bool(false)
            } else if let Ok(n) = val.parse::<i64>() {
                Value::Number(n.into())
            } else if let Ok(f) = val.parse::<f64>() {
                serde_json::Number::from_f64(f)
                    .map(Value::Number)
                    .unwrap_or_else(|| Value::String(val.to_string()))
            } else {
                Value::String(val.to_string())
            };
            obj.insert(key.clone(), parsed);
        }
        rows.push(Value::Object(obj));
    }
    Ok(Value::Array(rows))
}

fn json_to_csv(val: &Value) -> Result<String, String> {
    let arr = match val {
        Value::Array(a) => a.clone(),
        Value::Object(_) => vec![val.clone()],
        _ => return Err("转为 CSV 需要对象数组（例如 [{...}, {...}]）或单个对象".into()),
    };
    if arr.is_empty() {
        return Ok(String::new());
    }

    let mut header_set = BTreeSet::new();
    for item in &arr {
        if let Value::Object(map) = item {
            for k in map.keys() {
                header_set.insert(k.clone());
            }
        } else {
            return Err("CSV 转换要求数组中每个元素都是对象".into());
        }
    }
    let headers: Vec<String> = header_set.into_iter().collect();

    let mut wtr = csv::Writer::from_writer(Vec::new());
    wtr.write_record(&headers)
        .map_err(|e| format!("写入 CSV 表头失败: {e}"))?;

    for item in &arr {
        if let Value::Object(map) = item {
            let row: Vec<String> = headers
                .iter()
                .map(|h| match map.get(h) {
                    None | Some(Value::Null) => String::new(),
                    Some(Value::String(s)) => s.clone(),
                    Some(other) => other.to_string(),
                })
                .collect();
            wtr.write_record(&row)
                .map_err(|e| format!("写入 CSV 行失败: {e}"))?;
        }
    }

    let bytes = wtr
        .into_inner()
        .map_err(|e| format!("刷新 CSV 缓冲失败: {e}"))?;
    String::from_utf8(bytes).map_err(|e| format!("UTF-8 编码错误: {e}"))
}

fn parse_structured(input: &str, fmt: &str) -> Result<Value, String> {
    match fmt {
        "json" => serde_json::from_str(input).map_err(|e| format!("JSON 解析失败: {e}")),
        "yaml" => serde_yaml::from_str(input).map_err(|e| format!("YAML 解析失败: {e}")),
        "toml" => {
            let t: toml::Value =
                toml::from_str(input).map_err(|e| format!("TOML 解析失败: {e}"))?;
            serde_json::to_value(t).map_err(|e| format!("TOML 转值失败: {e}"))
        }
        "csv" => parse_csv_to_json(input),
        _ => Err(format!("不支持的源数据格式: {fmt}")),
    }
}

fn emit_structured(val: &Value, fmt: &str, pretty: bool) -> Result<String, String> {
    match fmt {
        "json" => {
            if pretty {
                serde_json::to_string_pretty(val).map_err(|e| format!("JSON 输出失败: {e}"))
            } else {
                serde_json::to_string(val).map_err(|e| format!("JSON 输出失败: {e}"))
            }
        }
        "yaml" => serde_yaml::to_string(val).map_err(|e| format!("YAML 输出失败: {e}")),
        "toml" => {
            // TOML 根节点必须是 table；若为数组则自动包裹在 items 下
            let wrapped = match val {
                Value::Object(_) => val.clone(),
                other => serde_json::json!({ "items": other }),
            };
            let t: toml::Value =
                serde_json::to_value(wrapped)
                    .and_then(serde_json::from_value)
                    .map_err(|e| format!("转为 TOML 失败（可能包含 null 值）: {e}"))?;
            if pretty {
                toml::to_string_pretty(&t).map_err(|e| format!("TOML 输出失败: {e}"))
            } else {
                toml::to_string(&t).map_err(|e| format!("TOML 输出失败: {e}"))
            }
        }
        "csv" => json_to_csv(val),
        _ => Err(format!("不支持的目标数据格式: {fmt}")),
    }
}

pub fn convert_text_content(
    input: &str,
    options: &TextConvertOptions,
    title: &str,
) -> Result<String, String> {
    let from = options.from_format.to_lowercase();
    let to = options.to_format.to_lowercase();

    match (from.as_str(), to.as_str()) {
        ("markdown", "html") => {
            let mut md_opts = Options::empty();
            md_opts.insert(Options::ENABLE_TABLES);
            md_opts.insert(Options::ENABLE_STRIKETHROUGH);
            md_opts.insert(Options::ENABLE_TASKLISTS);
            md_opts.insert(Options::ENABLE_FOOTNOTES);
            let parser = Parser::new_ext(input, md_opts);
            let mut html_out = String::new();
            html::push_html(&mut html_out, parser);
            if options.standalone_html {
                Ok(wrap_standalone_html(&html_out, title))
            } else {
                Ok(html_out)
            }
        }
        ("html", "markdown") => {
            htmd::convert(input).map_err(|e| format!("HTML 转 Markdown 失败: {e}"))
        }
        ("markdown", "markdown") | ("html", "html") => Ok(input.to_string()),
        (f, t)
            if matches!(f, "json" | "yaml" | "toml" | "csv")
                && matches!(t, "json" | "yaml" | "toml" | "csv") =>
        {
            let val = parse_structured(input, f)?;
            emit_structured(&val, t, options.pretty)
        }
        _ => Err(format!("不支持从 {from} 转换到 {to}")),
    }
}

fn extension_for_text(fmt: &str) -> &'static str {
    match fmt {
        "markdown" => "md",
        "html" => "html",
        "json" => "json",
        "yaml" => "yaml",
        "toml" => "toml",
        "csv" => "csv",
        _ => "txt",
    }
}

pub fn resolve_output_path(
    src: &Path,
    ext: &str,
    output_dir: &Option<String>,
    overwrite_mode: &str,
    is_batch: bool,
) -> Result<Option<PathBuf>, String> {
    let src_str = src.to_string_lossy();
    let in_android_cache = src_str.contains("flux_imports");

    let out_dir = match output_dir.as_deref().map(str::trim) {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => {
            if in_android_cache {
                if let Ok(default_dir) = std::env::var("FLUXCONV_DEFAULT_OUTPUT_DIR") {
                    if !default_dir.trim().is_empty() {
                        let base = PathBuf::from(default_dir);
                        if is_batch { base.join("FCoutput") } else { base }
                    } else {
                        let parent = src.parent().unwrap_or_else(|| Path::new("."));
                        if is_batch { parent.join("FCoutput") } else { parent.to_path_buf() }
                    }
                } else {
                    let parent = src.parent().unwrap_or_else(|| Path::new("."));
                    if is_batch { parent.join("FCoutput") } else { parent.to_path_buf() }
                }
            } else {
                let parent = src.parent().unwrap_or_else(|| Path::new("."));
                // 多个文件在同目录新建 FCoutput；单文件直接输出在同目录改后缀
                if is_batch {
                    parent.join("FCoutput")
                } else {
                    parent.to_path_buf()
                }
            }
        }
    };
    fs::create_dir_all(&out_dir).map_err(|e| format!("无法创建输出目录 ({}): {e}", out_dir.display()))?;

    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("output");
    let mut base = out_dir.join(format!("{stem}.{ext}"));

    // 单文件同目录且后缀相同时，严禁原地覆盖正在读取的源文件，自动追加 _fc
    if base == src {
        base = out_dir.join(format!("{stem}_fc.{ext}"));
    }

    if !base.exists() || overwrite_mode == "overwrite" {
        return Ok(Some(base));
    }
    if overwrite_mode == "skip" {
        return Ok(None);
    }
    // rename
    for idx in 1..10000 {
        let candidate = out_dir.join(format!("{stem}_{idx}.{ext}"));
        if candidate != src && !candidate.exists() {
            return Ok(Some(candidate));
        }
    }
    Err("无法生成不冲突的输出文件名".into())
}

pub fn convert_text_files(
    files: Vec<String>,
    options: TextConvertOptions,
) -> Vec<BatchFileResult> {
    let ext = extension_for_text(&options.to_format.to_lowercase());
    let is_batch = files.len() > 1;
    files
        .into_iter()
        .map(|file| {
            let src = PathBuf::from(&file);
            let title = src
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Document")
                .to_string();

            let dst = match resolve_output_path(&src, ext, &options.output_dir, &options.overwrite_mode, is_batch) {
                Ok(Some(p)) => p,
                Ok(None) => {
                    return BatchFileResult {
                        input: file,
                        output: None,
                        status: "skipped".into(),
                        message: Some("目标文件已存在，已跳过".into()),
                    };
                }
                Err(e) => {
                    return BatchFileResult {
                        input: file,
                        output: None,
                        status: "error".into(),
                        message: Some(e),
                    };
                }
            };

            let content = match fs::read_to_string(&src) {
                Ok(c) => c,
                Err(e) => {
                    return BatchFileResult {
                        input: file,
                        output: None,
                        status: "error".into(),
                        message: Some(format!("读取文件失败: {e}")),
                    };
                }
            };

            match convert_text_content(&content, &options, &title) {
                Ok(converted) => match fs::write(&dst, converted) {
                    Ok(_) => BatchFileResult {
                        input: file,
                        output: Some(dst.to_string_lossy().to_string()),
                        status: "done".into(),
                        message: None,
                    },
                    Err(e) => BatchFileResult {
                        input: file,
                        output: None,
                        status: "error".into(),
                        message: Some(format!("写入文件失败: {e}")),
                    },
                },
                Err(e) => BatchFileResult {
                    input: file,
                    output: None,
                    status: "error".into(),
                    message: Some(e),
                },
            }
        })
        .collect()
}
