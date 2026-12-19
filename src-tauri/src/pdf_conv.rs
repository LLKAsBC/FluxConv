use crate::engine::resolve_pdfium;
use crate::image_conv::{load_any_image, save_encoded_image, SimpleProgressEvent};
use image::codecs::jpeg::JpegEncoder;
use image::GenericImageView;
use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use pdfium_render::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfToImagesOptions {
    pub input_pdf: String,
    pub output_dir: Option<String>,
    pub format: String, // "png" | "jpg" | "webp"
    pub dpi: u32,       // 72..=300
    pub quality: u8,    // 1..=100
    pub page_range: Option<String>, // 例如 "1-3, 5"；空表示全部页
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagesToPdfOptions {
    pub inputs: Vec<String>,
    pub output_path: String,
    pub page_size: String, // "auto" | "a4" | "letter"
    pub margin_pt: f32,    // 0..72
    pub jpeg_quality: u8,  // 50..=100
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfMergeOptions {
    pub inputs: Vec<String>,
    pub output_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSplitOptions {
    pub input_pdf: String,
    pub output_dir: Option<String>,
    pub mode: String, // "each_page" | "extract_range"
    pub page_range: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOperationResult {
    pub outputs: Vec<String>,
    pub page_count: usize,
    pub message: String,
}

/// 解析形如 "1-3, 5, 8-10" 的 1-based 页码范围
fn parse_page_range(range_str: Option<&str>, total_pages: usize) -> Result<Vec<usize>, String> {
    let s = range_str.unwrap_or("").trim();
    if s.is_empty() {
        return Ok((1..=total_pages).collect());
    }
    let mut selected = BTreeSet::new();
    for part in s.split(|c| c == ',' || c == '，' || c == ';') {
        let token = part.trim();
        if token.is_empty() {
            continue;
        }
        if let Some((a, b)) = token.split_once('-') {
            let start: usize = a
                .trim()
                .parse()
                .map_err(|_| format!("无效的页码范围起点: '{token}'"))?;
            let end: usize = b
                .trim()
                .parse()
                .map_err(|_| format!("无效的页码范围终点: '{token}'"))?;
            if start == 0 || end == 0 || start > end {
                return Err(format!("无效页码范围: '{token}'"));
            }
            for p in start..=end.min(total_pages) {
                selected.insert(p);
            }
        } else {
            let page: usize = token
                .parse()
                .map_err(|_| format!("无效页码: '{token}'"))?;
            if page == 0 || page > total_pages {
                return Err(format!("页码 {page} 超出总页数 ({total_pages})"));
            }
            selected.insert(page);
        }
    }
    if selected.is_empty() {
        return Err("页码范围未匹配到任何有效页面".into());
    }
    Ok(selected.into_iter().collect())
}

fn init_pdfium(app: &AppHandle) -> Result<Pdfium, String> {
    let loc = resolve_pdfium(app);
    if !loc.path.is_empty() {
        if let Ok(bindings) = Pdfium::bind_to_library(&loc.path) {
            return Ok(Pdfium::new(bindings));
        }
    }
    Pdfium::bind_to_system_library()
        .map(Pdfium::new)
        .map_err(|e| {
            format!(
                "未能加载 Pdfium 动态库（PDF 转图片依赖 libpdfium）：{e}。请运行 `pnpm fetch-binaries` 下载对应平台 Pdfium。"
            )
        })
}

pub fn pdf_to_images(
    app: &AppHandle,
    job_id: &str,
    opts: PdfToImagesOptions,
) -> Result<PdfOperationResult, String> {
    let src = PathBuf::from(&opts.input_pdf);
    if !src.is_file() {
        return Err("输入 PDF 文件不存在".into());
    }
    let pdfium = init_pdfium(app)?;
    let doc = pdfium
        .load_pdf_from_file(&src, None)
        .map_err(|e| format!("打开 PDF 失败: {e}"))?;

    let total_pages = doc.pages().len() as usize;
    if total_pages == 0 {
        return Err("该 PDF 没有任何页面".into());
    }
    let selected = parse_page_range(opts.page_range.as_deref(), total_pages)?;

    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("pdf");
    let out_dir = match opts.output_dir.as_deref().map(str::trim) {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => {
            if cfg!(target_os = "android") || src.to_string_lossy().contains("flux_imports") {
                if let Ok(base) = std::env::var("FLUXCONV_DEFAULT_OUTPUT_DIR") {
                    PathBuf::from(base).join(format!("{stem}_pages"))
                } else {
                    src.parent()
                        .unwrap_or_else(|| Path::new("."))
                        .join(format!("{stem}_pages"))
                }
            } else {
                src.parent()
                    .unwrap_or_else(|| Path::new("."))
                    .join(format!("{stem}_pages"))
            }
        }
    };
    fs::create_dir_all(&out_dir).map_err(|e| format!("创建输出目录失败: {e}"))?;

    let dpi = opts.dpi.clamp(72, 600) as f32;
    let scale = dpi / 72.0;
    let fmt = opts.format.to_lowercase();
    let ext = if fmt == "jpeg" { "jpg" } else { fmt.as_str() };
    let mut outputs = Vec::with_capacity(selected.len());

    for (idx, page_num) in selected.iter().enumerate() {
        let _ = app.emit(
            "fluxconv://simple-progress",
            SimpleProgressEvent {
                module: "pdf".into(),
                job_id: job_id.to_string(),
                file_index: idx,
                total_files: selected.len(),
                current_file: format!("第 {page_num} 页 / 共 {total_pages} 页"),
                percent: (idx as f64 / selected.len() as f64) * 100.0,
                status: "running".into(),
            },
        );

        let page = doc
            .pages()
            .get((*page_num - 1) as u16)
            .map_err(|e| format!("读取第 {page_num} 页失败: {e}"))?;

        let target_w = ((page.width().value * scale).round() as i32).max(16);
        let render_cfg = PdfRenderConfig::new()
            .set_target_width(target_w)
            .render_form_data(true)
            .render_annotations(true);

        let bitmap = page
            .render_with_config(&render_cfg)
            .map_err(|e| format!("渲染第 {page_num} 页失败: {e}"))?;
        let dyn_img = bitmap.as_image();

        let dst = out_dir.join(format!("{stem}_p{page_num:03}.{ext}"));
        save_encoded_image(app, &dyn_img, &dst, &fmt, opts.quality)?;
        outputs.push(dst.to_string_lossy().to_string());
    }

    let _ = app.emit(
        "fluxconv://simple-progress",
        SimpleProgressEvent {
            module: "pdf".into(),
            job_id: job_id.to_string(),
            file_index: selected.len(),
            total_files: selected.len(),
            current_file: String::new(),
            percent: 100.0,
            status: "done".into(),
        },
    );

    Ok(PdfOperationResult {
        page_count: outputs.len(),
        message: format!("成功导出 {} 页图片到 {}", outputs.len(), out_dir.display()),
        outputs,
    })
}

pub fn images_to_pdf(
    app: &AppHandle,
    opts: ImagesToPdfOptions,
) -> Result<PdfOperationResult, String> {
    if opts.inputs.is_empty() {
        return Err("请至少选择一张图片".into());
    }
    let out_path = PathBuf::from(&opts.output_path);
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("创建输出目录失败: {e}"))?;
        }
    }

    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let mut page_ids: Vec<Object> = Vec::new();
    let quality = opts.jpeg_quality.clamp(30, 100);
    let margin = opts.margin_pt.clamp(0.0, 100.0);

    for img_path_str in &opts.inputs {
        let img = load_any_image(app, Path::new(img_path_str), 2.0)?;
        let (img_w, img_h) = img.dimensions();
        let rgb = img.to_rgb8();

        // 以 JPEG 流嵌入 PDF，保持轻巧且通用兼容
        let mut jpeg_bytes = Vec::new();
        {
            let mut enc = JpegEncoder::new_with_quality(&mut jpeg_bytes, quality);
            enc.encode_image(&rgb)
                .map_err(|e| format!("压缩嵌入图片失败: {e}"))?;
        }

        let (page_w, page_h) = match opts.page_size.as_str() {
            "a4" => (595.28_f32, 841.89_f32),
            "letter" => (612.0_f32, 792.0_f32),
            _ => {
                // auto: 按 150 DPI 映射到合理 PDF 点尺寸
                let scale = 72.0 / 150.0;
                (
                    (img_w as f32 * scale).max(72.0) + margin * 2.0,
                    (img_h as f32 * scale).max(72.0) + margin * 2.0,
                )
            }
        };

        let avail_w = (page_w - margin * 2.0).max(16.0);
        let avail_h = (page_h - margin * 2.0).max(16.0);
        let img_ratio = img_w as f32 / img_h as f32;
        let box_ratio = avail_w / avail_h;

        let (draw_w, draw_h) = if img_ratio > box_ratio {
            (avail_w, avail_w / img_ratio)
        } else {
            (avail_h * img_ratio, avail_h)
        };
        let draw_x = (page_w - draw_w) / 2.0;
        let draw_y = (page_h - draw_h) / 2.0;

        let img_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => img_w as i64,
                "Height" => img_h as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            },
            jpeg_bytes,
        );
        let img_id = doc.add_object(img_stream);

        let content = Content {
            operations: vec![
                Operation::new("q", vec![]),
                Operation::new(
                    "cm",
                    vec![
                        draw_w.into(),
                        0.into(),
                        0.into(),
                        draw_h.into(),
                        draw_x.into(),
                        draw_y.into(),
                    ],
                ),
                Operation::new("Do", vec![Object::Name(b"Im0".to_vec())]),
                Operation::new("Q", vec![]),
            ],
        };
        let content_id = doc.add_object(Stream::new(
            dictionary! {},
            content
                .encode()
                .map_err(|e| format!("编码 PDF 页面流失败: {e}"))?,
        ));

        let resources = dictionary! {
            "XObject" => dictionary! {
                "Im0" => img_id,
            }
        };

        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), page_w.into(), page_h.into()],
            "Contents" => content_id,
            "Resources" => resources,
        });
        page_ids.push(page_id.into());
    }

    let pages = dictionary! {
        "Type" => "Pages",
        "Kids" => page_ids.clone(),
        "Count" => page_ids.len() as i64,
    };
    doc.objects.insert(pages_id, Object::Dictionary(pages));

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);
    doc.compress();
    doc.save(&out_path)
        .map_err(|e| format!("保存 PDF 失败: {e}"))?;

    Ok(PdfOperationResult {
        outputs: vec![out_path.to_string_lossy().to_string()],
        page_count: page_ids.len(),
        message: format!("已将 {} 张图片合并为 PDF", page_ids.len()),
    })
}

