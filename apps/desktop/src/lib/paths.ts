import type { Project } from "./domain";
import type { VaultInfo } from "./types";

const drivePath = (value: string) => /^[A-Za-z]:[\\/]/.test(value);
const uncPath = (value: string) => /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.test(value);

export const isAbsolutePath = (value: string) => {
  if (!value.trim()) return false;
  const path = value;
  return drivePath(path) || uncPath(path) || path.startsWith("/");
};

const isWindowsPath = (value: string) => drivePath(value) || uncPath(value);

function assertSafeSegments(value: string) {
  if (value.includes("\0")) throw new Error("路径不能包含空字符");
  if (value.split(/[\\/]/).some((segment) => segment === "..")) throw new Error("路径不能包含 .. 越界段");
}

/** Normalize separators without resolving traversal segments. */
export function normalizePath(value: string): string {
  const input = value.trim() ? value : ".";
  assertSafeSegments(input);
  const slash = input.replace(/\\/g, "/");
  let prefix = "";
  let rest = slash;
  if (uncPath(slash)) {
    const parts = slash.replace(/^\/+/, "").split("/");
    prefix = `//${parts[0]}/${parts[1]}`;
    rest = parts.slice(2).join("/");
  } else if (drivePath(slash)) {
    prefix = slash.slice(0, 2);
    rest = slash.slice(2);
  } else if (slash.startsWith("/")) {
    prefix = "/";
    rest = slash.replace(/^\/+/, "");
  }
  const body = rest.split("/").filter((segment) => segment && segment !== ".").join("/");
  if (prefix === "/") return body ? `/${body}` : "/";
  if (prefix.startsWith("//")) return body ? `${prefix}/${body}` : prefix;
  if (drivePath(`${prefix}/`)) return body ? `${prefix}/${body}` : `${prefix}/`;
  return body || ".";
}

export function normalizeRelativePath(value: string): string {
  const normalized = normalizePath(value);
  if (drivePath(normalized) || uncPath(normalized)) throw new Error("这里需要相对路径");
  return normalized.replace(/^\/+/, "") === "." ? "" : normalized.replace(/^\/+/, "");
}

export function joinPath(...segments: string[]): string {
  const values = segments.filter((segment) => segment.trim().length > 0);
  if (!values.length) return "";
  values.forEach(assertSafeSegments);
  return normalizePath(values.join("/"));
}

export function resolveRootPath(vault: VaultInfo, projects: Project[], rootId: string): string {
  if (rootId.toLowerCase() === "self") {
    const root = vault.rootPath || vault.root;
    if (!root) throw new Error("尚未打开资料库");
    return normalizePath(root);
  }
  for (const project of projects) {
    const root = project.roots.find((item) => item.id === rootId);
    if (root) return normalizePath(root.path);
  }
  throw new Error(`找不到数据根：${rootId}`);
}

export function toRootRelativePath(rootPath: string, absoluteOrRelative: string): string {
  const root = normalizePath(rootPath);
  const path = normalizePath(absoluteOrRelative);
  const windows = isWindowsPath(root) || isWindowsPath(path);
  const comparableRoot = windows ? root.toLowerCase() : root;
  const comparablePath = windows ? path.toLowerCase() : path;
  const absolute = isWindowsPath(path) || (path.startsWith("/") && !isWindowsPath(root));
  if (absolute) {
    if (comparablePath === comparableRoot) return "";
    const prefix = comparableRoot.endsWith("/") ? comparableRoot : `${comparableRoot}/`;
    if (!comparablePath.startsWith(prefix)) throw new Error("路径不在指定数据根内");
    const prefixLength = root.endsWith("/") ? root.length : root.length + 1;
    return path.slice(prefixLength);
  }
  return normalizeRelativePath(path);
}

export function resolveVaultPath(vault: VaultInfo, projects: Project[], rootId: string, relPath: string): string {
  const root = resolveRootPath(vault, projects, rootId);
  const path = relPath.trim() ? relPath : "";
  assertSafeSegments(path);
  // Index rows may use a leading slash for a root-relative Windows path.
  const absolute = isAbsolutePath(path) && (isWindowsPath(path) || !isWindowsPath(root));
  const relative = absolute ? toRootRelativePath(root, path) : normalizeRelativePath(path);
  return joinPath(root, relative);
}

export function toVaultRelativePath(vault: VaultInfo, absoluteOrRelative: string): string {
  const root = vault.rootPath || vault.root;
  if (!root) throw new Error("尚未打开资料库");
  return toRootRelativePath(root, absoluteOrRelative);
}
