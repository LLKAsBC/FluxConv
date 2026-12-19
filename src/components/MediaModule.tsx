import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Film,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Music,
  Play,
  Plus,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  AUDIO_PRESETS,
  CONTAINER_OPTIONS,
  DEFAULT_MEDIA_PARAMS,
  formatBytes,
  formatDuration,
  QUICK_SCENE_PRESETS,
  VIDEO_PRESETS,
} from "../data/presets";
import { androidBridge, api, openOutputPath, pickFiles, pickFolder } from "../lib/tauri";
import { CustomSelect, SelectOptionGroup } from "./CustomSelect";
import {
  BatchFileResult,
  CommandPreview,
  CustomPreset,
  EngineStatus,
  MediaInfo,
  MediaParams,
  MediaProgressEvent,
  OverwriteMode,
} from "../types";

interface QueueItem {
  path: string;
  info?: MediaInfo;
  status: "pending" | "running" | "done" | "skipped" | "error" | "cancelled";
  percent: number;
  speed?: string | null;
  output?: string | null;
  message?: string | null;
}

interface Props {
  engine: EngineStatus | null;
  droppedPaths: string[];
  onClearDropped: () => void;
  onNotify: (msg: string, type?: "ok" | "error" | "info") => void;
}

export const MediaModule: React.FC<Props> = ({
  engine,
  droppedPaths,
  onClearDropped,
  onNotify,
}) => {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [params, setParams] = useState<MediaParams>(DEFAULT_MEDIA_PARAMS);
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([]);
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>("builtin:scene-davinci-lite");
  const [preview, setPreview] = useState<CommandPreview | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showCommand, setShowCommand] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [presetDesc, setPresetDesc] = useState("");

  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [overallPercent, setOverallPercent] = useState(0);
  const importInputRef = useRef<HTMLInputElement>(null);

  // 加载用户自定义预设
  useEffect(() => {
    api
      .listCustomPresets()
      .then(setCustomPresets)
      .catch(() => {});
  }, []);

  // 监听实时转码进度事件
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .onMediaProgress((ev: MediaProgressEvent) => {
        setOverallPercent(ev.overallPercent);
        setQueue((prev) =>
          prev.map((item) => {
            if (item.path !== ev.currentFile) return item;
            return {
              ...item,
              status: ev.status,
              percent: ev.filePercent,
              speed: ev.speed,
              output: ev.outputFile || item.output,
              message: ev.message,
            };
          })
        );
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // 响应拖放文件
  useEffect(() => {
    if (droppedPaths.length > 0) {
      addFilePaths(droppedPaths);
      onClearDropped();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [droppedPaths]);

  // 实时更新 FFmpeg 命令预览
  useEffect(() => {
    const sample = queue[0]?.path ?? null;
    api
      .previewFfmpegCommand(sample, params, queue.length > 1)
      .then(setPreview)
      .catch(() => {});
  }, [params, queue]);

  const addFilePaths = async (paths: string[]) => {
    const existing = new Set(queue.map((q) => q.path));
    const unique = paths.filter((p) => p && !existing.has(p));
    if (unique.length === 0) return;

    const newItems: QueueItem[] = unique.map((p) => ({
      path: p,
      status: "pending",
      percent: 0,
    }));
    setQueue((prev) => [...prev, ...newItems]);

    // 异步探测每个文件的媒体流信息
    for (const p of unique) {
      try {
        const info = await api.probeMedia(p);
        setQueue((prev) => prev.map((it) => (it.path === p ? { ...it, info } : it)));
      } catch {
        // 忽略探测异常
      }
    }
  };

  const handlePickFiles = async () => {
    const paths = await pickFiles({
      title: "选择视频、音频或字幕文件",
      multiple: true,
      filters: [
        {
          name: "媒体与字幕",
          extensions: [
            "mp4", "mkv", "mov", "webm", "avi", "flv", "m4v", "wmv", "ts", "m2ts",
            "mpg", "mpeg", "3gp", "mp3", "wav", "flac", "aac", "m4a", "ogg", "opus",
            "srt", "ass", "vtt",
          ],
        },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (paths.length) await addFilePaths(paths);
  };

  const handleScanFolder = async () => {
    const folder = await pickFolder("选择包含媒体文件的文件夹");
    if (!folder) return;
    try {
      const found = await api.scanMediaFolder(folder);
      if (found.length === 0) {
        onNotify("该文件夹下未找到可转换的音视频或字幕文件", "info");
      } else {
        await addFilePaths(found);
        onNotify(`已扫描加入 ${found.length} 个媒体文件`, "ok");
      }
    } catch (err) {
      onNotify(`扫描失败: ${err}`, "error");
    }
  };

  const handlePickOutputDir = async () => {
    const dir = await pickFolder("选择输出目录");
    if (dir) setParams((p) => ({ ...p, outputDir: dir }));
  };

  const activeVideoPreset = useMemo(
    () => VIDEO_PRESETS.find((v) => v.codec === params.videoCodec),
    [params.videoCodec]
  );
  const activeAudioPreset = useMemo(
    () => AUDIO_PRESETS.find((a) => a.codec === params.audioCodec),
    [params.audioCodec]
  );

  const isSubtitleMode = ["srt", "ass", "vtt"].includes(params.container.toLowerCase());
  const isAudioOnly =
    ["wav", "flac", "mp3", "m4a", "ogg", "opus"].includes(params.container.toLowerCase()) ||
    params.videoCodec === "none";

  const handleSelectVideoPreset = (codec: string) => {
    setSelectedPresetKey("manual");
    const preset = VIDEO_PRESETS.find((v) => v.codec === codec);
    if (preset) {
      setParams((prev) => ({
        ...prev,
        ...preset.patch,
        // 如果当前容器是纯音频/字幕，切回该视频预设的默认容器
        container:
          preset.patch.container ||
          (["wav", "flac", "mp3", "m4a", "ogg", "opus", "srt", "ass", "vtt"].includes(prev.container)
            ? preset.defaultContainer
            : prev.container),
      }));
    } else {
      // 硬件编码器等直接设置 codec
      setParams((prev) => ({ ...prev, videoCodec: codec }));
    }
  };

  const handleSelectAudioPreset = (codec: string) => {
    setSelectedPresetKey("manual");
    const preset = AUDIO_PRESETS.find((a) => a.codec === codec);
    if (preset) {
      setParams((prev) => ({ ...prev, ...preset.patch }));
    } else {
      setParams((prev) => ({ ...prev, audioCodec: codec }));
    }
  };

  const handleStart = async () => {
    if (queue.length === 0) {
      onNotify("请先添加要转换的文件", "info");
      return;
    }
    const jobId = `media-${Date.now()}`;
    setRunningJobId(jobId);
    setOverallPercent(0);
    setQueue((prev) =>
      prev.map((it) => ({ ...it, status: "pending", percent: 0, message: null, speed: null }))
    );

    try {
      const results: BatchFileResult[] = await api.convertMediaBatch(
        jobId,
        queue.map((q) => q.path),
        params
      );
      setQueue((prev) =>
        prev.map((it) => {
          const r = results.find((x) => x.input === it.path);
          if (!r) return it;
          return {
            ...it,
            status: r.status,
            percent: r.status === "done" || r.status === "skipped" ? 100 : it.percent,
            output: r.output ?? it.output,
            message: r.message,
          };
        })
      );
      const done = results.filter((r) => r.status === "done").length;
      for (const r of results) {
        if (r.status === "done" && r.output) {
          androidBridge.scanMediaFile(r.output);
        }
      }
      const skipped = results.filter((r) => r.status === "skipped").length;
      const failed = results.filter((r) => r.status === "error").length;
      onNotify(
        `批量处理结束：成功 ${done}，跳过 ${skipped}，失败 ${failed}`,
        failed > 0 ? "error" : "ok"
      );
    } catch (err) {
      onNotify(`转换启动失败: ${err}`, "error");
    } finally {
      setRunningJobId(null);
    }
  };

  const handleCancel = async () => {
    if (!runningJobId) return;
    try {
      await api.cancelMediaJob(runningJobId);
      onNotify("正在停止当前转码任务...", "info");
    } catch (err) {
      onNotify(`取消失败: ${err}`, "error");
    }
  };

  const handleSaveCustomPreset = async () => {
    if (!presetName.trim()) {
      onNotify("请输入预设名称", "error");
      return;
    }
    try {
      const updated = await api.saveCustomPreset({
        id: "",
        name: presetName.trim(),
        description: presetDesc.trim() || `${params.videoCodec} + ${params.audioCodec} (.${params.container})`,
        category: "custom",
        params,
        createdAt: Math.floor(Date.now() / 1000),
      });
      setCustomPresets(updated);
      const saved = updated[updated.length - 1];
      if (saved) setSelectedPresetKey(`custom:${saved.id}`);
      setPresetName("");
      setPresetDesc("");
      setShowSaveModal(false);
      onNotify("已保存自定义预设", "ok");
    } catch (err) {
      onNotify(`保存预设失败: ${err}`, "error");
    }
  };

  const handleDeletePreset = async (id: string) => {
    try {
      const updated = await api.deleteCustomPreset(id);
      setCustomPresets(updated);
      if (selectedPresetKey === `custom:${id}`) {
        setSelectedPresetKey("manual");
      }
      onNotify("已删除预设", "info");
    } catch (err) {
      onNotify(`删除失败: ${err}`, "error");
    }
  };

  const handleSelectScenePreset = (key: string) => {
    setSelectedPresetKey(key);
    if (key.startsWith("builtin:")) {
      const id = key.slice("builtin:".length);
      const scene = QUICK_SCENE_PRESETS.find((s) => s.id === id);
      if (scene) {
        setParams((prev) => ({ ...prev, ...scene.params }));
      }
    } else if (key.startsWith("custom:")) {
      const id = key.slice("custom:".length);
      const cp = customPresets.find((p) => p.id === id);
      if (cp) {
        setParams(cp.params);
      }
    }
  };

  const activeSceneDescription = useMemo(() => {
    if (selectedPresetKey.startsWith("builtin:")) {
      const id = selectedPresetKey.slice("builtin:".length);
      return QUICK_SCENE_PRESETS.find((s) => s.id === id)?.description || "";
    }
    if (selectedPresetKey.startsWith("custom:")) {
      const id = selectedPresetKey.slice("custom:".length);
      return customPresets.find((p) => p.id === id)?.description || "";
    }
    return "已手动微调下方参数，可点击上方“保存”将其存为你的专属预设";
  }, [selectedPresetKey, customPresets]);

  const selectedCustomId = selectedPresetKey.startsWith("custom:")
    ? selectedPresetKey.slice("custom:".length)
    : null;

  const handleExportPresets = async () => {
    try {
      const json = await api.exportPresetsJson();
      await navigator.clipboard.writeText(json);
      onNotify("已将所有自定义预设 JSON 复制到剪贴板", "ok");
    } catch (err) {
      onNotify(`导出失败: ${err}`, "error");
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const updated = await api.importPresetsJson(text);
      setCustomPresets(updated);
      onNotify(`成功导入预设，当前共 ${updated.length} 个自定义预设`, "ok");
    } catch (err) {
      onNotify(`导入失败: ${err}`, "error");
    } finally {
      e.target.value = "";
    }
  };

  const copyCommand = async () => {
    if (!preview?.commandLine) return;
    await navigator.clipboard.writeText(preview.commandLine);
    onNotify("已复制 FFmpeg 命令", "ok");
  };

  const showCrf = ["libx264", "libx265", "libsvtav1", "libvpx-vp9", "libwebp"].includes(
    params.videoCodec
  ) || params.videoCodec.endsWith("_nvenc") || params.videoCodec.endsWith("_vaapi");

  const showQscale = params.videoCodec === "mpeg4";

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden">
      {/* 主体：桌面双栏 / 移动上下堆叠 */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
        {/* 左侧：待转换文件队列 */}
        <section className="flex min-h-[260px] flex-col rounded-xl border border-border bg-surface lg:col-span-7 lg:min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5">
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-accent" />
              <h2 className="text-sm font-semibold">转换队列 ({queue.length})</h2>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handlePickFiles}
                disabled={!!runningJobId}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-surface-elevated px-2.5 py-1 text-xs font-medium text-fg transition hover:bg-muted disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                添加文件
              </button>
              <button
                type="button"
                onClick={handleScanFolder}
                disabled={!!runningJobId}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-surface-elevated px-2.5 py-1 text-xs font-medium text-fg transition hover:bg-muted disabled:opacity-50"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                扫描目录
              </button>
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQueue([])}
                  disabled={!!runningJobId}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 py-1 text-xs text-fg-muted transition hover:text-danger disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  清空
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {queue.length === 0 ? (
              <div
                onClick={handlePickFiles}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && handlePickFiles()}
                className="flex h-full min-h-[200px] cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-border p-6 text-center transition hover:border-accent hover:bg-surface-elevated/40"
              >
                <Film className="mb-2.5 h-8 w-8 text-fg-muted" />
                <p className="text-xs font-medium text-fg sm:text-sm">
                  {androidBridge.isAndroid()
                    ? "点击选择手机中的音视频或字幕文件"
                    : "拖放音视频 / 字幕文件到窗口，或点击添加"}
                </p>
                <p className="mt-1 text-[11px] text-fg-muted">
                  支持 MP4 / MKV / MOV / WebM / AVI / FLAC / WAV / MP3 / SRT / ASS / VTT 等全格式
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {queue.map((item) => {
                  const needsResolveTranscode =
                    item.info?.videoCodec === "h264" ||
                    item.info?.videoCodec === "hevc" ||
                    item.info?.audioCodec === "aac";

                  return (
                    <div
                      key={item.path}
                      className="rounded-lg border border-border bg-surface-elevated/50 p-2.5 transition"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-fg" title={item.path}>
                              {item.info?.fileName || item.path.split(/[\\/]/).pop()}
                            </span>
                            {needsResolveTranscode && (
                              <span
                                title="Linux 免费版达芬奇不支持 H.264/H.265/AAC，建议转码导入"
                                className="shrink-0 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
                              >
                                需转码进达芬奇
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-fg-muted">
                            {item.info ? (
                              <>
                                <span>{formatBytes(item.info.fileSize)}</span>
                                <span>{formatDuration(item.info.durationSec)}</span>
                                {item.info.videoCodec && (
                                  <span>
                                    V: {item.info.videoCodec}
                                    {item.info.width && item.info.height
                                      ? ` ${item.info.width}×${item.info.height}`
                                      : ""}
                                    {item.info.fps ? ` @${item.info.fps}` : ""}
                                  </span>
                                )}
                                {item.info.audioCodec && (
                                  <span>
                                    A: {item.info.audioCodec}
                                    {item.info.audioSampleRate
                                      ? ` ${Number(item.info.audioSampleRate) / 1000}kHz`
                                      : ""}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span>读取媒体信息中...</span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {item.status === "running" && (
                            <span className="inline-flex items-center gap-1 font-mono text-xs text-accent">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              {item.percent.toFixed(0)}% {item.speed || ""}
                            </span>
                          )}
                          {item.status === "done" && (
                            <button
                              type="button"
                              onClick={() => item.output && openOutputPath(item.output)}
                              title="打开输出文件"
                              className="inline-flex items-center gap-1 rounded bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent hover:bg-accent/25"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              打开
                            </button>
                          )}
                          {item.status === "skipped" && (
                            <span className="rounded bg-muted px-2 py-0.5 text-xs text-fg-muted">
                              已跳过
                            </span>
                          )}
                          {item.status === "error" && (
                            <span className="inline-flex items-center gap-1 text-xs text-danger">
                              <XCircle className="h-3.5 w-3.5" />
                              失败
                            </span>
                          )}
                          {!runningJobId && (
                            <button
                              type="button"
                              onClick={() =>
                                setQueue((prev) => prev.filter((q) => q.path !== item.path))
                              }
                              aria-label="移除文件"
                              className="rounded p-1 text-fg-muted hover:text-danger"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {item.status === "running" && (
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full bg-accent transition-all duration-200"
                            style={{ width: `${Math.min(100, item.percent)}%` }}
                          />
                        </div>
                      )}
                      {item.message && (
                        <p
                          className={`mt-1.5 break-all font-mono text-[11px] ${
                            item.status === "error" ? "text-danger" : "text-fg-muted"
                          }`}
                        >
                          {item.message}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* 右侧：统一预设与具体输出参数面板 */}
        <section className="flex flex-col rounded-xl border border-border bg-surface lg:col-span-5 lg:min-h-0">
          <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-accent" />
              <h2 className="text-sm font-semibold">预设与输出设置</h2>
            </div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg"
            >
              高级参数
              {showAdvanced ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-3">
            {/* 统一场景预设下拉选择与管理 */}
            <div className="rounded-lg border border-accent/35 bg-accent/5 p-2.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="scene-preset-select"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg"
                >
                  <Bookmark className="h-3.5 w-3.5 text-accent" />
                  方案预设
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setShowSaveModal(true)}
                    title="将当前下方所有参数保存为新预设"
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-[11px] font-medium text-fg transition hover:border-accent"
                  >
                    <BookmarkPlus className="h-3 w-3 text-accent" />
                    保存
                  </button>
                  {selectedCustomId && (
                    <button
                      type="button"
                      onClick={() => handleDeletePreset(selectedCustomId)}
                      title="删除当前选中的自定义预设"
                      className="inline-flex items-center rounded-md border border-border bg-surface p-1 text-fg-muted transition hover:border-danger hover:text-danger"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleExportPresets}
                    title="导出所有自定义预设 JSON 到剪贴板"
                    className="inline-flex items-center rounded-md border border-border bg-surface p-1 text-fg-muted transition hover:text-fg"
                  >
                    <Download className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    title="从 JSON 文件导入自定义预设"
                    className="inline-flex items-center rounded-md border border-border bg-surface p-1 text-fg-muted transition hover:text-fg"
                  >
                    <Upload className="h-3 w-3" />
                  </button>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".json"
                    className="hidden"
                    onChange={handleImportFile}
                  />
                </div>
              </div>

              <CustomSelect
                id="scene-preset-select"
                title="选择方案预设"
                value={selectedPresetKey}
                onChange={handleSelectScenePreset}
                groups={(() => {
                  const list: SelectOptionGroup[] = [
                    {
                      label: "内置达芬奇与常用预设",
                      options: QUICK_SCENE_PRESETS.map((scene) => ({
                        value: `builtin:${scene.id}`,
                        label: `${scene.name}（${scene.badge}）`,
                        hint: scene.description,
                      })),
                    },
                  ];
                  if (customPresets.length > 0) {
                    list.push({
                      label: "我的自定义预设",
                      options: customPresets.map((cp) => ({
                        value: `custom:${cp.id}`,
                        label: cp.name,
                        hint: cp.description,
                      })),
                    });
                  }
                  if (selectedPresetKey === "manual") {
                    list.push({
                      label: "当前状态",
                      options: [{ value: "manual", label: "自定义参数（已手动调整）" }],
                    });
                  }
                  return list;
                })()}
              />

              {activeSceneDescription && (
                <p className="mt-1.5 text-[11px] leading-relaxed text-fg-muted">
                  {activeSceneDescription}
                </p>
              )}
            </div>

            {/* 输出容器格式 */}
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">输出封装格式</label>
              <CustomSelect
                title="选择输出封装格式"
                value={params.container}
                onChange={(val) => {
                  setSelectedPresetKey("manual");
                  setParams((p) => ({ ...p, container: val }));
                }}
                groups={CONTAINER_OPTIONS.map((grp) => ({
                  label: grp.group,
                  options: grp.items.map((ext) => ({
                    value: ext,
                    label: `.${ext.toUpperCase()}`,
                  })),
                }))}
              />
            </div>

            {!isSubtitleMode && (
              <>
                {/* 视频预设独立选择 */}
                <div className="rounded-lg border border-border bg-surface-elevated/40 p-2.5">
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg">
                      <Film className="h-3.5 w-3.5 text-accent" />
                      视频预设（编码）
                    </label>
                    {activeVideoPreset && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          activeVideoPreset.davinciReady
                            ? "bg-accent/15 text-accent"
                            : "bg-muted text-fg-muted"
                        }`}
                      >
                        {activeVideoPreset.davinciReady ? "达芬奇可导入" : "通用播放"}
                      </span>
                    )}
                  </div>
                  <CustomSelect
                    title="选择视频预设"
                    value={params.videoCodec}
                    onChange={handleSelectVideoPreset}
                    groups={(() => {
                      const list: SelectOptionGroup[] = [
                        {
                          label: "达芬奇 Linux 兼容视频预设",
                          options: VIDEO_PRESETS.filter((v) => v.davinciReady).map((v) => ({
                            value: v.codec,
                            label: v.label,
                            hint: v.sizeHint,
                          })),
                        },
                        {
                          label: "通用分享与动图",
                          options: VIDEO_PRESETS.filter((v) => !v.davinciReady).map((v) => ({
                            value: v.codec,
                            label: v.label,
                            hint: v.sizeHint,
                          })),
                        },
                      ];
                      if (engine && engine.hwEncoders.length > 0) {
                        list.push({
                          label: "检测到可用 GPU 硬件编码器",
                          options: engine.hwEncoders.map((hw) => ({
                            value: hw,
                            label: `GPU 硬件加速: ${hw}`,
                          })),
                        });
                      }
                      return list;
                    })()}
                  />
                  {activeVideoPreset && (
                    <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-fg-muted">
                      <HardDrive className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                      <span>
                        <strong className="text-fg">{activeVideoPreset.sizeHint}</strong> —{" "}
                        {activeVideoPreset.note}
                      </span>
                    </div>
                  )}
                </div>

                {/* 音频预设独立选择 */}
                <div className="rounded-lg border border-border bg-surface-elevated/40 p-2.5">
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg">
                      <Music className="h-3.5 w-3.5 text-accent" />
                      音频预设（编码）
                    </label>
                    {activeAudioPreset && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          activeAudioPreset.davinciReady
                            ? "bg-accent/15 text-accent"
                            : "bg-muted text-fg-muted"
                        }`}
                      >
                        {activeAudioPreset.davinciReady ? "达芬奇可导入" : "通用播放"}
                      </span>
                    )}
                  </div>
                  <CustomSelect
                    title="选择音频预设"
                    value={params.audioCodec}
                    onChange={handleSelectAudioPreset}
                    groups={[
                      {
                        label: "达芬奇 Linux 兼容音频预设",
                        options: AUDIO_PRESETS.filter((a) => a.davinciReady).map((a) => ({
                          value: a.codec,
                          label: a.label,
                          hint: a.sizeHint,
                        })),
                      },
                      {
                        label: "通用有损高压缩",
                        options: AUDIO_PRESETS.filter((a) => !a.davinciReady).map((a) => ({
                          value: a.codec,
                          label: a.label,
                          hint: a.sizeHint,
                        })),
                      },
                    ]}
                  />
                  {activeAudioPreset && (
                    <p className="mt-1.5 text-[11px] text-fg-muted">
                      <strong className="text-fg">{activeAudioPreset.sizeHint}</strong> —{" "}
                      {activeAudioPreset.note}
                    </p>
                  )}
                </div>

                {/* 常用画质 / 分辨率调节 */}
                {!isAudioOnly && params.videoCodec !== "copy" && (
                  <div className="grid grid-cols-2 gap-2.5">
                    {showCrf && (
                      <div className="col-span-2">
                        <div className="mb-1 flex justify-between text-xs">
                          <span className="text-fg-muted">画质 CRF / QP（越小画质越高、体积越大）</span>
                          <span className="font-mono font-semibold text-accent">
                            {params.crf ?? 24}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={14}
                          max={45}
                          value={params.crf ?? 24}
                          onChange={(e) =>
                            setParams((p) => ({ ...p, crf: Number(e.target.value) }))
                          }
                          className="w-full accent-accent"
                        />
                      </div>
                    )}
                    {showQscale && (
                      <div className="col-span-2">
                        <div className="mb-1 flex justify-between text-xs">
                          <span className="text-fg-muted">MPEG-4 画质 qscale（1 最高 ~ 15 最小）</span>
                          <span className="font-mono font-semibold text-accent">
                            {params.qscale ?? 3}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={15}
                          value={params.qscale ?? 3}
                          onChange={(e) =>
                            setParams((p) => ({ ...p, qscale: Number(e.target.value) }))
                          }
                          className="w-full accent-accent"
                        />
                      </div>
                    )}
                    <div>
                      <label className="mb-1 block text-xs text-fg-muted">分辨率</label>
                      <CustomSelect
                        title="选择输出分辨率"
                        value={params.resolution || "original"}
                        onChange={(v) => setParams((p) => ({ ...p, resolution: v }))}
                        groups={[
                          {
                            options: [
                              { value: "original", label: "保持原始" },
                              { value: "scale_h:2160", label: "4K (高 2160)" },
                              { value: "scale_h:1440", label: "2K (高 1440)" },
                              { value: "scale_h:1080", label: "1080p (高 1080)" },
                              { value: "scale_h:720", label: "720p (高 720)" },
                              { value: "scale_w:720", label: "宽 720（GIF 常用）" },
                            ],
                          },
                        ]}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-fg-muted">帧率 FPS</label>
                      <CustomSelect
                        title="选择帧率"
                        value={params.fps || "original"}
                        onChange={(v) => setParams((p) => ({ ...p, fps: v }))}
                        groups={[
                          {
                            options: [
                              { value: "original", label: "保持原始" },
                              { value: "60", label: "60 fps" },
                              { value: "30", label: "30 fps" },
                              { value: "24", label: "24 fps" },
                              { value: "15", label: "15 fps (动图)" },
                            ],
                          },
                        ]}
                      />
                    </div>
                  </div>
                )}

                {/* 高级可折叠区 */}
                {showAdvanced && (
                  <div className="space-y-2.5 rounded-lg border border-border bg-surface-elevated/30 p-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-xs text-fg-muted">像素格式</label>
                        <CustomSelect
                          title="选择像素格式"
                          value={params.pixFmt || "auto"}
                          onChange={(v) => setParams((p) => ({ ...p, pixFmt: v }))}
                          groups={[
                            {
                              options: [
                                { value: "auto", label: "自动" },
                                { value: "yuv420p", label: "yuv420p (8-bit 4:2:0)" },
                                { value: "yuv422p", label: "yuv422p (8-bit 4:2:2)" },
                                { value: "yuv420p10le", label: "yuv420p10le (10-bit)" },
                                { value: "yuv422p10le", label: "yuv422p10le (10-bit 4:2:2)" },
                              ],
                            },
                          ]}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-fg-muted">编码速度档</label>
                        <input
                          type="text"
                          value={params.speedPreset || ""}
                          placeholder="medium / fast / 6"
                          onChange={(e) =>
                            setParams((p) => ({ ...p, speedPreset: e.target.value || null }))
                          }
                          className="w-full rounded-lg border border-border bg-surface px-2 py-2 font-mono text-xs text-fg"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-fg-muted">音频采样率</label>
                        <CustomSelect
                          title="选择音频采样率"
                          value={String(params.audioSampleRate ?? 48000)}
                          onChange={(v) =>
                            setParams((p) => ({
                              ...p,
                              audioSampleRate: Number(v) || null,
                            }))
                          }
                          groups={[
                            {
                              options: [
                                { value: "0", label: "保持原始" },
                                { value: "48000", label: "48000 Hz（视频标准）" },
                                { value: "44100", label: "44100 Hz（CD 音乐）" },
                              ],
                            },
                          ]}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-fg-muted">音频码率（有损用）</label>
                        <CustomSelect
                          title="选择音频码率"
                          value={params.audioBitrate || "192k"}
                          onChange={(v) => setParams((p) => ({ ...p, audioBitrate: v }))}
                          groups={[
                            {
                              options: [
                                { value: "320k", label: "320 kbps" },
                                { value: "256k", label: "256 kbps" },
                                { value: "192k", label: "192 kbps" },
                                { value: "128k", label: "128 kbps" },
                                { value: "96k", label: "96 kbps" },
                              ],
                            },
                          ]}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-fg-muted">
                        自定义视频码率（留空则使用上方 CRF）
                      </label>
                      <input
                        type="text"
                        value={params.videoBitrate || ""}
                        placeholder="例如 8M 或 4500k"
                        onChange={(e) =>
                          setParams((p) => ({ ...p, videoBitrate: e.target.value || null }))
                        }
                        className="w-full rounded-lg border border-border bg-surface px-2 py-1.5 font-mono text-xs text-fg"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-fg-muted">
                        追加额外 FFmpeg 参数（可选）
                      </label>
                      <input
                        type="text"
                        value={params.extraArgs || ""}
                        placeholder="例如 -ss 00:00:05 -t 30"
                        onChange={(e) =>
                          setParams((p) => ({ ...p, extraArgs: e.target.value || null }))
                        }
                        className="w-full rounded-lg border border-border bg-surface px-2 py-1.5 font-mono text-xs text-fg"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            {/* 输出目录与覆盖策略 */}
            <div className="space-y-2 border-t border-border pt-2.5">
              <div>
                <label className="mb-1 block text-xs text-fg-muted">输出目录</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={params.outputDir || ""}
                    placeholder="默认：单文件同级改后缀 / 多文件新建 FCoutput/"
                    onChange={(e) =>
                      setParams((p) => ({ ...p, outputDir: e.target.value || null }))
                    }
                    className="min-w-0 flex-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-fg"
                  />
                  <button
                    type="button"
                    onClick={handlePickOutputDir}
                    aria-label="选择输出目录"
                    className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-fg hover:border-accent"
                  >
                    <FolderOpen className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-fg-muted">同名文件处理</span>
                <div className="flex rounded-lg border border-border bg-surface-elevated p-0.5 text-xs">
                  {(
                    [
                      ["skip", "跳过"],
                      ["overwrite", "覆盖"],
                      ["rename", "自动重命名"],
                    ] as [OverwriteMode, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setParams((p) => ({ ...p, overwriteMode: val }))}
                      className={`rounded-md px-2.5 py-1 transition ${
                        params.overwriteMode === val
                          ? "bg-surface font-medium text-fg shadow-xs"
                          : "text-fg-muted hover:text-fg"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 兼容性警告 */}
            {preview && preview.warnings.length > 0 && (
              <div className="space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-xs text-warning">
                {preview.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 底部：实时命令预览 + 启动/取消操作栏 */}
      <footer className="shrink-0 rounded-xl border border-border bg-surface p-3">
        {showCommand && preview && (
          <div className="mb-2.5 flex items-start gap-2 rounded-lg border border-border bg-bg p-2.5">
            <code className="flex-1 break-all font-mono text-[11px] leading-relaxed text-fg-muted">
              {preview.commandLine}
            </code>
            <button
              type="button"
              onClick={copyCommand}
              className="shrink-0 rounded border border-border px-2 py-1 text-xs text-fg-muted hover:text-fg"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowCommand((v) => !v)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-fg-muted transition hover:text-fg"
            >
              <Terminal className="h-3.5 w-3.5" />
              {showCommand ? "隐藏 FFmpeg 命令" : "查看等效命令"}
            </button>
            {runningJobId && (
              <div className="flex items-center gap-2 text-xs text-fg-muted">
                <div className="h-2 w-28 overflow-hidden rounded-full bg-muted sm:w-44">
                  <div
                    className="h-full bg-accent transition-all duration-200"
                    style={{ width: `${Math.min(100, overallPercent)}%` }}
                  />
                </div>
                <span className="font-mono font-medium text-fg">
                  {overallPercent.toFixed(0)}%
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {runningJobId ? (
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90"
              >
                <Square className="h-4 w-4 fill-current" />
                停止任务
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStart}
                disabled={queue.length === 0}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover disabled:opacity-40"
              >
                <Play className="h-4 w-4 fill-current" />
                开始转换 {queue.length > 0 ? `(${queue.length})` : ""}
              </button>
            )}
          </div>
        </div>
      </footer>

      {/* 保存自定义预设弹窗 */}
      {showSaveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-border bg-surface p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold">保存自定义预设</h3>
              <button
                type="button"
                onClick={() => setShowSaveModal(false)}
                className="text-fg-muted hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs text-fg-muted">预设名称 *</label>
                <input
                  type="text"
                  autoFocus
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="例如：我的 B 站压制 / 达芬奇 1080p 轻量"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-fg-muted">备注说明（可选）</label>
                <input
                  type="text"
                  value={presetDesc}
                  onChange={(e) => setPresetDesc(e.target.value)}
                  placeholder="简短记录用途或参数特点"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none"
                />
              </div>
              <div className="rounded-lg bg-surface-elevated p-2 font-mono text-[11px] text-fg-muted">
                .{params.container} · V: {params.videoCodec} · A: {params.audioCodec}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowSaveModal(false)}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs text-fg-muted hover:text-fg"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleSaveCustomPreset}
                  className="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-hover"
                >
                  保存预设
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
