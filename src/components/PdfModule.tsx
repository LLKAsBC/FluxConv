import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FileImage,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  Play,
  Plus,
  Scissors,
  Trash2,
  X,
} from "lucide-react";
import { androidBridge, api, openOutputPath, pickFiles, pickFolder, pickSaveFile } from "../lib/tauri";
import { EngineStatus, PdfOperationResult } from "../types";
import { CustomSelect } from "./CustomSelect";

type PdfMode = "pdf2img" | "img2pdf" | "merge" | "split";

interface Props {
  engine: EngineStatus | null;
  droppedPaths: string[];
  onClearDropped: () => void;
  onNotify: (msg: string, type?: "ok" | "error" | "info") => void;
}

export const PdfModule: React.FC<Props> = ({
  engine,
  droppedPaths,
  onClearDropped,
  onNotify,
}) => {
  const [mode, setMode] = useState<PdfMode>("pdf2img");
  const [running, setRunning] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [lastResult, setLastResult] = useState<PdfOperationResult | null>(null);

  // PDF -> Images
  const [pdf2imgInput, setPdf2imgInput] = useState("");
  const [pdf2imgOutDir, setPdf2imgOutDir] = useState("");
  const [pdf2imgFormat, setPdf2imgFormat] = useState<"png" | "jpg" | "webp">("png");
  const [pdf2imgDpi, setPdf2imgDpi] = useState(150);
  const [pdf2imgQuality, setPdf2imgQuality] = useState(90);
  const [pdf2imgRange, setPdf2imgRange] = useState("");

  // Images -> PDF
  const [img2pdfFiles, setImg2pdfFiles] = useState<string[]>([]);
  const [img2pdfPageSize, setImg2pdfPageSize] = useState<"auto" | "a4" | "letter">("auto");
  const [img2pdfMargin, setImg2pdfMargin] = useState(12);
  const [img2pdfQuality, setImg2pdfQuality] = useState(88);

  // Merge PDFs
  const [mergeFiles, setMergeFiles] = useState<string[]>([]);

  // Split PDF
  const [splitInput, setSplitInput] = useState("");
  const [splitOutDir, setSplitOutDir] = useState("");
  const [splitMode, setSplitMode] = useState<"each_page" | "extract_range">("each_page");
  const [splitRange, setSplitRange] = useState("");

  useEffect(() => {
    if (droppedPaths.length === 0) return;
    if (mode === "pdf2img") {
      const pdf = droppedPaths.find((p) => p.toLowerCase().endsWith(".pdf"));
      if (pdf) setPdf2imgInput(pdf);
    } else if (mode === "img2pdf") {
      setImg2pdfFiles((prev) => Array.from(new Set([...prev, ...droppedPaths])));
    } else if (mode === "merge") {
      const pdfs = droppedPaths.filter((p) => p.toLowerCase().endsWith(".pdf"));
      setMergeFiles((prev) => Array.from(new Set([...prev, ...pdfs])));
    } else if (mode === "split") {
      const pdf = droppedPaths.find((p) => p.toLowerCase().endsWith(".pdf"));
      if (pdf) setSplitInput(pdf);
    }
    onClearDropped();
  }, [droppedPaths, mode, onClearDropped]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .onSimpleProgress((ev) => {
        if (ev.module === "pdf") {
          setProgressPct(ev.percent);
          setProgressText(ev.currentFile);
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const moveItem = (
    list: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    index: number,
    delta: number
  ) => {
    const next = index + delta;
    if (next < 0 || next >= list.length) return;
    const copy = [...list];
    const [item] = copy.splice(index, 1);
    copy.splice(next, 0, item);
    setter(copy);
  };

  const handleRunPdf2Img = async () => {
    if (!pdf2imgInput) {
      onNotify("请先选择一个 PDF 文件", "info");
      return;
    }
    setRunning(true);
    setProgressPct(0);
    setLastResult(null);
    try {
      const res = await api.pdfToImages(`pdf-${Date.now()}`, {
        inputPdf: pdf2imgInput,
        outputDir: pdf2imgOutDir.trim() || null,
        format: pdf2imgFormat,
        dpi: pdf2imgDpi,
        quality: pdf2imgQuality,
        pageRange: pdf2imgRange.trim() || null,
      });
      setLastResult(res);
      onNotify(res.message, "ok");
    } catch (e) {
      onNotify(`PDF 转图片失败: ${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const handleRunImg2Pdf = async () => {
    if (img2pdfFiles.length === 0) {
      onNotify("请先添加要合并的图片", "info");
      return;
    }
    const savePath = await pickSaveFile({
      title: "保存生成的 PDF",
      defaultPath: "combined.pdf",
      filters: [{ name: "PDF 文档", extensions: ["pdf"] }],
    });
    if (!savePath) return;
    setRunning(true);
    setLastResult(null);
    try {
      const res = await api.imagesToPdf({
        inputs: img2pdfFiles,
        outputPath: savePath,
        pageSize: img2pdfPageSize,
        marginPt: img2pdfMargin,
        jpegQuality: img2pdfQuality,
      });
      setLastResult(res);
      onNotify(res.message, "ok");
    } catch (e) {
      onNotify(`图片合 PDF 失败: ${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const handleRunMerge = async () => {
    if (mergeFiles.length < 2) {
      onNotify("至少需要 2 个 PDF 文件才能合并", "info");
      return;
    }
    const savePath = await pickSaveFile({
      title: "保存合并后的 PDF",
      defaultPath: "merged.pdf",
      filters: [{ name: "PDF 文档", extensions: ["pdf"] }],
    });
    if (!savePath) return;
    setRunning(true);
    setLastResult(null);
    try {
      const res = await api.mergePdfs({
        inputs: mergeFiles,
        outputPath: savePath,
      });
      setLastResult(res);
      onNotify(res.message, "ok");
    } catch (e) {
      onNotify(`合并 PDF 失败: ${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const handleRunSplit = async () => {
    if (!splitInput) {
      onNotify("请先选择要拆分的 PDF 文件", "info");
      return;
    }
    setRunning(true);
    setLastResult(null);
    try {
      const res = await api.splitPdf({
        inputPdf: splitInput,
        outputDir: splitOutDir.trim() || null,
        mode: splitMode,
        pageRange: splitRange.trim() || null,
      });
      setLastResult(res);
      onNotify(res.message, "ok");
    } catch (e) {
      onNotify(`拆分 PDF 失败: ${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const pdfiumMissing = engine && engine.pdfium.source === "missing";

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto">
      {/* 模式切换条 */}
      <div className="grid shrink-0 grid-cols-2 gap-1.5 rounded-xl border border-border bg-surface p-1.5 sm:grid-cols-4">
        {(
          [
            ["pdf2img", "PDF 转图片", FileImage],
            ["img2pdf", "多图合 PDF", FileText],
            ["merge", "合并 PDF", Layers],
            ["split", "拆分 / 提取页", Scissors],
          ] as [PdfMode, string, React.ElementType][]
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setMode(id);
              setLastResult(null);
            }}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
              mode === id
                ? "bg-accent text-on-accent"
                : "text-fg-muted hover:bg-surface-elevated hover:text-fg"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {/* 主操作卡片 */}
      <div className="flex-1 rounded-xl border border-border bg-surface p-4">
        {mode === "pdf2img" && (
          <div className="mx-auto max-w-2xl space-y-4">
            {pdfiumMissing && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  未检测到 libpdfium 动态库。请运行{" "}
                  <code className="font-mono">pnpm fetch-binaries</code> 下载 Pdfium，即可启用高精度 PDF 渲染。
                </span>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">源 PDF 文件</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={pdf2imgInput}
                  onChange={(e) => setPdf2imgInput(e.target.value)}
                  placeholder={
                    androidBridge.isAndroid()
                      ? "点击右侧选择手机中的 PDF 文件..."
                      : "拖放 PDF 到窗口，或点击右侧选择..."
                  }
                  className="min-w-0 flex-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-2 text-xs sm:text-sm"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const p = await pickFiles({
                      title: "选择 PDF 文件",
                      multiple: false,
                      filters: [{ name: "PDF", extensions: ["pdf"] }],
                    });
                    if (p[0]) setPdf2imgInput(p[0]);
                  }}
                  className="rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs font-medium hover:border-accent"
                >
                  选择 PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-fg-muted">图片格式</label>
                <CustomSelect
                  title="选择输出图片格式"
                  value={pdf2imgFormat}
                  onChange={(v) => setPdf2imgFormat(v as "png" | "jpg" | "webp")}
                  groups={[
                    {
                      options: [
                        { value: "png", label: "PNG（清晰无损）" },
                        { value: "jpg", label: "JPG（小体积）" },
                        { value: "webp", label: "WebP（现代高压缩）" },
                      ],
                    },
                  ]}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-fg-muted">渲染清晰度 (DPI)</label>
                <CustomSelect
                  title="选择渲染清晰度"
                  value={String(pdf2imgDpi)}
                  onChange={(v) => setPdf2imgDpi(Number(v))}
                  groups={[
                    {
                      options: [
                        { value: "96", label: "96 DPI（快速预览）" },
                        { value: "150", label: "150 DPI（屏幕清晰 · 推荐）" },
                        { value: "200", label: "200 DPI（高清文档）" },
                        { value: "300", label: "300 DPI（打印级高清）" },
                      ],
                    },
                  ]}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-fg-muted">页码范围（留空=全部）</label>
                <input
                  type="text"
                  value={pdf2imgRange}
                  onChange={(e) => setPdf2imgRange(e.target.value)}
                  placeholder="例如: 1-3, 5"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-2 font-mono text-xs sm:text-sm"
                />
              </div>
            </div>

            {pdf2imgFormat !== "png" && (
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-fg-muted">输出画质</span>
                  <span className="font-mono text-accent">{pdf2imgQuality}%</span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={100}
                  value={pdf2imgQuality}
                  onChange={(e) => setPdf2imgQuality(Number(e.target.value))}
                  className="w-full accent-accent"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs text-fg-muted">输出目录（可选）</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={pdf2imgOutDir}
                  onChange={(e) => setPdf2imgOutDir(e.target.value)}
                  placeholder="默认：PDF 同级目录下 <文件名>_pages/"
                  className="min-w-0 flex-1 rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const d = await pickFolder("选择图片输出目录");
                    if (d) setPdf2imgOutDir(d);
                  }}
                  className="rounded-lg border border-border bg-surface-elevated px-3 py-2 hover:border-accent"
                >
                  <FolderOpen className="h-4 w-4" />
                </button>
              </div>
            </div>

            {running && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-fg-muted">
                  <span>{progressText || "正在渲染 PDF..."}</span>
                  <span className="font-mono">{progressPct.toFixed(0)}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-accent transition-all" style={{ width: `${progressPct}%` }} />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleRunPdf2Img}
              disabled={running || !pdf2imgInput}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40"
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
              导出为图片
            </button>
          </div>
        )}

        {mode === "img2pdf" && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-fg-muted">
                按顺序排列的图片 ({img2pdfFiles.length})
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const p = await pickFiles({
                      title: "选择要合成 PDF 的图片",
                      multiple: true,
                      filters: [
                        { name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "tiff", "svg"] },
                      ],
                    });
                    if (p.length) setImg2pdfFiles((prev) => Array.from(new Set([...prev, ...p])));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-surface-elevated px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加图片
                </button>
                {img2pdfFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setImg2pdfFiles([])}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-fg-muted hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-surface-elevated/40 p-2">
              {img2pdfFiles.length === 0 ? (
                <p className="py-10 text-center text-xs text-fg-muted">
                  {androidBridge.isAndroid()
                    ? "点击上方“添加图片”选择多张图片，支持上下调整页面顺序"
                    : "点击上方“添加图片”或直接拖放多张图片，支持上下调整页面顺序"}
                </p>
              ) : (
                img2pdfFiles.map((f, idx) => (
                  <div
                    key={f}
                    className="flex items-center justify-between gap-2 rounded-md bg-surface px-2.5 py-1.5 text-xs"
                  >
                    <span className="w-6 font-mono text-fg-muted">{idx + 1}.</span>
                    <span className="min-w-0 flex-1 truncate">{f.split(/[\\/]/).pop()}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveItem(img2pdfFiles, setImg2pdfFiles, idx, -1)}
                        disabled={idx === 0}
                        className="p-1 text-fg-muted hover:text-fg disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveItem(img2pdfFiles, setImg2pdfFiles, idx, 1)}
                        disabled={idx === img2pdfFiles.length - 1}
                        className="p-1 text-fg-muted hover:text-fg disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setImg2pdfFiles((prev) => prev.filter((x) => x !== f))}
                        className="p-1 text-fg-muted hover:text-danger"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-fg-muted">页面尺寸</label>
                <CustomSelect
                  title="选择 PDF 页面尺寸"
                  value={img2pdfPageSize}
                  onChange={(v) => setImg2pdfPageSize(v as "auto" | "a4" | "letter")}
                  groups={[
                    {
                      options: [
                        { value: "auto", label: "自适应图片比例" },
                        { value: "a4", label: "A4 (竖向)" },
                        { value: "letter", label: "US Letter" },
                      ],
                    },
                  ]}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-fg-muted">页边距 ({img2pdfMargin} pt)</label>
                <input
                  type="range"
                  min={0}
                  max={60}
                  value={img2pdfMargin}
                  onChange={(e) => setImg2pdfMargin(Number(e.target.value))}
                  className="mt-2 w-full accent-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-fg-muted">
                  图片压缩画质 ({img2pdfQuality}%)
                </label>
                <input
                  type="range"
                  min={50}
                  max={100}
                  value={img2pdfQuality}
                  onChange={(e) => setImg2pdfQuality(Number(e.target.value))}
                  className="mt-2 w-full accent-accent"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleRunImg2Pdf}
              disabled={running || img2pdfFiles.length === 0}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40"
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
              生成 PDF
            </button>
          </div>
        )}

        {mode === "merge" && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-fg-muted">
                待合并的 PDF ({mergeFiles.length})
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const p = await pickFiles({
                      title: "选择要合并的多个 PDF",
                      multiple: true,
                      filters: [{ name: "PDF", extensions: ["pdf"] }],
                    });
                    if (p.length) setMergeFiles((prev) => Array.from(new Set([...prev, ...p])));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-surface-elevated px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加 PDF
                </button>
                {mergeFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMergeFiles([])}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-fg-muted hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-surface-elevated/40 p-2">
              {mergeFiles.length === 0 ? (
                <p className="py-10 text-center text-xs text-fg-muted">
                  添加至少 2 个 PDF 文件，使用上下箭头调整合并顺序
                </p>
              ) : (
                mergeFiles.map((f, idx) => (
                  <div
                    key={f}
                    className="flex items-center justify-between gap-2 rounded-md bg-surface px-2.5 py-1.5 text-xs"
                  >
                    <span className="w-6 font-mono text-fg-muted">{idx + 1}.</span>
                    <span className="min-w-0 flex-1 truncate">{f.split(/[\\/]/).pop()}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveItem(mergeFiles, setMergeFiles, idx, -1)}
                        disabled={idx === 0}
                        className="p-1 text-fg-muted hover:text-fg disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveItem(mergeFiles, setMergeFiles, idx, 1)}
                        disabled={idx === mergeFiles.length - 1}
                        className="p-1 text-fg-muted hover:text-fg disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setMergeFiles((prev) => prev.filter((x) => x !== f))}
                        className="p-1 text-fg-muted hover:text-danger"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <button
              type="button"
              onClick={handleRunMerge}
              disabled={running || mergeFiles.length < 2}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40"
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
              合并为一个 PDF
            </button>
          </div>
        )}

        {mode === "split" && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">要拆分的 PDF 文件</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={splitInput}
                  onChange={(e) => setSplitInput(e.target.value)}
                  placeholder={androidBridge.isAndroid() ? "点击右侧选择 PDF 文件..." : "拖放或选择 PDF 文件..."}
                  className="min-w-0 flex-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-2 text-xs sm:text-sm"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const p = await pickFiles({
                      title: "选择 PDF 文件",
                      multiple: false,
                      filters: [{ name: "PDF", extensions: ["pdf"] }],
                    });
                    if (p[0]) setSplitInput(p[0]);
                  }}
                  className="rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs font-medium hover:border-accent"
                >
                  选择 PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-fg-muted">拆分方式</label>
                <CustomSelect
                  title="选择拆分方式"
                  value={splitMode}
                  onChange={(v) => setSplitMode(v as "each_page" | "extract_range")}
                  groups={[
                    {
                      options: [
                        { value: "each_page", label: "每页单独保存为一个 PDF" },
                        { value: "extract_range", label: "提取指定页码为一个新 PDF" },
                      ],
                    },
                  ]}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-fg-muted">
                  页码范围（留空=全部页）
                </label>
                <input
                  type="text"
                  value={splitRange}
                  onChange={(e) => setSplitRange(e.target.value)}
                  placeholder="例如: 1-3, 5, 8-10"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-2 font-mono text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-fg-muted">输出目录（可选）</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={splitOutDir}
                  onChange={(e) => setSplitOutDir(e.target.value)}
                  placeholder="默认：同级目录下 <文件名>_split/"
                  className="min-w-0 flex-1 rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const d = await pickFolder("选择输出目录");
                    if (d) setSplitOutDir(d);
                  }}
                  className="rounded-lg border border-border bg-surface-elevated px-3 py-2 hover:border-accent"
                >
                  <FolderOpen className="h-4 w-4" />
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRunSplit}
              disabled={running || !splitInput}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40"
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
              开始拆分
            </button>
          </div>
        )}

        {/* 结果区 */}
        {lastResult && (
          <div className="mx-auto mt-5 max-w-2xl rounded-lg border border-accent/40 bg-accent/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-accent">
                <CheckCircle2 className="h-4 w-4" />
                <span>{lastResult.message}</span>
              </div>
              {lastResult.outputs[0] && (
                <button
                  type="button"
                  onClick={() => openOutputPath(lastResult.outputs[0])}
                  className="rounded bg-accent px-2.5 py-1 text-xs font-semibold text-on-accent"
                >
                  打开首个结果
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
