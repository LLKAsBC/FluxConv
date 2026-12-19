import React, { useEffect, useState } from "react";
import {
  Archive,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FolderArchive,
  FolderOpen,
  FolderPlus,
  KeyRound,
  Loader2,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { formatBytes } from "../data/presets";
import { androidBridge, api, openOutputPath, pickFiles, pickFolder, pickSaveFile } from "../lib/tauri";
import { ExtractFileResult, PackOptions, PasswordEntry } from "../types";
import { CustomSelect } from "./CustomSelect";

type ArchiveSubMode = "extract" | "pack" | "passwords";

interface Props {
  droppedPaths: string[];
  onClearDropped: () => void;
  onNotify: (msg: string, type?: "ok" | "error" | "info") => void;
}

export const ArchiveModule: React.FC<Props> = ({ droppedPaths, onClearDropped, onNotify }) => {
  const isMobile = androidBridge.isAndroid();
  const [subMode, setSubMode] = useState<ArchiveSubMode>("extract");

  // 智能解压
  const [extractFiles, setExtractFiles] = useState<string[]>([]);
  const [manualPassword, setManualPassword] = useState("");
  const [usePasswordBook, setUsePasswordBook] = useState(true);
  const [smartFolder, setSmartFolder] = useState(true);
  const [extractOutDir, setExtractOutDir] = useState("");
  const [extractResults, setExtractResults] = useState<Record<string, ExtractFileResult>>({});
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);

  // 打包压缩
  const [packInputs, setPackInputs] = useState<string[]>([]);
  const [packFormat, setPackFormat] = useState<PackOptions["format"]>("zip");
  const [packPassword, setPackPassword] = useState("");
  const [packResultMsg, setPackResultMsg] = useState<string | null>(null);
  const [packOutputPath, setPackOutputPath] = useState<string | null>(null);

  // 本地密码库
  const [passwords, setPasswords] = useState<PasswordEntry[]>([]);
  const [newPassword, setNewPassword] = useState("");
  const [newNote, setNewNote] = useState("");
  const [revealIds, setRevealIds] = useState<Record<string, boolean>>({});
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkText, setBulkText] = useState("");

  useEffect(() => {
    api
      .listArchivePasswords()
      .then(setPasswords)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (droppedPaths.length === 0) return;
    if (subMode === "pack") {
      setPackInputs((prev) => Array.from(new Set([...prev, ...droppedPaths])));
    } else {
      setSubMode("extract");
      setExtractFiles((prev) => Array.from(new Set([...prev, ...droppedPaths])));
    }
    onClearDropped();
  }, [droppedPaths, subMode, onClearDropped]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .onSimpleProgress((ev) => {
        if (ev.module === "archive") setProgress(ev.percent);
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handlePickArchives = async () => {
    const picked = await pickFiles({
      title: "选择要解压的压缩包",
      multiple: true,
      filters: [
        { name: "压缩归档", extensions: ["zip", "7z", "tar", "gz", "tgz", "xz", "txz", "zst", "tzst"] },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (picked.length) {
      setExtractFiles((prev) => Array.from(new Set([...prev, ...picked])));
    }
  };

  const handleExtract = async () => {
    if (extractFiles.length === 0) return;
    setRunning(true);
    setProgress(0);
    setExtractResults({});
    try {
      const res = await api.extractArchivesBatch(`arc-${Date.now()}`, extractFiles, {
        manualPassword: manualPassword.trim() || null,
        usePasswordBook,
        outputDir: extractOutDir.trim() || null,
        smartFolder,
      });
      const map: Record<string, ExtractFileResult> = {};
      for (const item of res) map[item.input] = item;
      setExtractResults(map);
      const ok = res.filter((r) => r.status === "done").length;
      const err = res.filter((r) => r.status === "error").length;
      onNotify(`解压完成：成功 ${ok}，失败 ${err}`, err > 0 ? "error" : "ok");
    } catch (e) {
      onNotify(`解压出错: ${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const handlePack = async () => {
    if (packInputs.length === 0) return;
    const defaultName = `archive.${packFormat}`;
    const ext = packFormat.includes(".") ? packFormat.split(".").pop()! : packFormat;
    const savePath = await pickSaveFile({
      title: "保存压缩包",
      defaultPath: defaultName,
      filters: [{ name: packFormat.toUpperCase(), extensions: [ext] }],
    });
    if (!savePath) return;

    setRunning(true);
    setPackResultMsg(null);
    setPackOutputPath(null);
    try {
      const res = await api.packArchive({
        inputs: packInputs,
        outputPath: savePath,
        format: packFormat,
        password: packPassword.trim() || null,
      });
      setPackResultMsg(`${res.message}（${formatBytes(res.sizeBytes)}）`);
      setPackOutputPath(res.output);
      onNotify("打包完成", "ok");
    } catch (e) {
      onNotify(`打包失败: ${e}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const handleAddPassword = async () => {
    if (!newPassword.trim()) {
      onNotify("请输入密码", "error");
      return;
    }
    try {
      const updated = await api.saveArchivePassword({
        id: "",
        password: newPassword.trim(),
        note: newNote.trim(),
        createdAt: Math.floor(Date.now() / 1000),
      });
      setPasswords(updated);
      setNewPassword("");
      setNewNote("");
      onNotify("已添加到本地密码库", "ok");
    } catch (e) {
      onNotify(`添加失败: ${e}`, "error");
    }
  };

  const handleDeletePassword = async (id: string) => {
    try {
      const updated = await api.deleteArchivePassword(id);
      setPasswords(updated);
      onNotify("已移除密码", "info");
    } catch (e) {
      onNotify(`删除失败: ${e}`, "error");
    }
  };

  const handleBulkImport = async () => {
    if (!bulkText.trim()) return;
    try {
      const updated = await api.importArchivePasswords(bulkText);
      setPasswords(updated);
      setBulkText("");
      setShowBulkImport(false);
      onNotify(`导入完成，当前密码库共 ${updated.length} 条`, "ok");
    } catch (e) {
      onNotify(`导入失败: ${e}`, "error");
    }
  };

  const handleExportPasswords = async () => {
    try {
      const text = await api.exportArchivePasswords();
      if (!text) {
        onNotify("密码库为空", "info");
        return;
      }
      await navigator.clipboard.writeText(text);
      onNotify("已复制全部密码到剪贴板", "ok");
    } catch (e) {
      onNotify(`导出失败: ${e}`, "error");
    }
  };

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden">
      {/* 顶部三模式切换 */}
      <div className="grid shrink-0 grid-cols-3 gap-1.5 rounded-xl border border-border bg-surface p-1.5">
        {(
          [
            ["extract", "智能解压", FolderArchive],
            ["pack", "打包压缩", Archive],
            ["passwords", `密码库 (${passwords.length})`, KeyRound],
          ] as [ArchiveSubMode, string, React.ElementType][]
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubMode(id)}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
              subMode === id
                ? "bg-accent text-on-accent"
                : "text-fg-muted hover:bg-surface-elevated hover:text-fg"
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {subMode === "extract" && (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
          {/* 左侧待解压列表 */}
          <section className="flex min-h-[220px] flex-col rounded-xl border border-border bg-surface lg:col-span-7 lg:min-h-0">
            <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
              <span className="text-xs font-semibold sm:text-sm">
                压缩包队列 ({extractFiles.length})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePickArchives}
                  disabled={running}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-surface-elevated px-2.5 py-1 text-xs font-medium hover:bg-muted"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加压缩包
                </button>
                {extractFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setExtractFiles([]);
                      setExtractResults({});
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
              {extractFiles.length === 0 ? (
                <div
                  onClick={handlePickArchives}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && handlePickArchives()}
                  className="flex h-full min-h-[180px] cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-border p-5 text-center transition hover:border-accent"
                >
                  <FolderArchive className="mb-2.5 h-8 w-8 text-fg-muted" />
                  <p className="text-xs font-medium text-fg sm:text-sm">
                    {isMobile ? "点击选择要解压的压缩包" : "拖放压缩包到窗口，或点击添加"}
                  </p>
                  <p className="mt-1 text-[11px] text-fg-muted">
                    纯 Rust 支持 ZIP / 7z / TAR / TAR.GZ / TAR.XZ / TAR.ZST（含加密 ZIP 与 7z）
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {extractFiles.map((f) => {
                    const res = extractResults[f];
                    return (
                      <div
                        key={f}
                        className="rounded-lg border border-border bg-surface-elevated/50 px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-xs font-medium sm:text-sm" title={f}>
                            {f.split(/[\\/]/).pop()}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {res?.status === "done" && res.outputDir && (
                              <button
                                type="button"
                                onClick={() => openOutputPath(res.outputDir!)}
                                className="inline-flex items-center gap-1 rounded bg-accent/15 px-2 py-0.5 text-xs text-accent"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                打开目录
                              </button>
                            )}
                            {res?.status === "error" && (
                              <XCircle className="h-4 w-4 text-danger" />
                            )}
                            {!running && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExtractFiles((prev) => prev.filter((x) => x !== f))
                                }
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

          {/* 右侧解压选项 */}
          <section className="flex flex-col rounded-xl border border-border bg-surface lg:col-span-5 lg:min-h-0">
            <div className="border-b border-border px-3 py-2.5">
              <h2 className="text-xs font-semibold sm:text-sm">智能解压与密码选项</h2>
            </div>

            <div className="flex-1 space-y-3.5 overflow-y-auto p-3">
              <label className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-elevated/40 p-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={smartFolder}
                  onChange={(e) => setSmartFolder(e.target.checked)}
                  className="mt-0.5 accent-accent"
                />
                <span>
                  <strong className="block text-fg">智能解压目录（防套娃）</strong>
                  <span className="text-[11px] text-fg-muted">
                    包内只有一个顶层文件夹时直接解压；否则自动解压到与压缩包同名的文件夹
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-elevated/40 p-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={usePasswordBook}
                  onChange={(e) => setUsePasswordBook(e.target.checked)}
                  className="mt-0.5 accent-accent"
                />
                <span>
                  <strong className="block text-fg">
                    加密包自动尝试本地密码库（当前 {passwords.length} 条）
                  </strong>
                  <span className="text-[11px] text-fg-muted">
                    遇到加密 ZIP / 7z 时按顺序自动匹配你保存的常用解压密码
                  </span>
                </span>
              </label>

              <div>
                <label className="mb-1 block text-xs text-fg-muted">临时解压密码（优先尝试，可选）</label>
                <input
                  type="text"
                  value={manualPassword}
                  onChange={(e) => setManualPassword(e.target.value)}
                  placeholder="留空则先试无密码，再自动轮询密码库"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-2 text-xs text-fg"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-fg-muted">解压输出位置</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={extractOutDir}
                    onChange={(e) => setExtractOutDir(e.target.value)}
                    placeholder={
                      isMobile ? "默认：源目录或 Download/FluxConv/" : "默认：压缩包同级目录"
                    }
                    className="min-w-0 flex-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const d = await pickFolder("选择解压输出目录");
                      if (d) setExtractOutDir(d);
                    }}
                    className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 hover:border-accent"
                  >
                    <FolderOpen className="h-4 w-4" />
                  </button>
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
                onClick={handleExtract}
                disabled={running || extractFiles.length === 0}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40 sm:text-sm"
              >
                {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
                {running ? "正在解压..." : `开始智能解压 (${extractFiles.length})`}
              </button>
            </div>
          </section>
        </div>
      )}

      {subMode === "pack" && (
        <div className="flex-1 overflow-y-auto rounded-xl border border-border bg-surface p-3.5">
          <div className="mx-auto max-w-2xl space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-fg-muted">
                待打包文件/文件夹 ({packInputs.length})
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const p = await pickFiles({ title: "添加要打包的文件", multiple: true });
                    if (p.length) setPackInputs((prev) => Array.from(new Set([...prev, ...p])));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-surface-elevated px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加文件
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const d = await pickFolder("添加要打包的文件夹");
                    if (d) setPackInputs((prev) => Array.from(new Set([...prev, d])));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-surface-elevated px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  添加文件夹
                </button>
                {packInputs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPackInputs([])}
                    className="rounded-lg px-2 py-1.5 text-xs text-fg-muted hover:text-danger"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-surface-elevated/40 p-2">
              {packInputs.length === 0 ? (
                <p className="py-8 text-center text-xs text-fg-muted">
                  {isMobile ? "点击上方添加文件或文件夹" : "拖放文件/文件夹到窗口，或点击上方添加"}
                </p>
              ) : (
                packInputs.map((item) => (
                  <div
                    key={item}
                    className="flex items-center justify-between gap-2 rounded-md bg-surface px-2.5 py-1.5 text-xs"
                  >
                    <span className="min-w-0 flex-1 truncate" title={item}>
                      {item.split(/[\\/]/).pop()}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPackInputs((prev) => prev.filter((x) => x !== item))}
                      className="p-0.5 text-fg-muted hover:text-danger"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-fg-muted">目标格式</label>
                <CustomSelect
                  title="选择打包格式"
                  value={packFormat}
                  onChange={(v) => setPackFormat(v as PackOptions["format"])}
                  groups={[
                    {
                      options: [
                        { value: "zip", label: ".ZIP（最通用 · 支持 AES-256 加密）" },
                        { value: "7z", label: ".7Z（高压缩 · 支持 AES-256 加密）" },
                        { value: "tar.gz", label: ".TAR.GZ（Linux 常用）" },
                        { value: "tar.xz", label: ".TAR.XZ（极高压缩率）" },
                        { value: "tar", label: ".TAR（仅归档不压缩）" },
                      ],
                    },
                  ]}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-fg-muted">
                  设置压缩密码（仅 ZIP / 7z 支持，留空不加密）
                </label>
                <input
                  type="text"
                  disabled={packFormat !== "zip" && packFormat !== "7z"}
                  value={packPassword}
                  onChange={(e) => setPackPassword(e.target.value)}
                  placeholder="可选密码"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-2 text-xs disabled:opacity-40"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handlePack}
              disabled={running || packInputs.length === 0}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-accent px-5 py-2 text-xs font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40 sm:text-sm"
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
              开始打包
            </button>

            {packResultMsg && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-accent/40 bg-accent/10 p-3 text-xs text-accent">
                <span>{packResultMsg}</span>
                {packOutputPath && (
                  <button
                    type="button"
                    onClick={() => openOutputPath(packOutputPath)}
                    className="shrink-0 rounded bg-accent px-2.5 py-1 text-xs font-semibold text-on-accent"
                  >
                    打开
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {subMode === "passwords" && (
        <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-border bg-surface p-3.5">
          <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-fg-muted">
                保存你常用的解压密码，解压加密 ZIP / 7z 时会自动按顺序尝试。
              </p>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowBulkImport((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-xs hover:border-accent"
                >
                  <Upload className="h-3.5 w-3.5" />
                  批量导入
                </button>
                <button
                  type="button"
                  onClick={handleExportPasswords}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-xs hover:border-accent"
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制导出
                </button>
              </div>
            </div>

            {showBulkImport && (
              <div className="space-y-2 rounded-lg border border-border bg-surface-elevated/50 p-2.5">
                <textarea
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  rows={4}
                  placeholder={"每行一个密码，可附带 # 备注，例如：\n123456 # 常见密码\nmybackup # 个人备份"}
                  className="w-full rounded-lg border border-border bg-surface p-2 font-mono text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkImport(false)}
                    className="rounded-lg border border-border px-3 py-1 text-xs text-fg-muted"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkImport}
                    className="rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-on-accent"
                  >
                    确认导入
                  </button>
                </div>
              </div>
            )}

            {/* 新增密码行 */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <input
                type="text"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="输入常用解压密码 *"
                className="rounded-lg border border-border bg-surface-elevated px-2.5 py-2 font-mono text-xs sm:col-span-5"
              />
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="备注（如：某某论坛 / 个人归档）"
                className="rounded-lg border border-border bg-surface-elevated px-2.5 py-2 text-xs sm:col-span-5"
              />
              <button
                type="button"
                onClick={handleAddPassword}
                className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-hover sm:col-span-2"
              >
                <Plus className="h-3.5 w-3.5" />
                添加
              </button>
            </div>

            {/* 密码列表 */}
            <div className="flex-1 space-y-1.5 overflow-y-auto">
              {passwords.length === 0 ? (
                <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-border text-xs text-fg-muted">
                  暂无保存的密码，可在上方添加或批量导入
                </div>
              ) : (
                passwords.map((entry) => {
                  const visible = !!revealIds[entry.id];
                  return (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-elevated/40 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-mono font-medium text-fg">
                          {visible ? entry.password : "•".repeat(Math.min(12, Math.max(6, entry.password.length)))}
                        </div>
                        {entry.note && (
                          <div className="mt-0.5 text-[11px] text-fg-muted">{entry.note}</div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setRevealIds((m) => ({ ...m, [entry.id]: !m[entry.id] }))
                          }
                          aria-label={visible ? "隐藏密码" : "显示密码"}
                          className="rounded p-1.5 text-fg-muted hover:text-fg"
                        >
                          {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(entry.password);
                            onNotify("已复制密码", "ok");
                          }}
                          aria-label="复制密码"
                          className="rounded p-1.5 text-fg-muted hover:text-fg"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePassword(entry.id)}
                          aria-label="删除密码"
                          className="rounded p-1.5 text-fg-muted hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
