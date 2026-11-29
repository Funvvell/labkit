import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { ArrowLeft, Database, ExternalLink, File, FileImage, Folder, HardDrive, RefreshCw, Search, ShieldCheck, Trash2 } from "lucide-react";
import { Button, Chip, EmptyState, ErrorState, Input, LoadingState } from "@labkit/ui";
import { FocusTrap } from "../../components/overlays";
import { vaultService, vaultKeys } from "../../host/services/vault";
import { indexService } from "../../host/services/index";
import { ipc, isDesktop } from "../../host/services/ipc";
import { projectService, projectKeys } from "../../host/services/project";
import { ids } from "../../host/services/format";
import { useUIStore } from "../../host/store";
import type { IndexRoot } from "../../lib/types";
import type { RootLink } from "../../lib/domain";
import { pickDirectory } from "../../lib/directory";
import { useContextMenuTrigger } from "../../components/ContextMenu";
import { fileMenuItems, rootMenuItems } from "../../host/contextMenuActions";
import type { Project } from "../../lib/domain";
import type { VaultInfo } from "../../lib/types";
import { PreviewRenderer } from "./preview/PreviewRenderer";
import { PreviewOverlay } from "./preview/PreviewOverlay";

type FileRow = Awaited<ReturnType<typeof indexService.listDir>>[number];

