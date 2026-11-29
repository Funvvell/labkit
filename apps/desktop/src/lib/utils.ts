import { formatDistanceToNow, format, isThisWeek, parseISO } from "date-fns";
import type { LabKitError } from "./types";
import { pinyin } from "pinyin-pro";

export const cx = (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(" ");
export const relativeTime = (value?: string) => {
  if (!value) return "尚未更新";
  const date = parseISO(value);
  return Number.isNaN(date.getTime()) ? value : formatDistanceToNow(date, { addSuffix: true, locale: undefined });
};
export const shortDate = (value?: string) => value ? (() => { const d = parseISO(value); return Number.isNaN(d.getTime()) ? value : format(d, "yyyy-MM-dd"); })() : "未设日期";
export const thisWeek = (value?: string) => { if (!value) return false; const d = parseISO(value); return !Number.isNaN(d.getTime()) && isThisWeek(d); };
export function searchText(value: string): string {
  return `${value} ${pinyin(value, { toneType: "none", type: "array" }).join("")} ${pinyin(value, { pattern: "first", toneType: "none" })}`.toLowerCase();
}
export function matchesQuery(value: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return !needle || searchText(value).includes(needle);
}
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try { return JSON.stringify(error); } catch { return "未知错误"; }
}
export function asLabKitError(error: unknown): LabKitError {
  const result = error instanceof Error ? error as LabKitError : new Error(errorMessage(error)) as LabKitError;
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    result.code = typeof record.code === "string" ? record.code : result.code;
    result.actualSha256 = typeof record.actualSha256 === "string" ? record.actualSha256 : typeof record.actualHash === "string" ? record.actualHash : result.actualSha256;
    result.details = record.details;
  }
  return result;
}
export const statusLabel: Record<string, string> = { planning: "规划中", active: "进行中", paused: "已暂停", done: "已完成", archived: "已归档" };
export const healthLabel: Record<string, string> = { on_track: "正常", at_risk: "有风险", off_track: "受阻" };
export function localDate(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
/** Days since a project last reported, using its creation date when it never has. */
export function daysSinceReport(project: { healthUpdated?: string | null; created?: string }): number | null {
  const value = project.healthUpdated || project.created;
  if (!value) return null;
  const date = parseISO(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor((Date.now() - date.getTime()) / 86400000);
}
export const recordTypeLabel: Record<string, string> = { note: "笔记", experiment: "实验", meeting: "会议", decision: "决定", result: "结果" };
export const projectColors = ["#4F5BD5", "#1F8A72", "#B07A22", "#6B7280", "#A34E78"];
