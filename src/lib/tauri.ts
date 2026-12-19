import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import {
  BatchFileResult,
  CommandPreview,
  CustomPreset,
  EngineStatus,
  ExtractFileResult,
  ExtractOptions,
  ImageConvertOptions,
  ImagesToPdfOptions,
  MediaInfo,
  MediaParams,
  MediaProgressEvent,
  PackOptions,
  PackResult,
  PasswordEntry,
  PdfMergeOptions,
  PdfOperationResult,
  PdfSplitOptions,
  PdfToImagesOptions,
  RpgmBatchResponse,
  RpgmRestoreOptions,
  SimpleProgressEvent,
  TextConvertOptions,
} from "../types";

interface FluxAndroidNative {
  isAndroid(): boolean;
  hasStoragePermission(): boolean;
  requestStoragePermission(): void;
  resolvePath(rawPath: string): string;
  pickFolder(callbackId: string): void;
  getDefaultOutputDir(): string;
  scanMediaFile(path: string): void;
}

declare global {
  interface Window {
    FluxAndroid?: FluxAndroidNative;
    __fluxAndroidCallback?: (id: string, value: string | null) => void;
  }
}

const androidCallbacks = new Map<string, (value: string | null) => void>();

if (typeof window !== "undefined") {
  window.__fluxAndroidCallback = (id: string, value: string | null) => {
    const resolver = androidCallbacks.get(id);
    if (resolver) {
      androidCallbacks.delete(id);
      resolver(value);
    }
  };
}

export const androidBridge = {
  isAndroid(): boolean {
    return typeof window !== "undefined" && !!window.FluxAndroid?.isAndroid();
  },
  hasStoragePermission(): boolean {
    if (!this.isAndroid()) return true;
    try {
      return !!window.FluxAndroid?.hasStoragePermission();
    } catch {
      return false;
    }
  },
  requestStoragePermission(): void {
    window.FluxAndroid?.requestStoragePermission();
  },
  getDefaultOutputDir(): string | null {
    if (!this.isAndroid()) return null;
    try {
      return window.FluxAndroid?.getDefaultOutputDir() ?? null;
    } catch {
      return null;
    }
  },
  scanMediaFile(path: string | null | undefined): void {
    if (this.isAndroid() && path) {
      try {
        window.FluxAndroid?.scanMediaFile(path);
      } catch {
        // ignore
      }
    }
  },
  resolvePath(rawPath: string): string {
    if (!this.isAndroid() || !rawPath) return rawPath;
    try {
      return window.FluxAndroid?.resolvePath(rawPath) || rawPath;
    } catch {
      return rawPath;
    }
  },
};

export function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function pickFiles(options: {
  title?: string;
  multiple?: boolean;
  filters?: { name: string; extensions: string[] }[];
}): Promise<string[]> {
  if (!isTauriEnv()) return [];
  const res = await open({
    title: options.title,
    multiple: options.multiple ?? true,
    directory: false,
    filters: options.filters,
  });
  if (!res) return [];
  const list = Array.isArray(res) ? res : [res];
  if (androidBridge.isAndroid()) {
    return list.map((item) => androidBridge.resolvePath(item));
  }
  return list;
}

