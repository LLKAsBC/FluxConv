import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import {
  BatchFileResult,
  CommandPreview,
  CustomPreset,
  EngineStatus,
  ImageConvertOptions,
  ImagesToPdfOptions,
  MediaInfo,
  MediaParams,
  MediaProgressEvent,
  PdfMergeOptions,
  PdfOperationResult,
  PdfSplitOptions,
  PdfToImagesOptions,
  SimpleProgressEvent,
  TextConvertOptions,
} from "../types";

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
  return Array.isArray(res) ? res : [res];
}

export async function pickFolder(title = "选择文件夹"): Promise<string | null> {
  if (!isTauriEnv()) return null;
  const res = await open({ title, directory: true, multiple: false });
  return typeof res === "string" ? res : null;
}

export async function pickSaveFile(options: {
  title?: string;
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
}): Promise<string | null> {
  if (!isTauriEnv()) return null;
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
  previewFfmpegCommand: (input: string | null, params: MediaParams) =>
    invoke<CommandPreview>("preview_ffmpeg_command", { input, params }),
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

  onMediaProgress: (cb: (ev: MediaProgressEvent) => void): Promise<UnlistenFn> =>
    listen<MediaProgressEvent>("fluxconv://media-progress", (e) => cb(e.payload)),
  onSimpleProgress: (cb: (ev: SimpleProgressEvent) => void): Promise<UnlistenFn> =>
    listen<SimpleProgressEvent>("fluxconv://simple-progress", (e) => cb(e.payload)),
};
