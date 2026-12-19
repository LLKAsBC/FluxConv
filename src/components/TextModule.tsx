import React, { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  CheckCircle2,
  Code2,
  Copy,
  FileCode2,
  FolderOpen,
  Play,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { androidBridge, api, openOutputPath, pickFiles, pickFolder } from "../lib/tauri";
import { BatchFileResult, TextConvertOptions } from "../types";
import { CustomSelect } from "./CustomSelect";

type FormatGroup = "doc" | "data";
type DocFormat = "markdown" | "html";
type DataFormat = "json" | "yaml" | "toml" | "csv";

interface Props {
  droppedPaths: string[];
  onClearDropped: () => void;
  onNotify: (msg: string, type?: "ok" | "error" | "info") => void;
}

export const TextModule: React.FC<Props> = ({ droppedPaths, onClearDropped, onNotify }) => {
  const [view, setView] = useState<"live" | "batch">("live");
  const [group, setGroup] = useState<FormatGroup>("data");

  const [fromFormat, setFromFormat] = useState<TextConvertOptions["fromFormat"]>("json");
  const [toFormat, setToFormat] = useState<TextConvertOptions["toFormat"]>("yaml");
  const [pretty, setPretty] = useState(true);
  const [standaloneHtml, setStandaloneHtml] = useState(true);

  const [inputText, setInputText] = useState(
    '{\n  "app": "FluxConv",\n  "platforms": ["windows", "linux", "android"],\n  "lightweight": true\n}'
  );
  const [outputText, setOutputText] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);

  // Batch files
  const [files, setFiles] = useState<string[]>([]);
  const [outputDir, setOutputDir] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, BatchFileResult>>({});
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (droppedPaths.length > 0) {
      setView("batch");
      setFiles((prev) => Array.from(new Set([...prev, ...droppedPaths])));
      onClearDropped();
    }
  }, [droppedPaths, onClearDropped]);

  const switchGroup = (next: FormatGroup) => {
    setGroup(next);
    setErrorText(null);
    if (next === "doc") {
      setFromFormat("markdown");
      setToFormat("html");
      setInputText("# FluxConv\n\n- 轻量级跨平台格式转换\n- 支持 **Markdown ↔ HTML**\n");
    } else {
      setFromFormat("json");
      setToFormat("yaml");
      setInputText(
        '{\n  "app": "FluxConv",\n  "platforms": ["windows", "linux", "android"],\n  "lightweight": true\n}'
      );
    }
  };

  // 实时转换
  useEffect(() => {
    if (view !== "live") return;
    if (!inputText.trim()) {
      setOutputText("");
      setErrorText(null);
      return;
    }
    const timer = setTimeout(() => {
      api
        .convertTextString(inputText, {
          fromFormat,
          toFormat,
          pretty,
          standaloneHtml,
          overwriteMode: "overwrite",
          outputDir: null,
        })
        .then((res) => {
          setOutputText(res);
          setErrorText(null);
        })
        .catch((err) => {
          setErrorText(String(err));
        });
    }, 150);
    return () => clearTimeout(timer);
  }, [view, inputText, fromFormat, toFormat, pretty, standaloneHtml]);

  const swapDirection = () => {
    setFromFormat(toFormat);
    setToFormat(fromFormat);
    if (outputText && !errorText) {
      setInputText(outputText);
    }
  };

  const handleBatchConvert = async () => {
    if (files.length === 0) return;
    setRunning(true);
    try {
      const res = await api.convertTextFiles(files, {
        fromFormat,
        toFormat,
        pretty,
        standaloneHtml,
        overwriteMode: "overwrite",
        outputDir,
      });
      const map: Record<string, BatchFileResult> = {};
      for (const r of res) map[r.input] = r;
      setResults(map);
      const done = res.filter((r) => r.status === "done").length;
      const err = res.filter((r) => r.status === "error").length;
      onNotify(`批量文本转换完成：成功 ${done}，失败 ${err}`, err > 0 ? "error" : "ok");
    } catch (e) {
      onNotify(`转换失败: ${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const formatChoices: (DocFormat | DataFormat)[] =
    group === "doc" ? ["markdown", "html"] : ["json", "yaml", "toml", "csv"];

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden">
      {/* 顶部控制条 */}
      <section className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-border bg-surface-elevated p-0.5 text-xs">
            <button
              type="button"
              onClick={() => switchGroup("data")}
              className={`rounded-md px-3 py-1.5 font-medium ${
                group === "data" ? "bg-surface text-fg shadow-xs" : "text-fg-muted"
              }`}
            >
              数据 (JSON/YAML/TOML/CSV)
            </button>
            <button
              type="button"
              onClick={() => switchGroup("doc")}
              className={`rounded-md px-3 py-1.5 font-medium ${
                group === "doc" ? "bg-surface text-fg shadow-xs" : "text-fg-muted"
              }`}
            >
              文档 (Markdown ↔ HTML)
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <CustomSelect
              title="选择源格式"
              value={fromFormat}
              onChange={(v) => setFromFormat(v as TextConvertOptions["fromFormat"])}
              className="w-28"
              groups={[
                {
                  options: formatChoices.map((f) => ({ value: f, label: f.toUpperCase() })),
                },
              ]}
            />
            <button
              type="button"
              onClick={swapDirection}
              title="对调源与目标格式"
              className="rounded-lg border border-border p-1.5 text-fg-muted hover:border-accent hover:text-fg"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>
            <CustomSelect
              title="选择目标格式"
              value={toFormat}
              onChange={(v) => setToFormat(v as TextConvertOptions["toFormat"])}
              className="w-28"
              groups={[
                {
                  options: formatChoices.map((f) => ({ value: f, label: f.toUpperCase() })),
                },
              ]}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          {group === "data" && (
            <label className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
              <input
                type="checkbox"
                checked={pretty}
                onChange={(e) => setPretty(e.target.checked)}
                className="accent-accent"
              />
              美化缩进
            </label>
          )}
          {group === "doc" && toFormat === "html" && (
            <label className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
              <input
                type="checkbox"
                checked={standaloneHtml}
                onChange={(e) => setStandaloneHtml(e.target.checked)}
                className="accent-accent"
              />
              完整网页样式
            </label>
          )}
          <div className="flex rounded-lg border border-border bg-surface-elevated p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setView("live")}
              className={`rounded-md px-2.5 py-1 font-medium ${
                view === "live" ? "bg-surface text-fg shadow-xs" : "text-fg-muted"
              }`}
            >
              实时编辑
            </button>
            <button
              type="button"
              onClick={() => setView("batch")}
              className={`rounded-md px-2.5 py-1 font-medium ${
                view === "batch" ? "bg-surface text-fg shadow-xs" : "text-fg-muted"
              }`}
            >
              批量文件
            </button>
          </div>
        </div>
      </section>

      {view === "live" ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2">
          <div className="flex min-h-[220px] flex-col rounded-xl border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-3 py-2 text-xs text-fg-muted">
              <span className="inline-flex items-center gap-1.5 font-mono uppercase">
                <Code2 className="h-3.5 w-3.5 text-accent" />
                输入 · {fromFormat}
              </span>
              <button
                type="button"
                onClick={() => setInputText("")}
                className="hover:text-danger"
              >
                清空
              </button>
            </div>
            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              spellCheck={false}
              className="flex-1 resize-none bg-transparent p-3 font-mono text-xs leading-relaxed text-fg focus:outline-none"
              placeholder="在此粘贴文本或代码..."
            />
          </div>

          <div className="flex min-h-[220px] flex-col rounded-xl border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-3 py-2 text-xs text-fg-muted">
              <span className="inline-flex items-center gap-1.5 font-mono uppercase">
                <FileCode2 className="h-3.5 w-3.5 text-accent" />
                输出 · {toFormat}
              </span>
              <button
                type="button"
                onClick={async () => {
                  if (!outputText) return;
                  await navigator.clipboard.writeText(outputText);
                  onNotify("已复制转换结果", "ok");
                }}
                className="inline-flex items-center gap-1 hover:text-fg"
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </button>
            </div>
            {errorText ? (
              <div className="p-3 font-mono text-xs text-danger">{errorText}</div>
            ) : (
              <textarea
                readOnly
                value={outputText}
                spellCheck={false}
                className="flex-1 resize-none bg-transparent p-3 font-mono text-xs leading-relaxed text-fg focus:outline-none"
              />
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-border bg-surface p-3">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-fg-muted">
              待转换文件 ({files.length})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const p = await pickFiles({
                    title: "选择文本或数据文件",
                    multiple: true,
                    filters: [
                      {
                        name: "文本与数据",
                        extensions: ["md", "markdown", "html", "htm", "json", "yaml", "yml", "toml", "csv"],
                      },
                      { name: "所有文件", extensions: ["*"] },
                    ],
                  });
                  if (p.length) setFiles((prev) => Array.from(new Set([...prev, ...p])));
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-surface-elevated px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
              >
                <Plus className="h-3.5 w-3.5" />
                添加文件
              </button>
              <button
                type="button"
                onClick={async () => {
                  const d = await pickFolder("选择输出目录");
                  if (d) setOutputDir(d);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs text-fg-muted hover:text-fg"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                {outputDir ? "已选目录" : "默认智能输出"}
              </button>
              {files.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setFiles([]);
                    setResults({});
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-fg-muted hover:text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  清空
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 space-y-1.5 overflow-y-auto">
            {files.length === 0 ? (
              <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-border p-4 text-center text-xs text-fg-muted">
                {androidBridge.isAndroid()
                  ? "点击上方“添加文件”批量转换 Markdown / HTML / JSON / YAML / TOML / CSV"
                  : "拖放或点击“添加文件”批量转换 Markdown / HTML / JSON / YAML / TOML / CSV"}
              </div>
            ) : (
              files.map((f) => {
                const res = results[f];
                return (
                  <div
                    key={f}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-elevated/40 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{f.split(/[\\/]/).pop()}</p>
                      {res?.message && (
                        <p className={res.status === "error" ? "text-danger" : "text-fg-muted"}>
                          {res.message}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {res?.status === "done" && res.output && (
                        <button
                          type="button"
                          onClick={() => openOutputPath(res.output!)}
                          className="inline-flex items-center gap-1 rounded bg-accent/15 px-2 py-0.5 text-accent"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          打开
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setFiles((prev) => prev.filter((x) => x !== f))}
                        className="text-fg-muted hover:text-danger"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="mt-3 flex justify-end border-t border-border pt-3">
            <button
              type="button"
              onClick={handleBatchConvert}
              disabled={running || files.length === 0}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-accent px-5 py-2 text-xs font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              批量转换 ({files.length})
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
