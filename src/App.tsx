import React, { useCallback, useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Activity,
  Archive,
  Code2,
  FileText,
  Film,
  Image as ImageIcon,
  KeyRound,
  Monitor,
  Moon,
  ShieldAlert,
  Sun,
} from "lucide-react";
import { ArchiveModule } from "./components/ArchiveModule";
import { ImageModule } from "./components/ImageModule";
import { MediaModule } from "./components/MediaModule";
import { PdfModule } from "./components/PdfModule";
import { RpgmModule } from "./components/RpgmModule";
import { StatusModal } from "./components/StatusModal";
import { TextModule } from "./components/TextModule";
import { androidBridge, api, isTauriEnv } from "./lib/tauri";
import { EngineStatus, ModuleId, ThemeMode } from "./types";

interface Toast {
  id: number;
  msg: string;
  type: "ok" | "error" | "info";
}

const NAV_ITEMS: { id: ModuleId; label: string; shortLabel: string; icon: React.ElementType }[] = [
  { id: "media", label: "音视频 / 字幕", shortLabel: "音视频", icon: Film },
  { id: "image", label: "图片 / SVG", shortLabel: "图片", icon: ImageIcon },
  { id: "pdf", label: "PDF 工具箱", shortLabel: "PDF", icon: FileText },
  { id: "text", label: "文本 / 数据", shortLabel: "文本", icon: Code2 },
  { id: "archive", label: "压缩 / 归档", shortLabel: "压缩包", icon: Archive },
  { id: "rpgm", label: "RPGM 解密", shortLabel: "RPGM", icon: KeyRound },
];