export function FilesPage() {
  const [params, setParams] = useSearchParams(), [query, setQuery] = useState(""), [rootsOpen, setRootsOpen] = useState(false), [overlayOpen, setOverlayOpen] = useState(false);
  const queryClient = useQueryClient(), toast = useUIStore((state) => state.toast);
  const openMenu = useContextMenuTrigger();
  const menuForFile = (file: FileRow) => fileMenuItems(file, queryClient.getQueryData<Project[]>(projectKeys.all) ?? [], queryClient.getQueryData<VaultInfo | null>(vaultKeys.info) ?? null);
  const info = useQuery({ queryKey: vaultKeys.info, queryFn: () => vaultService.info() });
  const rootId = params.get("root") ?? "self";
  const currentPath = params.get("path") ?? "";
  const listing = useQuery({ queryKey: ["files", rootId, currentPath], queryFn: () => indexService.listDir(rootId, currentPath) });
  const search = useQuery({ queryKey: ["file-search", query], queryFn: () => indexService.searchFiles(query), enabled: query.trim().length > 0 });
  const previewPath = params.get("path");
  const preview = useQuery({ queryKey: ["preview", rootId, previewPath], queryFn: () => indexService.preview(rootId, previewPath!), enabled: Boolean(previewPath) });
  const fallback = useQuery({ queryKey: ["vault-dir-fallback", currentPath], queryFn: () => vaultService.listDir(currentPath), enabled: listing.isError && Boolean(currentPath) });
  const scan = useMutation({ mutationFn: () => indexService.scan(), onSuccess: async (result) => { if (result.status !== "done" || result.message?.trim()) toast(`扫描失败：${result.message?.trim() || `状态：${result.status}`}`); else toast(`扫描完成：${result.seen} 个文件`); await queryClient.invalidateQueries({ queryKey: ["files"] }); await queryClient.invalidateQueries({ queryKey: ["file-search"] }); }, onError: (error) => toast(`扫描失败：${error.message}`) });
  const scanState = useUIStore((state) => state.scan);
  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];
    const progress = ipc.listen<{ seen: number; total: number; status?: string; phase?: string; cancelled?: boolean }>("index://scan-progress", (payload) => {
      const status = payload.status ?? (payload.cancelled ? "cancelled" : payload.phase === "done" ? "done" : "scanning");
      useUIStore.getState().setScan({ active: status !== "done" && status !== "cancelled" && status !== "error", progress: payload.total ? payload.seen / payload.total : 0, message: `${payload.seen} / ${payload.total || "?"} 个文件` });
    });
    const complete = ipc.listen<{ seen: number; status: string }>("index://scan-complete", (payload) => useUIStore.getState().setScan({ active: false, progress: 1, message: `扫描${payload.status === "cancelled" ? "已取消" : "完成"} · ${payload.seen} 个文件` }));
    const failed = ipc.listen<{ message: string }>("index://error", (payload) => useUIStore.getState().setScan({ active: false, progress: 0, message: payload.message }));
    void Promise.all([progress, complete, failed]).then((values) => { if (active) unlisteners.push(...values); else values.forEach((fn) => fn()); });
    return () => { active = false; unlisteners.forEach((fn) => fn()); };
  }, []);
  const rows = search.data ?? listing.data ?? [];
  const normalizedRows = rows.map((row) => ({ ...row, isDir: Boolean((row as unknown as { isDir?: boolean }).isDir), rootId: row.rootId ?? rootId }));
  const files = normalizedRows.filter((row) => !row.isDir);
  const previewIndex = files.findIndex((row) => row.path === previewPath && row.rootId === rootId);
  const previewActions = previewPath ? { openExternal: () => void openExternalPath(rootId, previewPath), reveal: () => void revealPath(rootId, previewPath) } : undefined;
  const movePreview = (delta: number) => {
    if (!files.length) return;
    const start = previewIndex >= 0 ? previewIndex : 0;
    const next = files[(start + delta + files.length) % files.length];
    open(next.path, next.rootId);
  };
  useEffect(() => { setOverlayOpen(false); }, [previewPath, rootId]);
  useEffect(() => {
    if (overlayOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!(event.target instanceof Element) || event.target.closest("input, textarea, select, [contenteditable='true'], button, a, [role='button']")) return;
      if ((event.key === " " || event.code === "Space") && preview.data && preview.data.kind !== "directory") { event.preventDefault(); setOverlayOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlayOpen, preview.data]);
  const parent = useMemo(() => { const parts = currentPath.replace(/\\/g, "/").split("/"); parts.pop(); return parts.join("/") || "/"; }, [currentPath]);
  const open = (path: string, nextRoot = rootId) => { const next = new URLSearchParams(params); next.set("path", path); next.set("root", nextRoot); setQuery(""); setParams(next); };
  const openExternalPath = async (nextRoot: string, path: string) => {
    if (!isDesktop) { toast("浏览器预览不支持用默认程序打开"); return; }
    try { await indexService.openExternal(nextRoot, path); }
    catch (error) { toast(`无法用默认程序打开：${error instanceof Error ? error.message : String(error)}`); }
  };
  const openExternal = (row: FileRow) => void openExternalPath(row.rootId || rootId, row.path);
  const revealPath = async (nextRoot: string, path: string) => {
    if (!isDesktop) { toast("浏览器预览不支持在文件管理器中显示"); return; }
    try { await indexService.reveal(nextRoot, path); toast("已在系统文件管理器中显示"); }
    catch (error) { toast(`无法在文件管理器中显示：${error instanceof Error ? error.message : String(error)}`); }
  };
  return <main className="main"><div className="page wide"><div className="page-head"><div><h1 className="page-title">文件</h1><div className="page-sub">只读索引与预览 · 外部数据根不会被复制或写入</div></div><div className="page-actions"><Button onClick={() => setRootsOpen(true)}><Database size={13} />数据根</Button><Button variant="secondary" loading={scan.isPending} onClick={() => scan.mutate()}><RefreshCw size={13} />扫描索引</Button></div></div>
    <div className="toolbar"><div className="search" style={{ position: "relative" }}><Search size={13} style={{ position: "absolute", left: 9, top: 9, color: "var(--ink-3)" }} /><Input aria-label="搜索文件" style={{ paddingLeft: 28 }} placeholder="搜索文件名或路径" value={query} onChange={(e) => setQuery(e.target.value)} /></div><Chip><ShieldCheck size={11} />本地索引</Chip>{info.data && <Chip>{info.data.name}</Chip>}</div>
    {listing.isError && <div className="conflict-card" role="status"><h3>索引暂不可用</h3><p>正在直接读取 Vault 目录。记录与课题功能不受影响。</p><Button size="small" onClick={() => scan.mutate()}>重建索引</Button></div>}
    {scanState && <div className="toolbar"><div className="progress" style={{ flex: 1 }}><i style={{ width: `${Math.round(scanState.progress * 100)}%` }} /></div><span className="muted">{scanState.message}</span></div>}
    <div className="files-layout"><aside className="file-tree"><div className="mini-sect-h">目录</div>{previewPath && <button className="tree-row" onClick={() => open(parent)}><ArrowLeft size={13} /><span className="name">上一级</span></button>}{listing.isLoading || search.isLoading ? <LoadingState rows={4} /> : listing.isError && fallback.isLoading ? <LoadingState /> : listing.isError && fallback.isError ? <ErrorState message={fallback.error.message} onRetry={() => void fallback.refetch()} /> : normalizedRows.length ? normalizedRows.map((row) => <button key={`${row.rootId}-${row.path}`} className={`tree-row ${previewPath === row.path ? "sel" : ""}`} onClick={() => row.isDir ? open(row.path, row.rootId) : open(row.path, row.rootId)} onDoubleClick={() => { if (row.isDir) open(row.path, row.rootId); else void openExternal(row); }} onContextMenu={(event) => openMenu(event, { kind: "file", file: row, isDir: row.isDir }, menuForFile(row))} onKeyDown={(event) => {
                          openMenu(event, { kind: "file", file: row, isDir: row.isDir }, menuForFile(row));
                          if (event.defaultPrevented) return;
                          if (event.key === " ") { event.preventDefault(); if (!row.isDir) setOverlayOpen(true); return; }
                          if (event.key === "Enter") { event.preventDefault(); if (row.isDir) open(row.path, row.rootId); else openExternal(row); return; }
                          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                            event.preventDefault();
                            const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".file-tree .tree-row"));
                            const index = buttons.indexOf(event.currentTarget);
                            const next = buttons[index + (event.key === "ArrowDown" ? 1 : -1)];
                            next?.focus(); next?.click();
                          }
                        }} title={row.path}>{row.isDir ? <Folder size={13} /> : /\.(png|jpe?g|svg|gif|webp)$/i.test(row.name) ? <FileImage size={13} /> : <File size={13} />}<span className="name">{row.name}</span>{row.missing ? <Chip tone="warn">缺失</Chip> : !row.isDir && <span className="size">{row.size ? `${Math.max(1, Math.round(row.size / 1024))} KB` : ""}</span>}</button>) : <EmptyState title={query ? "没有匹配文件" : "这个目录是空的"} description={query ? "尝试更短的关键词。" : "索引会在扫描后显示文件。"} />}</aside>
      <section className="file-preview"><div className="file-preview-head"><HardDrive size={13} /><span className="name">{previewPath ? previewPath.replace(/\\/g, "/").split("/").at(-1) : currentPath}</span>{previewPath && <Button size="small" variant="ghost" onClick={() => void openExternalPath(rootId, previewPath)}><ExternalLink size={12} />打开</Button>}{previewPath && isDesktop && <Button size="small" variant="ghost" onClick={() => void revealPath(rootId, previewPath)}><Folder size={12} />显示</Button>}</div><div className="file-preview-body">{previewPath ? preview.isLoading ? <LoadingState /> : preview.isError ? <ErrorState title="无法预览文件" message={preview.error.message} onRetry={() => void preview.refetch()} /> : <PreviewRenderer preview={preview.data!} actions={previewActions} /> : <EmptyState title="选择文件进行预览" description="支持图片、PDF、音视频、Markdown/代码、CSV、Word、Excel、ZIP 与系统预览处理器；不会隐式下载云占位文件。" />}</div></section></div>
    {rootsOpen && <RootManager onClose={() => setRootsOpen(false)} />}
    {overlayOpen && preview.data && preview.data.kind !== "directory" && <PreviewOverlay preview={preview.data} actions={previewActions} onClose={() => setOverlayOpen(false)} onNext={() => movePreview(1)} onPrev={() => movePreview(-1)} position={{ index: Math.max(0, previewIndex), total: files.length }} />}
  </div></main>;
}
function RootManager({ onClose }: { onClose: () => void }) {
  const projects = useQuery({ queryKey: projectKeys.all, queryFn: () => projectService.list() });
  const [projectId, setProjectId] = useState(projects.data?.[0]?.id ?? ""), [path, setPath] = useState(""), [label, setLabel] = useState("");
  const queryClient = useQueryClient(), toast = useUIStore((state) => state.toast), requestConfirm = useUIStore((state) => state.requestConfirm);
  const openMenu = useContextMenuTrigger();
  const project = projects.data?.find((p) => p.id === (projectId || projects.data?.[0]?.id));
  const syncRoots = async () => {
    const latest = await projectService.list();
    const roots: IndexRoot[] = latest.flatMap((item) => item.roots.map((root) => ({ rootId: root.id, path: root.path, kind: "data" as const, projectId: item.id, label: root.label || root.path, status: "active" as const, lastScanAt: null })));
    await indexService.syncRoots(roots);
  };
  const add = useMutation({ mutationFn: async () => {
    const targetProjectId = projectId || projects.data?.[0]?.id;
    if (!targetProjectId || !path.trim()) throw new Error("请选择课题并填写数据根路径");
    const latestProject = await projectService.get(targetProjectId);
    const root: RootLink = { id: ids.root(), path, label: label.trim() || path };
    await projectService.update(latestProject.id, { roots: [...latestProject.roots, root] });
    await syncRoots();
  }, onSuccess: async () => { setPath(""); setLabel(""); toast("数据根已关联，仅用于索引与预览"); }, onSettled: async () => { await queryClient.invalidateQueries({ queryKey: projectKeys.all }); }, onError: (error) => toast(error.message) });
  const remove = useMutation({ mutationFn: async ({ projectId: targetProjectId, root }: { projectId: string; root: RootLink }) => {
    const latestProject = await projectService.get(targetProjectId);
    if (!latestProject.roots.some((item) => item.id === root.id)) throw new Error("数据根关联已移除");
    await projectService.update(latestProject.id, { roots: latestProject.roots.filter((item) => item.id !== root.id) });
    await syncRoots();
  }, onSuccess: async () => { toast("数据根已移除，磁盘文件未改动"); }, onSettled: async () => { await queryClient.invalidateQueries({ queryKey: projectKeys.all }); }, onError: (error) => toast(error.message) });
  return <FocusTrap onClose={onClose} label="数据根管理"><div className="d-head"><h2 className="d-title">数据根</h2><div className="d-sub">外部根只读；移除关联不会删除磁盘文件。</div></div><div className="d-body"><div className="field"><label>归属课题</label><select className="select" value={projectId || projects.data?.[0]?.id} onChange={(e) => setProjectId(e.target.value)}>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></div>{project?.roots.length ? <div className="table-wrap"><table className="tbl"><tbody>{project.roots.map((root) => <tr key={root.id} tabIndex={0} onContextMenu={(event) => { if (project) openMenu(event, { kind: "root", project, root }, rootMenuItems(project, root)); }} onKeyDown={(event) => { if (project) openMenu(event, { kind: "root", project, root }, rootMenuItems(project, root)); }}><td><div>{root.label || root.path}</div><div className="muted mono" style={{ fontSize: 9 }}>{root.path}</div></td><td><Button size="icon" variant="danger" aria-label={`移除 ${root.path}`} onClick={() => requestConfirm("移除数据根", "只会移除索引关联，不会移动或删除任何磁盘文件。", () => project ? remove.mutateAsync({ projectId: project.id, root }) : Promise.reject(new Error("课题不存在或已移除")))}><Trash2 size={12} /></Button></td></tr>)}</tbody></table></div> : <p className="muted">还没有外部数据根。</p>}<div className="field" style={{ marginTop: 14 }}><label>绝对路径</label><div className="welcome-path"><Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="D:/ResearchData" /><Button variant="secondary" onClick={() => { void pickDirectory("选择外部数据根", path).then((selected) => { if (selected) setPath(selected); else toast("浏览器预览请手动输入路径"); }).catch((error) => toast(`无法选择目录：${error instanceof Error ? error.message : String(error)}`)); }}>选择目录</Button></div></div><div className="field"><label>显示名称</label><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="可选" /></div>{add.isError && <ErrorState message={add.error.message} />}</div><div className="d-foot"><span className="d-hint">根路径由后端安全边界校验</span><div className="page-actions"><Button onClick={onClose}>关闭</Button><Button variant="primary" loading={add.isPending} disabled={!path.trim()} onClick={() => add.mutate()}>关联数据根</Button></div></div></FocusTrap>;
}
