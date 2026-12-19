import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Play,
  Plus,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { androidBridge, api, openOutputPath, pickFiles, pickFolder } from "../lib/tauri";
import { BatchFileResult, ImageConvertOptions, OverwriteMode } from "../types";
import { CustomSelect } from "./CustomSelect";

interface Props {
  droppedPaths: string[];
  onClearDropped: () => void;
  onNotify: (msg: string, type?: "ok" | "error" | "info") => void;
}

const IMAGE_FORMATS: ImageConvertOptions["targetFormat"][] = [
  "webp",
  "png",
  "jpg",
  "avif",
  "ico",
  "bmp",
  "tiff",
  "gif",
];

export const ImageModule: React.FC<Props> = ({ droppedPaths, onClearDropped, onNotify }) => {
  const [files, setFiles] = useState<string[]>([]);
  const [results, setResults] = useState<Record<string, BatchFileResult>>({});
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);

  const [options, setOptions] = useState<ImageConvertOptions>({
    targetFormat: "webp",
    quality: 85,
    resizeMode: "original",
    width: 1920,
    height: 1080,
    percent: 50,
    svgScale: 2,
    overwriteMode: "skip",
    outputDir: null,
  });

  useEffect(() => {
    if (droppedPaths.length > 0) {
      setFiles((prev) => Array.from(new Set([...prev, ...droppedPaths])));
      onClearDropped();
    }
  }, [droppedPaths, onClearDropped]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .onSimpleProgress((ev) => {
        if (ev.module === "image") setProgress(ev.percent);
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handlePickFiles = async () => {
    const picked = await pickFiles({
      title: "选择要转换的图片（支持 SVG）",
      multiple: true,
      filters: [
        {
          name: "图片与矢量图",
          extensions: ["png", "jpg", "jpeg", "webp", "avif", "bmp", "tif", "tiff", "ico", "gif", "svg"],
        },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (picked.length) {
      setFiles((prev) => Array.from(new Set([...prev, ...picked])));
    }
  };

  const handleConvert = async () => {
    if (files.length === 0) return;
    setRunning(true);
    setProgress(0);
    setResults({});
    try {
      const res = await api.convertImagesBatch(`img-${Date.now()}`, files, options);
      const map: Record<string, BatchFileResult> = {};
      for (const item of res) {
        map[item.input] = item;
        if (item.status === "done" && item.output) {
          androidBridge.scanMediaFile(item.output);
        }
      }
      setResults(map);
      const done = res.filter((r) => r.status === "done").length;
      const err = res.filter((r) => r.status === "error").length;
      onNotify(`图片处理完成：成功 ${done}，失败 ${err}`, err > 0 ? "error" : "ok");
    } catch (e) {
      onNotify(`图片转换出错: ${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const hasSvg = files.some((f) => f.toLowerCase().endsWith(".svg"));

  return (
    <div className="grid h-full grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
      {/* 左侧队列 */}
      <section className="flex min-h-[260px] flex-col rounded-xl border border-border bg-surface lg:col-span-7 lg:min-h-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
          <div className="flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-semibold">图片队列 ({files.length})</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handlePickFiles}
              disabled={running}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-surface-elevated px-2.5 py-1 text-xs font-medium text-fg hover:bg-muted"
            >
              <Plus className="h-3.5 w-3.5" />
              添加图片
            </button>
            {files.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFiles([]);
                  setResults({});
                }}
                disabled={running}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 py-1 text-xs text-fg-muted hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {files.length === 0 ? (
            <div
              onClick={handlePickFiles}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && handlePickFiles()}
              className="flex h-full min-h-[220px] cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-border p-6 text-center transition hover:border-accent"
            >
              <ImageIcon className="mb-3 h-8 w-8 text-fg-muted" />
              <p className="text-xs font-medium sm:text-sm">
                {androidBridge.isAndroid()
                  ? "点击选择图片或 SVG 文件"
                  : "拖放图片或 SVG 到窗口，或点击选择"}
              </p>
              <p className="mt-1 text-[11px] text-fg-muted">
                纯 Rust 本地处理：PNG / JPG / WebP / AVIF / BMP / TIFF / ICO / SVG 转位图
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {files.map((f) => {
                const res = results[f];
                return (
                  <div
                    key={f}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-elevated/50 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" title={f}>
                        {f.split(/[\\/]/).pop()}
                      </p>
                      {res?.message && (
                        <p
                          className={`mt-0.5 text-xs ${
                            res.status === "error" ? "text-danger" : "text-fg-muted"
                          }`}
                        >
                          {res.message}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {res?.status === "done" && res.output && (
                        <button
                          type="button"
                          onClick={() => openOutputPath(res.output!)}
                          className="inline-flex items-center gap-1 rounded bg-accent/15 px-2 py-0.5 text-xs text-accent"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          打开
                        </button>
                      )}
                      {res?.status === "error" && (
                        <XCircle className="h-4 w-4 text-danger" />
                      )}
                      {!running && (
                        <button
                          type="button"
                          onClick={() => setFiles((prev) => prev.filter((x) => x !== f))}
                          className="p-1 text-fg-muted hover:text-danger"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 右侧参数 */}
      <section className="flex flex-col rounded-xl border border-border bg-surface lg:col-span-5 lg:min-h-0">
        <div className="border-b border-border px-3 py-2.5">
          <h2 className="text-sm font-semibold">图片输出参数</h2>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">目标格式</label>
            <div className="grid grid-cols-4 gap-1.5">
              {IMAGE_FORMATS.map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setOptions((o) => ({ ...o, targetFormat: fmt }))}
                  className={`min-h-[36px] rounded-lg border text-xs font-semibold uppercase transition ${
                    options.targetFormat === fmt
                      ? "border-accent bg-accent/15 text-accent"
                      : "border-border bg-surface-elevated text-fg hover:border-fg-muted"
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
            {options.targetFormat === "ico" && (
              <p className="mt-1 text-[11px] text-fg-muted">
                ICO 图标超过 256×256 时会自动等比缩放到 256px 以内。
              </p>
            )}
          </div>

          {["jpg", "webp", "avif"].includes(options.targetFormat) && (
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-fg-muted">压缩画质（100 为最高 / WebP 100 走无损）</span>
                <span className="font-mono font-semibold text-accent">{options.quality}%</span>
              </div>
              <input
                type="range"
                min={10}
                max={100}
                value={options.quality}
                onChange={(e) => setOptions((o) => ({ ...o, quality: Number(e.target.value) }))}
                className="w-full accent-accent"
              />
            </div>
          )}

          {hasSvg && (
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-fg-muted">SVG 矢量光栅化倍率</span>
                <span className="font-mono font-semibold text-accent">
                  {options.svgScale ?? 2}×
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                step={0.5}
                value={options.svgScale ?? 2}
                onChange={(e) => setOptions((o) => ({ ...o, svgScale: Number(e.target.value) }))}
                className="w-full accent-accent"
              />
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-medium text-fg-muted">尺寸缩放</label>
            <CustomSelect
              title="选择缩放模式"
              value={options.resizeMode}
              onChange={(v) =>
                setOptions((o) => ({
                  ...o,
                  resizeMode: v as ImageConvertOptions["resizeMode"],
                }))
              }
              groups={[
                {
                  options: [
                    { value: "original", label: "保持原始尺寸" },
                    { value: "width", label: "指定宽度（高度等比）" },
                    { value: "height", label: "指定高度（宽度等比）" },
                    { value: "fit", label: "限制在最大宽高框内（等比）" },
                    { value: "exact", label: "强制拉伸到指定宽高" },
                    { value: "percent", label: "按百分比缩放" },
                  ],
                },
              ]}
            />

            {(options.resizeMode === "width" ||
              options.resizeMode === "fit" ||
              options.resizeMode === "exact") && (
              <input
                type="number"
                min={1}
                value={options.width ?? 1920}
                onChange={(e) => setOptions((o) => ({ ...o, width: Number(e.target.value) }))}
                placeholder="宽度 (px)"
                className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 font-mono text-xs"
              />
            )}
            {(options.resizeMode === "height" ||
              options.resizeMode === "fit" ||
              options.resizeMode === "exact") && (
              <input
                type="number"
                min={1}
                value={options.height ?? 1080}
                onChange={(e) => setOptions((o) => ({ ...o, height: Number(e.target.value) }))}
                placeholder="高度 (px)"
                className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 font-mono text-xs"
              />
            )}
            {options.resizeMode === "percent" && (
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={10}
                  max={200}
                  value={options.percent ?? 50}
                  onChange={(e) => setOptions((o) => ({ ...o, percent: Number(e.target.value) }))}
                  className="flex-1 accent-accent"
                />
                <span className="w-12 text-right font-mono text-xs">{options.percent ?? 50}%</span>
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <label className="block text-xs text-fg-muted">输出目录</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={options.outputDir || ""}
                placeholder="默认：单文件同级改后缀 / 多文件新建 FCoutput/"
                onChange={(e) =>
                  setOptions((o) => ({ ...o, outputDir: e.target.value || null }))
                }
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  const d = await pickFolder("选择图片输出目录");
                  if (d) setOptions((o) => ({ ...o, outputDir: d }));
                }}
                className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 hover:border-accent"
              >
                <FolderOpen className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-fg-muted">同名策略</span>
              <CustomSelect
                title="同名文件处理"
                value={options.overwriteMode}
                onChange={(v) =>
                  setOptions((o) => ({ ...o, overwriteMode: v as OverwriteMode }))
                }
                className="w-36"
                groups={[
                  {
                    options: [
                      { value: "skip", label: "跳过" },
                      { value: "overwrite", label: "覆盖" },
                      { value: "rename", label: "自动重命名" },
                    ],
                  },
                ]}
              />
            </div>
          </div>
        </div>

        <div className="border-t border-border p-3">
          {running && (
            <div className="mb-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-accent transition-all" style={{ width: `${progress}%` }} />
            </div>
          )}
          <button
            type="button"
            onClick={handleConvert}
            disabled={running || files.length === 0}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover disabled:opacity-40"
          >
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
            {running ? "正在转换图片..." : `转换图片 (${files.length})`}
          </button>
        </div>
      </section>
    </div>
  );
};