export default function App() {
  const [activeModule, setActiveModule] = useState<ModuleId>("media");
  const [theme, setTheme] = useState<ThemeMode>(
    () => (localStorage.getItem("fluxconv_theme") as ThemeMode) || "system"
  );
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [showStatus, setShowStatus] = useState(false);
  const [droppedPaths, setDroppedPaths] = useState<string[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [androidStorageGranted, setAndroidStorageGranted] = useState<boolean>(() =>
    androidBridge.hasStoragePermission()
  );

  const notify = useCallback((msg: string, type: "ok" | "error" | "info" = "info") => {
    const id = Date.now();
    setToast({ id, msg, type });
    setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 3600);
  }, []);

  useEffect(() => {
    if (!androidBridge.isAndroid()) return;
    const sync = () => setAndroidStorageGranted(androidBridge.hasStoragePermission());
    sync();
    window.addEventListener("flux-android-resume", sync);
    return () => window.removeEventListener("flux-android-resume", sync);
  }, []);

  useEffect(() => {
    localStorage.setItem("fluxconv_theme", theme);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = theme === "system" ? (mq.matches ? "dark" : "light") : theme;
      document.documentElement.setAttribute("data-theme", resolved);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  const refreshEngine = useCallback(() => {
    if (!isTauriEnv()) return;
    api
      .getEngineStatus()
      .then(setEngine)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshEngine();
  }, [refreshEngine]);

  useEffect(() => {
    if (!isTauriEnv() || androidBridge.isAndroid()) return;
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over" || event.payload.type === "enter") {
          setIsDragging(true);
        } else if (event.payload.type === "drop") {
          setIsDragging(false);
          if (event.payload.paths.length > 0) {
            setDroppedPaths(event.payload.paths);
          }
        } else {
          setIsDragging(false);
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

  const clearDropped = useCallback(() => setDroppedPaths([]), []);

  const cycleTheme = () => {
    setTheme((t) => (t === "system" ? "dark" : t === "dark" ? "light" : "system"));
  };

  const ThemeIcon = theme === "system" ? Monitor : theme === "dark" ? Moon : Sun;
  const themeLabel = theme === "system" ? "跟随系统" : theme === "dark" ? "深色" : "浅色";

  const ffmpegReady = engine && engine.ffmpeg.source !== "missing";

  return (
    <div className="flex h-full flex-col bg-bg text-fg md:flex-row">
      {/* 桌面端左侧侧边栏（6 模块） */}
      <aside className="hidden w-52 shrink-0 flex-col border-r border-border bg-surface p-3 md:flex">
        <div className="mb-4 flex items-center gap-2.5 px-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-accent/50 bg-surface-elevated font-mono text-xs font-bold text-accent">
            FC
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight">FluxConv</h1>
            <p className="text-[11px] text-fg-muted">v1.1.0 · 轻量全能转换</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto" aria-label="主导航">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveModule(item.id)}
                className={`flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition ${
                  active
                    ? "bg-accent/15 text-accent"
                    : "text-fg-muted hover:bg-surface-elevated hover:text-fg"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="space-y-1.5 border-t border-border pt-3">
          <button
            type="button"
            onClick={() => setShowStatus(true)}
            className="flex min-h-[34px] w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-fg-muted transition hover:bg-surface-elevated hover:text-fg"
          >
            <span className="inline-flex items-center gap-2">
              <Activity className="h-3.5 w-3.5" />
              引擎状态
            </span>
            <span
              className={`h-2 w-2 rounded-full ${ffmpegReady ? "bg-accent" : "bg-warning"}`}
            />
          </button>
          <button
            type="button"
            onClick={cycleTheme}
            className="flex min-h-[34px] w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-fg-muted transition hover:bg-surface-elevated hover:text-fg"
          >
            <span className="inline-flex items-center gap-2">
              <ThemeIcon className="h-3.5 w-3.5" />
              主题
            </span>
            <span className="text-[11px]">{themeLabel}</span>
          </button>
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* 移动端顶部简洁栏 */}
        <header className="flex shrink-0 items-center justify-between border-b border-border bg-surface px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:hidden">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md border border-accent/50 bg-surface-elevated font-mono text-[10px] font-bold text-accent">
              FC
            </span>
            <span className="text-[13px] font-bold">FluxConv</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowStatus(true)}
              aria-label="引擎状态"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-elevated"
            >
              <Activity className={`h-4 w-4 ${ffmpegReady ? "text-accent" : "text-warning"}`} />
            </button>
            <button
              type="button"
              onClick={cycleTheme}
              aria-label="切换主题"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-elevated"
            >
              <ThemeIcon className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Android 未授予所有文件访问权限时的醒目授权条 */}
        {androidBridge.isAndroid() && !androidStorageGranted && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-warning/40 bg-warning/15 px-3 py-2 text-[11px] text-warning">
            <div className="flex min-w-0 items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span className="leading-snug">
                尚未授予「所有文件访问权限」，授权后可直接读写手机文件夹
              </span>
            </div>
            <button
              type="button"
              onClick={() => androidBridge.requestStoragePermission()}
              className="shrink-0 rounded-lg bg-warning px-2.5 py-1 text-[11px] font-semibold text-black"
            >
              立即授权
            </button>
          </div>
        )}

        {/* 主工作区 */}
        <main className="relative min-h-0 flex-1 overflow-hidden p-2.5 sm:p-3">
          {activeModule === "media" && (
            <MediaModule
              engine={engine}
              droppedPaths={droppedPaths}
              onClearDropped={clearDropped}
              onNotify={notify}
            />
          )}
          {activeModule === "image" && (
            <ImageModule
              droppedPaths={droppedPaths}
              onClearDropped={clearDropped}
              onNotify={notify}
            />
          )}
          {activeModule === "pdf" && (
            <PdfModule
              engine={engine}
              droppedPaths={droppedPaths}
              onClearDropped={clearDropped}
              onNotify={notify}
            />
          )}
          {activeModule === "text" && (
            <TextModule
              droppedPaths={droppedPaths}
              onClearDropped={clearDropped}
              onNotify={notify}
            />
          )}
          {activeModule === "archive" && (
            <ArchiveModule
              droppedPaths={droppedPaths}
              onClearDropped={clearDropped}
              onNotify={notify}
            />
          )}
          {activeModule === "rpgm" && (
            <RpgmModule
              droppedPaths={droppedPaths}
              onClearDropped={clearDropped}
              onNotify={notify}
            />
          )}

          {/* 桌面端全窗口拖放提示遮罩 */}
          {isDragging && !androidBridge.isAndroid() && (
            <div className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-bg/85 backdrop-blur-xs">
              <p className="rounded-lg bg-surface px-5 py-3 text-sm font-semibold text-accent shadow-lg">
                松开鼠标以添加到当前转换队列
              </p>
            </div>
          )}
        </main>

        {/* 移动端可横向滑动底部导航（6 个模块，不拥挤、支持触控滑动） */}
        <nav
          aria-label="移动端主导航"
          className="no-scrollbar flex shrink-0 snap-x snap-mandatory gap-1 overflow-x-auto border-t border-border bg-surface px-1.5 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] md:hidden"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveModule(item.id)}
                className={`flex min-h-[48px] min-w-[74px] flex-1 shrink-0 snap-start flex-col items-center justify-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                  active
                    ? "bg-accent/15 text-accent"
                    : "text-fg-muted hover:bg-surface-elevated"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="whitespace-nowrap">{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <StatusModal
        open={showStatus}
        engine={engine}
        onRefresh={refreshEngine}
        onClose={() => setShowStatus(false)}
      />

      {toast && (
        <div
          role="status"
          className={`fixed bottom-16 right-3 z-50 max-w-[calc(100vw-24px)] rounded-lg border px-3 py-2 text-xs font-medium shadow-lg md:bottom-4 md:right-4 md:max-w-sm ${
            toast.type === "error"
              ? "border-danger/50 bg-surface text-danger"
              : toast.type === "ok"
                ? "border-accent/50 bg-surface text-accent"
                : "border-border bg-surface text-fg"
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