export async function pickFolder(title = "选择文件夹"): Promise<string | null> {
  if (!isTauriEnv()) return null;
  // Android 上通过原生 OpenDocumentTree 选择器获取真实文件夹路径
  if (androidBridge.isAndroid() && window.FluxAndroid) {
    return new Promise<string | null>((resolve) => {
      const cbId = `folder_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      androidCallbacks.set(cbId, resolve);
      window.FluxAndroid!.pickFolder(cbId);
    });
  }
  const res = await open({ title, directory: true, multiple: false });
  return typeof res === "string" ? res : null;
}

export async function pickSaveFile(options: {
  title?: string;
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
}): Promise<string | null> {
  if (!isTauriEnv()) return null;
  if (androidBridge.isAndroid()) {
    const dir = androidBridge.getDefaultOutputDir();
    if (!dir) return null;
    const rawName = options.defaultPath || "output.pdf";
    const dot = rawName.lastIndexOf(".");
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const name =
      dot > 0 ? `${rawName.slice(0, dot)}_${stamp}${rawName.slice(dot)}` : `${rawName}_${stamp}`;
    return `${dir}/${name}`;
  }
  const res = await save({
    title: options.title,
    defaultPath: options.defaultPath,
    filters: options.filters,
  });
  return res ?? null;
}

export async function openOutputPath(path: string): Promise<void> {
  if (!isTauriEnv() || !path) return;
  await openPath(path);
}

export const api = {
  getEngineStatus: () => invoke<EngineStatus>("get_engine_status"),
  probeMedia: (path: string) => invoke<MediaInfo>("probe_media", { path }),
  scanMediaFolder: (dir: string) => invoke<string[]>("scan_media_folder", { dir }),
  previewFfmpegCommand: (input: string | null, params: MediaParams, isBatch = false) =>
    invoke<CommandPreview>("preview_ffmpeg_command", { input, params, isBatch }),
  convertMediaBatch: (jobId: string, files: string[], params: MediaParams) =>
    invoke<BatchFileResult[]>("convert_media_batch", { jobId, files, params }),
  cancelMediaJob: (jobId: string) => invoke<void>("cancel_media_job", { jobId }),

  listCustomPresets: () => invoke<CustomPreset[]>("list_custom_presets"),
  saveCustomPreset: (preset: CustomPreset) =>
    invoke<CustomPreset[]>("save_custom_preset", { preset }),
  deleteCustomPreset: (id: string) => invoke<CustomPreset[]>("delete_custom_preset", { id }),
  exportPresetsJson: () => invoke<string>("export_presets_json"),
  importPresetsJson: (json: string) => invoke<CustomPreset[]>("import_presets_json", { json }),

  convertImagesBatch: (jobId: string, files: string[], options: ImageConvertOptions) =>
    invoke<BatchFileResult[]>("convert_images_batch", { jobId, files, options }),

  pdfToImages: (jobId: string, options: PdfToImagesOptions) =>
    invoke<PdfOperationResult>("pdf_to_images", { jobId, options }),
  imagesToPdf: (options: ImagesToPdfOptions) =>
    invoke<PdfOperationResult>("images_to_pdf", { options }),
  mergePdfs: (options: PdfMergeOptions) => invoke<PdfOperationResult>("merge_pdfs", { options }),
  splitPdf: (options: PdfSplitOptions) => invoke<PdfOperationResult>("split_pdf", { options }),

  convertTextString: (input: string, options: TextConvertOptions) =>
    invoke<string>("convert_text_string", { input, options }),
  convertTextFiles: (files: string[], options: TextConvertOptions) =>
    invoke<BatchFileResult[]>("convert_text_files", { files, options }),

  listArchivePasswords: () => invoke<PasswordEntry[]>("list_archive_passwords"),
  saveArchivePassword: (entry: PasswordEntry) =>
    invoke<PasswordEntry[]>("save_archive_password", { entry }),
  deleteArchivePassword: (id: string) => invoke<PasswordEntry[]>("delete_archive_password", { id }),
  importArchivePasswords: (text: string) =>
    invoke<PasswordEntry[]>("import_archive_passwords", { text }),
  exportArchivePasswords: () => invoke<string>("export_archive_passwords"),
  extractArchivesBatch: (jobId: string, files: string[], options: ExtractOptions) =>
    invoke<ExtractFileResult[]>("extract_archives_batch", { jobId, files, options }),
  packArchive: (options: PackOptions) => invoke<PackResult>("pack_archive", { options }),

  scanRpgmFolder: (dir: string) => invoke<string[]>("scan_rpgm_folder", { dir }),
  extractRpgmKey: (path: string) => invoke<string>("extract_rpgm_key", { path }),
  restoreRpgmBatch: (jobId: string, files: string[], options: RpgmRestoreOptions) =>
    invoke<RpgmBatchResponse>("restore_rpgm_batch", { jobId, files, options }),

  onMediaProgress: (cb: (ev: MediaProgressEvent) => void): Promise<UnlistenFn> =>
    listen<MediaProgressEvent>("fluxconv://media-progress", (e) => cb(e.payload)),
  onSimpleProgress: (cb: (ev: SimpleProgressEvent) => void): Promise<UnlistenFn> =>
    listen<SimpleProgressEvent>("fluxconv://simple-progress", (e) => cb(e.payload)),
};
