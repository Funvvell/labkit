import { convertFileSrc } from "@tauri-apps/api/core";
import { isDesktop } from "../host/services/ipc";

/** Resolve an absolute file path to a Tauri asset URL (streams large media). */
export function assetUrl(absolutePath: string | undefined): string {
  if (!absolutePath || !isDesktop) return "";
  try { return convertFileSrc(absolutePath); } catch { return ""; }
}

export function previewFileName(path: string): string {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? path;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}
