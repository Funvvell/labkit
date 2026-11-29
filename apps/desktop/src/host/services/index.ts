import { ipc } from "./ipc";
import type { DocHit, FilePreview, IndexRoot, IndexStats, ScanProgress } from "../../lib/types";

const rows = async <T>(command: string, args: Record<string, unknown> = {}) => {
  const value = await ipc.invoke<T[] | { items?: T[]; roots?: T[]; results?: T[] }>(command, args);
  return Array.isArray(value) ? value : value.items ?? value.roots ?? value.results ?? [];
};
const rel = (path: string) => path.replace(/\\/g, "/").replace(/^\/+/, "");
const fileRows = async (command: string, args: Record<string, unknown>, fallbackRoot = "self") => {
  const items = await rows<Record<string, unknown>>(command, args);
  return items.map((item) => ({
    fileId: String(item.fileId ?? item.path ?? item.relPath ?? ""),
    rootId: String(item.rootId ?? fallbackRoot),
    path: String(item.path ?? item.relPath ?? ""),
    name: String(item.name ?? String(item.path ?? item.relPath ?? "").split(/[\\/]/).at(-1) ?? ""),
    ext: String(item.ext ?? ""),
    kind: String(item.kind ?? ""),
    size: Number(item.size ?? 0),
    mtimeMs: Number(item.mtimeMs ?? 0),
    missing: Boolean(item.missing),
    isDir: Boolean(item.isDir ?? item.kind === "dir"),
    cloud: Boolean(item.cloud)
  }));
};
export class IndexService {
  listDir(rootId: string, path: string) { return fileRows("index_list_dir", { rootId, path: rel(path) }, rootId); }
  preview(rootId: string, path: string) { return ipc.invoke<FilePreview>("index_preview", { rootId, path: rel(path) }); }
  readBinary(rootId: string, path: string) { return ipc.invoke<ArrayBuffer>("file_read_binary", { rootId, path: rel(path) }); }
  thumbnail(rootId: string, path: string) { return ipc.invoke<{ dataUrl: string | null }>("index_thumbnail", { rootId, path: rel(path) }); }
  searchFiles(query: string) { return fileRows("index_search_files", { query }); }
  async searchDocs(query: string): Promise<DocHit[]> {
    const items = await rows<Record<string, unknown>>("index_search_docs", { query });
    return items.map((item) => ({
      path: String(item.path ?? ""),
      docId: String(item.docId ?? ""),
      projectId: String(item.projectId ?? ""),
      title: String(item.title ?? ""),
      type: String(item.docType ?? item.type ?? "markdown"),
      date: String(item.date ?? ""),
      tags: Array.isArray(item.tags) ? item.tags.map(String) : String(item.tags ?? "").split(",").map((tag) => tag.trim()).filter(Boolean),
      snippet: String(item.snippet ?? "")
    }));
  }
  async stats(): Promise<IndexStats> {
    const value = await ipc.invoke<Record<string, unknown>>("index_stats");
    return { entries: Number(value.entries ?? 0), documents: Number(value.documents ?? 0), thumbnails: Number(value.thumbnails ?? 0), indexSize: Number(value.dbBytes ?? value.indexSize ?? 0), lastScanAt: value.lastScanAt ? String(value.lastScanAt) : null };
  }
  scan(rootId?: string) { return ipc.invoke<ScanProgress>("index_scan", rootId ? { rootId } : {}); }
  rebuild() { return ipc.invoke<ScanProgress>("index_rebuild"); }
  cancel() { return ipc.invoke("index_cancel"); }
  clearThumbs() { return ipc.invoke("index_clear_thumbs"); }
  reveal(rootId: string, path: string) { return ipc.invoke("file_reveal", { rootId, path: rel(path) }); }
  openExternal(rootId: string, path: string) { return ipc.invoke("file_open", { rootId, path: rel(path) }); }
  syncRoots(roots: IndexRoot[]) { return ipc.invoke("index_sync_roots", { roots }); }
}
export const indexService = new IndexService();
