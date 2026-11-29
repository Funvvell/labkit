import { ipc } from "./ipc";
import { asLabKitError } from "../../lib/utils";
import type { DirEntry, HistoryItem, TextFile, TrashItem, VaultInfo } from "../../lib/types";

export const vaultKeys = { info: ["vault", "info"] as const, dir: (path: string) => ["vault", "dir", path] as const, text: (path: string) => ["vault", "text", path] as const };
let currentRoot = "";
const slashes = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
const normalizeInfo = (value: unknown): VaultInfo | null => {
  if (!value) return null;
  const row = value as Record<string, unknown>;
  const root = String(row.rootPath ?? row.root ?? "");
  currentRoot = slashes(root);
  return { root, rootPath: root, name: String(row.name ?? root.split(/[\\/]/).filter(Boolean).at(-1) ?? "LabKit Vault"), exists: row.exists !== false, writable: row.writable !== false, marker: row.marker !== false, projectCount: Number(row.projectCount ?? 0) };
};
const normalizeText = (value: unknown): TextFile => {
  const row = value as Record<string, unknown>;
  return { path: String(row.path ?? ""), text: String(row.text ?? ""), sha256: String(row.sha256 ?? row.hash ?? ""), hash: row.hash ? String(row.hash) : undefined, mtimeMs: Number(row.mtimeMs ?? Date.now()), size: Number(row.size ?? String(row.text ?? "").length) };
};
async function relativePath(path: string): Promise<string> {
  if (!currentRoot) await vaultService.info();
  const value = slashes(path);
  if (!currentRoot) return value.replace(/^\/+/, "");
  if (value.toLowerCase() === currentRoot.toLowerCase()) return "";
  if (value.toLowerCase().startsWith(`${currentRoot.toLowerCase()}/`)) return value.slice(currentRoot.length + 1);
  return value.replace(/^\/+/, "");
}
export class VaultService {
  async info() { try { return normalizeInfo(await ipc.invoke("vault_info")); } catch (error) { if (asLabKitError(error).code === "NOT_FOUND") return null; throw error; } }
  async open(path: string) { return normalizeInfo(await ipc.invoke("vault_open", { path })); }
  async create(parentPath: string, name: string, sample = true) { return normalizeInfo(await ipc.invoke("vault_create", { parentPath, name, sample })); }
  async read(path: string) { return normalizeText(await ipc.invoke("vault_read_text", { path: await relativePath(path) })); }
  async readBatch(paths: string[]) { const rows = await ipc.invoke<unknown[]>("vault_read_batch", { paths: await Promise.all(paths.map(relativePath)) }); return rows.map(normalizeText); }
  async write(path: string, value: string, expectedSha256?: string) { return normalizeText(await ipc.invoke("vault_write_text", { path: await relativePath(path), text: value, expectedSha256 })); }
  async listDir(path: string) { const rows = await ipc.invoke<unknown[]>("vault_list_dir", { path: await relativePath(path) }); return rows.map((row) => { const item = row as Record<string, unknown>; return { path: String(item.path ?? ""), name: String(item.name ?? ""), isDir: Boolean(item.isDir ?? item.kind === "dir"), size: Number(item.size ?? 0), mtimeMs: Number(item.mtimeMs ?? 0) } satisfies DirEntry; }); }
  async createBundle(folder: string, files: Array<{ path: string; text: string }>, dirs: string[] = []) { return ipc.invoke("vault_create_bundle", { folder: await relativePath(folder), files, dirs }); }
  async trash(path: string) { return ipc.invoke("vault_trash", { path: await relativePath(path) }); }
  async listTrash(): Promise<TrashItem[]> { const rows = await ipc.invoke<Array<Record<string, unknown>>>("vault_list_trash"); return rows.map((row) => ({ id: String(row.id), path: String(row.path ?? row.originalPath ?? ""), originalPath: String(row.originalPath ?? row.originalRelPath ?? row.path ?? ""), trashedAt: String(row.trashedAt ?? row.deletedAt ?? row.createdAt ?? "") })); }
  async restoreTrash(id: string) { return ipc.invoke("vault_restore_trash", { id }); }
  async clearTrash() { return ipc.invoke("vault_clear_trash"); }
  async history(path: string): Promise<HistoryItem[]> { const rows = await ipc.invoke<Array<Record<string, unknown>>>("vault_history_list", { path: await relativePath(path) }); return rows.map((row) => ({ id: String(row.id), path, createdAt: String(row.createdAt ?? row.timestamp ?? ""), sha256: String(row.sha256 ?? row.hash ?? ""), size: Number(row.size ?? 0) })); }
  async historyRead(id: string) { return ipc.invoke<{ id: string; text: string; createdAt?: string }>("vault_history_read", { id }); }
  async historyRestore(id: string, expectedSha256: string) { return ipc.invoke("vault_history_restore", { id, expectedSha256 }); }
  async saveConflictCopy(path: string, value: string) { return ipc.invoke<{ path: string }>("vault_save_conflict_copy", { path: await relativePath(path), text: value }); }
}
export const vaultService = new VaultService();
