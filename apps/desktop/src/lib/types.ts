export interface VaultInfo { rootPath: string; root: string; name: string; exists: boolean; writable: boolean; marker: boolean; projectCount: number; }
export interface TextFile { path: string; text: string; sha256: string; hash?: string; mtimeMs: number; size: number; }
export interface DirEntry { path: string; name: string; isDir: boolean; size: number; mtimeMs: number; }
export interface HistoryItem { id: string; path: string; createdAt: string; sha256: string; size: number; }
export interface TrashItem { id: string; path: string; originalPath: string; trashedAt: string; }
export interface AppConfig {
  theme: "light" | "dark" | "system";
  density: "comfortable" | "compact";
  sidebar: "expanded" | "collapsed";
  vaultPath: string;
  lastProjectId?: string;
  scanOnOpen: boolean;
}
export interface IndexRoot { rootId: string; path: string; kind: "vault" | "data"; projectId: string | null; label: string; status: "active" | "missing" | "offline"; lastScanAt: string | null; }
export interface ScanProgress { rootId: string; seen: number; total?: number; added: number; updated: number; removed: number; status: "idle" | "running" | "scanning" | "done" | "cancelled" | "error"; message?: string; }
export interface IndexStats { entries: number; documents: number; thumbnails: number; indexSize: number; lastScanAt: string | null; }
export interface FileHit { fileId: string; rootId: string; path: string; name: string; ext: string; kind: string; size: number; mtimeMs: number; missing: boolean; }
export interface DocHit { path: string; docId: string; projectId: string; title: string; type: string; date: string; tags: string[]; snippet: string; }
export interface ArchiveEntry { name: string; size: number; compressedSize: number; isDir: boolean; }
export interface FilePreview { rootId: string; path: string; absPath?: string; name: string; kind: "text" | "csv" | "tsv" | "image" | "pdf" | "video" | "audio" | "docx" | "xlsx" | "archive" | "office-native" | "metadata" | "cloud" | "directory" | "binary"; text?: string; dataUrl?: string; mime?: string; size: number; mtimeMs: number; width?: number; height?: number; encoding?: string; truncated?: boolean; cloud?: boolean; columns?: string[]; rows?: string[][]; archiveEntries?: ArchiveEntry[]; }
export interface LabKitError extends Error { code?: string; actualSha256?: string; details?: unknown; }
