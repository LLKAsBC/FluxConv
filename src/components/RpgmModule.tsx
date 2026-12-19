import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Music,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { androidBridge, api, openOutputPath, pickFiles, pickFolder } from "../lib/tauri";
import { BatchFileResult, OverwriteMode } from "../types";
import { CustomSelect } from "./CustomSelect";

interface Props {
  droppedPaths: string[];
  onClearDropped: () => void;
  onNotify: (msg: string, type?: "ok" | "error" | "info") => void;
}

function isAudioExt(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  return ["rpgmvo", "ogg_", "rpgmvm", "m4a_"].includes(ext);
}

export const RpgmModule: React.FC<Props> = ({ droppedPaths, onClearDropped, onNotify }) => {
  const isMobile = androidBridge.isAndroid();
  const [files, setFiles] = useState<string[]>([]);
  const [hexKey, setHexKey] = useState("");
  const [outputDir, setOutputDir] = useState("");
  const [overwriteMode, setOverwriteMode] = useState<OverwriteMode>("skip");
  const [results, setResults] = useState<Record<string, BatchFileResult>>({});
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);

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
        if (ev.module === "rpgm") setProgress(ev.percent);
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
      title: "选择 RPG Maker 加密图片或音频",
      multiple: true,
      filters: [
        {
          name: "RPG Maker 加密资源",
          extensions: ["rpgmvp", "png_", "rpgmvo", "ogg_", "rpgmvm", "m4a_"],
        },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (picked.length) {
      setFiles((prev) => Array.from(new Set([...prev, ...picked])));
    }
  };

  const handleScanFolder = async () => {
    const folder = await pickFolder("选择 RPG Maker 游戏或资源文件夹");
    if (!folder) return;
    try {
      const found = await api.scanRpgmFolder(folder);
      if (found.length === 0) {
        onNotify("该文件夹中未找到 .rpgmvp / .png_ / .rpgmvo / .ogg_ / .rpgmvm / .m4a_ 文件", "info");
      } else {
        setFiles((prev) => Array.from(new Set([...prev, ...found])));
        onNotify(`已递归扫描加入 ${found.length} 个加密资源`, "ok");
      }
      // 顺手尝试从该目录自动提取密钥
      if (!hexKey.trim()) {
        api
          .extractRpgmKey(folder)
          .then((k) => {
            setHexKey(k);
            onNotify("已自动从目录提取到 16 字节游戏密钥", "ok");
          })
          .catch(() => {});
      }
    } catch (e) {
      onNotify(`扫描失败: ${e}`, "error");
    }
  };

  const handleExtractKeyFromFile = async () => {
    const picked = await pickFiles({
      title: "选择任意一张 .rpgmvp/.png_ 图片或 data/System.json",
      multiple: false,
      filters: [
        { name: "密钥来源", extensions: ["rpgmvp", "png_", "json"] },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (!picked[0]) return;
    try {
      const k = await api.extractRpgmKey(picked[0]);
      setHexKey(k);
      onNotify("成功提取 32 位 Hex 密钥", "ok");
    } catch (e) {
      onNotify(`提取密钥失败: ${e}`, "error");
    }
  };

  const handleExtractKeyFromFolder = async () => {
    const folder = await pickFolder("选择 RPG Maker 游戏根目录");
    if (!folder) return;
    try {
      const k = await api.extractRpgmKey(folder);
      setHexKey(k);
      onNotify("成功从游戏目录自动提取密钥", "ok");
    } catch (e) {
      onNotify(`提取密钥失败: ${e}`, "error");
    }
  };

  const handleRestore = async () => {
    if (files.length === 0) return;
    setRunning(true);
    setProgress(0);
    setResults({});
    try {
      const resp = await api.restoreRpgmBatch(`rpgm-${Date.now()}`, files, {
        hexKey: hexKey.trim() || null,
        outputDir: outputDir.trim() || null,
        overwriteMode,
      });
      if (resp.detectedKey && !hexKey.trim()) {
        setHexKey(resp.detectedKey);
      }
      const map: Record<string, BatchFileResult> = {};
      for (const r of resp.results) {
        map[r.input] = r;
        if (r.status === "done" && r.output) {
          androidBridge.scanMediaFile(r.output);
        }
      }
      setResults(map);
      const done = resp.results.filter((r) => r.status === "done").length;
      const err = resp.results.filter((r) => r.status === "error").length;
      onNotify(`还原完成：成功 ${done}，失败 ${err}`, err > 0 ? "error" : "ok");
    } catch (e) {
      onNotify(`还原失败: ${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const audioCount = files.filter(isAudioExt).length;
  const imgCount = files.length - audioCount;

  return (
    <div className="grid h-full grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
      {/* 左侧待还原文件队列 */}
      <section className="flex min-h-[240px] flex-col rounded-xl border border-border bg-surface lg:col-span-7 lg:min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-accent" />
            <h2 className="text-xs font-semibold sm:text-sm">
              待还原资源 ({files.length})
            </h2>
            {files.length > 0 && (
              <span className="rounded bg-surface-elevated px-1.5 py-0.5 text-[10px] text-fg-muted">
                图 {imgCount} · 音 {audioCount}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handlePickFiles}
              disabled={running}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-surface-elevated px-2.5 py-1 text-xs font-medium hover:bg-muted"
            >
              <Plus className="h-3.5 w-3.5" />
              添加文件
            </button>
            <button
              type="button"
              onClick={handleScanFolder}
              disabled={running}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-surface-elevated px-2.5 py-1 text-xs font-medium hover:bg-muted"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              扫描目录
            </button>
            {files.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFiles([]);
                  setResults({});
                }}
                disabled={running}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 py-1 text-xs text-fg-muted hover:text-danger"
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
              className="flex h-full min-h-[190px] cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-border p-5 text-center transition hover:border-accent"
            >
              <Sparkles className="mb-2.5 h-8 w-8 text-fg-muted" />
              <p className="text-xs font-medium text-fg sm:text-sm">
                {isMobile
                  ? "点击选择 RPG Maker 加密图片或音频，或点击上方扫描目录"
                  : "拖放 .rpgmvp / .png_ / .rpgmvo / .ogg_ / .rpgmvm / .m4a_ 到窗口，或点击添加"}
              </p>
              <p className="mt-1 text-[11px] text-fg-muted">
                图片无需密钥直接无损还原 PNG；音频自动反推密钥并校验 OggS / M4A 文件头
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {files.map((f) => {
                const res = results[f];
                const audio = isAudioExt(f);
                return (
                  <div
                    key={f}
                    className="rounded-lg border border-border bg-surface-elevated/50 px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {audio ? (
                          <Music className="h-3.5 w-3.5 shrink-0 text-warning" />
                        ) : (
                          <ImageIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                        )}
                        <span className="truncate text-xs font-medium sm:text-sm" title={f}>
                          {f.split(/[\\/]/).pop()}
                        </span>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-fg-muted">
                          {audio ? "音频" : "免密 PNG"}
                        </span>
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
                        {res?.status === "skipped" && (
                          <span className="rounded bg-muted px-2 py-0.5 text-xs text-fg-muted">
                            已跳过
                          </span>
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
                    {res?.message && (
                      <p
                        className={`mt-1 text-[11px] ${
                          res.status === "error" ? "text-danger" : "text-fg-muted"
                        }`}
                      >
                        {res.message}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 右侧密钥与输出设置 */}
      <section className="flex flex-col rounded-xl border border-border bg-surface lg:col-span-5 lg:min-h-0">
        <div className="border-b border-border px-3 py-2.5">
          <h2 className="text-xs font-semibold sm:text-sm">RPG Maker MV / MZ 还原设置</h2>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto p-3">
          <div className="rounded-lg border border-accent/30 bg-accent/5 p-2.5 text-[11px] leading-relaxed text-fg-muted">
            <strong className="text-fg">图片免密钥还原：</strong>
            `.rpgmvp` / `.png_` 仅异或混淆前 16 字节，直接还原标准 PNG 头部即可无损恢复。
            <br />
            <strong className="text-fg">音频自动反推密钥：</strong>
            `.rpgmvo` / `.ogg_` / `.rpgmvm` / `.m4a_` 会自动从同批加密图片或邻近 `System.json` 推导密钥，并校验音频头确保可播放。
          </div>

          <div className="space-y-2 rounded-lg border border-border bg-surface-elevated/40 p-2.5">
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg">
              <KeyRound className="h-3.5 w-3.5 text-accent" />
              游戏密钥（仅还原音频时使用，可留空自动推导）
            </label>
            <input
              type="text"
              value={hexKey}
              onChange={(e) => setHexKey(e.target.value)}
              placeholder="32 位 Hex 密钥（留空会自动从同游戏图片推导）"
              className="w-full rounded-lg border border-border bg-surface px-2.5 py-2 font-mono text-xs text-fg"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={handleExtractKeyFromFile}
                className="rounded-lg border border-border bg-surface px-2 py-1.5 text-[11px] font-medium text-fg hover:border-accent"
              >
                从图片 / System.json 提取
              </button>
              <button
                type="button"
                onClick={handleExtractKeyFromFolder}
                className="rounded-lg border border-border bg-surface px-2 py-1.5 text-[11px] font-medium text-fg hover:border-accent"
              >
                从游戏目录自动提取
              </button>
            </div>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <label className="block text-xs text-fg-muted">输出目录</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="默认：单文件同级改后缀 / 多文件新建 FCoutput/"
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  const d = await pickFolder("选择还原输出目录");
                  if (d) setOutputDir(d);
                }}
                className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 hover:border-accent"
              >
                <FolderOpen className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-fg-muted">同名策略</span>
              <CustomSelect
                title="同名文件处理"
                value={overwriteMode}
                onChange={(v) => setOverwriteMode(v as OverwriteMode)}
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
            onClick={handleRestore}
            disabled={running || files.length === 0}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40 sm:text-sm"
          >
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
            {running ? "正在还原..." : `开始还原 (${files.length})`}
          </button>
        </div>
      </section>
    </div>
  );
};