pub fn merge_pdfs(opts: PdfMergeOptions) -> Result<PdfOperationResult, String> {
    if opts.inputs.len() < 2 {
        return Err("合并 PDF 至少需要 2 个 PDF 文件".into());
    }
    let out_path = PathBuf::from(&opts.output_path);
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("创建输出目录失败: {e}"))?;
        }
    }

    let mut max_id = 1u32;
    let mut documents_pages: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut documents_objects: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut merged = Document::with_version("1.5");

    for path_str in &opts.inputs {
        let mut doc =
            Document::load(path_str).map_err(|e| format!("读取 PDF 失败 ({path_str}): {e}"))?;
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;

        for (_, object_id) in doc.get_pages() {
            if let Ok(obj) = doc.get_object(object_id) {
                documents_pages.insert(object_id, obj.to_owned());
            }
        }
        documents_objects.extend(doc.objects);
    }

    let mut catalog_object: Option<(ObjectId, Object)> = None;
    let mut pages_object: Option<(ObjectId, Object)> = None;

    for (object_id, object) in documents_objects.iter() {
        match object.type_name().unwrap_or(b"") {
            b"Catalog" => {
                if catalog_object.is_none() {
                    catalog_object = Some((*object_id, object.clone()));
                }
            }
            b"Pages" => {
                if let Ok(dict) = object.as_dict() {
                    let mut dict = dict.clone();
                    if let Some((_, ref existing)) = pages_object {
                        if let Ok(old_dict) = existing.as_dict() {
                            dict.extend(old_dict);
                        }
                    }
                    pages_object = Some((
                        pages_object.map(|(id, _)| id).unwrap_or(*object_id),
                        Object::Dictionary(dict),
                    ));
                }
            }
            b"Page" | b"Outlines" | b"Outline" => {}
            _ => {
                merged.objects.insert(*object_id, object.clone());
            }
        }
    }

    let (pages_id, pages_obj) = pages_object.ok_or_else(|| "合并失败：未找到有效的 PDF 页面树".to_string())?;
    let (catalog_id, catalog_obj) = catalog_object.ok_or_else(|| "合并失败：未找到有效的 PDF Catalog".to_string())?;

    for (object_id, object) in documents_pages.iter() {
        if let Ok(dict) = object.as_dict() {
            let mut dict = dict.clone();
            dict.set("Parent", pages_id);
            merged.objects.insert(*object_id, Object::Dictionary(dict));
        }
    }

    let mut pages_dict = pages_obj
        .as_dict()
        .map_err(|_| "Pages 对象格式错误".to_string())?
        .clone();
    pages_dict.set("Count", documents_pages.len() as u32);
    pages_dict.set(
        "Kids",
        documents_pages
            .keys()
            .map(|id| Object::Reference(*id))
            .collect::<Vec<_>>(),
    );
    merged
        .objects
        .insert(pages_id, Object::Dictionary(pages_dict));

    let mut catalog_dict = catalog_obj
        .as_dict()
        .map_err(|_| "Catalog 对象格式错误".to_string())?
        .clone();
    catalog_dict.set("Pages", pages_id);
    catalog_dict.remove(b"Outlines");
    merged
        .objects
        .insert(catalog_id, Object::Dictionary(catalog_dict));

    merged.trailer.set("Root", catalog_id);
    merged.max_id = merged.objects.len() as u32;
    merged.renumber_objects();
    merged.adjust_zero_pages();
    merged.compress();
    merged
        .save(&out_path)
        .map_err(|e| format!("保存合并后的 PDF 失败: {e}"))?;

    Ok(PdfOperationResult {
        outputs: vec![out_path.to_string_lossy().to_string()],
        page_count: documents_pages.len(),
        message: format!(
            "已将 {} 个 PDF 合并为 {} 页文件",
            opts.inputs.len(),
            documents_pages.len()
        ),
    })
}

