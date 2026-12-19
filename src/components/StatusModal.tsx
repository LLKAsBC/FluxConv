import React from "react";
import { CheckCircle2, Cpu, RefreshCw, X, XCircle } from "lucide-react";
import { BinaryLocation, EngineStatus } from "../types";

interface Props {
  open: boolean;
  engine: EngineStatus | null;
  onRefresh: () => void;
  onClose: () => void;
}

const sourceLabel: Record<string, string> = {
  bundled: "内置发布版",
  "dev-bundled": "本地内置 (binaries)",
  "android-jni": "Android JNI 内置",
  system: "系统 PATH",
  missing: "未检测到",
};

const Row: React.FC<{ name: string; loc?: BinaryLocation }> = ({ name, loc }) => {
  const ok = loc && loc.source !== "missing";
  return (
    <div className="rounded-lg border border-border bg-surface-elevated/60 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-fg">{name}</span>
        <span
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
            ok ? "bg-accent/15 text-accent" : "bg-danger/15 text-danger"
          }`}
        >
          {ok ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
          {sourceLabel[loc?.source || "missing"] || loc?.source}
        </span>
      </div>
      {loc?.version && <p className="mt-1 font-mono text-[11px] text-fg">{loc.version}</p>}
      {loc?.path && (
        <p className="mt-0.5 break-all font-mono text-[10px] text-fg-muted">{loc.path}</p>
      )}
    </div>
  );
};

export const StatusModal: React.FC<Props> = ({ open, engine, onRefresh, onClose }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-xl border border-border bg-surface p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-semibold">底层引擎状态与开源信息</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              title="重新检测引擎"
              className="rounded-lg border border-border p-1.5 text-fg-muted hover:text-fg"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-fg-muted hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          {engine && (
            <div className="text-xs text-fg-muted">
              当前运行平台：
              <span className="font-mono text-fg">
                {engine.platform} / {engine.arch}
              </span>
            </div>
          )}

          <Row name="FFmpeg（音视频与字幕引擎）" loc={engine?.ffmpeg} />
          <Row name="FFprobe（媒体流探测）" loc={engine?.ffprobe} />
          <Row name="Pdfium（PDF 高精度渲染转图片）" loc={engine?.pdfium} />

          <div className="rounded-lg border border-border bg-surface-elevated/60 p-2.5">
            <div className="mb-1 text-xs font-semibold text-fg">检测到的 GPU 硬件编码器</div>
            {engine && engine.hwEncoders.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {engine.hwEncoders.map((hw) => (
                  <span
                    key={hw}
                    className="rounded bg-accent/15 px-2 py-0.5 font-mono text-[11px] text-accent"
                  >
                    {hw}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-fg-muted">未检测到可用硬件编码器（将使用 CPU 软编）</p>
            )}
          </div>

          <div className="rounded-lg border border-border bg-bg p-2.5 text-[11px] leading-relaxed text-fg-muted">
            <strong className="text-fg">开源协议（GPL-3.0）：</strong>
            FluxConv 基于 Tauri 2 与 Rust 构建，发布包内置完整版 FFmpeg（GPL）与 Pdfium（Apache-2.0），
            源码托管于 GitHub 时请保持 GPL-3.0 协议并保留第三方组件许可证说明。
          </div>
        </div>
      </div>
    </div>
  );
};