pub fn split_pdf(opts: PdfSplitOptions) -> Result<PdfOperationResult, String> {
    let src = PathBuf::from(&opts.input_pdf);
    let doc = Document::load(&src).map_err(|e| format!("读取 PDF 失败: {e}"))?;
    let total_pages = doc.get_pages().len();
    if total_pages == 0 {
        return Err("PDF 中没有有效页面".into());
    }

    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("split");
    let out_dir = match opts.output_dir.as_deref().map(str::trim) {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => {
            if cfg!(target_os = "android") || src.to_string_lossy().contains("flux_imports") {
                if let Ok(base) = std::env::var("FLUXCONV_DEFAULT_OUTPUT_DIR") {
                    PathBuf::from(base).join(format!("{stem}_split"))
                } else {
                    src.parent()
                        .unwrap_or_else(|| Path::new("."))
                        .join(format!("{stem}_split"))
                }
            } else {
                src.parent()
                    .unwrap_or_else(|| Path::new("."))
                    .join(format!("{stem}_split"))
            }
        }
    };
    fs::create_dir_all(&out_dir).map_err(|e| format!("创建输出目录失败: {e}"))?;

    let selected = parse_page_range(opts.page_range.as_deref(), total_pages)?;
    let mut outputs = Vec::new();

    if opts.mode == "extract_range" {
        let mut extracted = doc.clone();
        let to_delete: Vec<u32> = (1..=total_pages)
            .filter(|p| !selected.contains(p))
            .map(|p| p as u32)
            .collect();
        extracted.delete_pages(&to_delete);
        extracted.prune_objects();
        extracted.compress();
        let out_file = out_dir.join(format!("{stem}_extracted.pdf"));
        extracted
            .save(&out_file)
            .map_err(|e| format!("保存提取后的 PDF 失败: {e}"))?;
        outputs.push(out_file.to_string_lossy().to_string());
    } else {
        for &page_num in &selected {
            let mut single = doc.clone();
            let to_delete: Vec<u32> = (1..=total_pages)
                .filter(|&p| p != page_num)
                .map(|p| p as u32)
                .collect();
            single.delete_pages(&to_delete);
            single.prune_objects();
            single.compress();
            let out_file = out_dir.join(format!("{stem}_p{page_num:03}.pdf"));
            single
                .save(&out_file)
                .map_err(|e| format!("保存第 {page_num} 页失败: {e}"))?;
            outputs.push(out_file.to_string_lossy().to_string());
        }
    }

    Ok(PdfOperationResult {
        page_count: selected.len(),
        message: format!("拆分完成，共生成 {} 个 PDF 文件", outputs.len()),
        outputs,
    })
}
