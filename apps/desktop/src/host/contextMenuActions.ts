import { createElement, type ReactNode } from "react";
import {
  Archive, ArrowUpRight, Check, Clipboard, Copy, ExternalLink, Eye, FileOutput, FileText, Folder,
  FolderOpen, HardDrive, Info, Link2, Pencil, Plus, RefreshCw, RotateCcw, Settings, Trash2,
  type LucideIcon,
} from "lucide-react";
import type { FileHit, IndexRoot, TrashItem, VaultInfo } from "../lib/types";
import type { Project, RecordItem, RootLink, Task } from "../lib/domain";
import { copyText } from "../lib/clipboard";
import { errorMessage } from "../lib/utils";
import { resolveRootPath, resolveVaultPath, toRootRelativePath } from "../lib/paths";
import type { ContextMenuItem } from "../components/ContextMenu";
import { useUIStore } from "./store";
import { projectInspector, recordInspector, taskInspector } from "./inspectors";
import { projectService } from "./services/project";
import { recordService } from "./services/record";
import { taskService } from "./services/task";
import { indexService } from "./services/index";
import { vaultService } from "./services/vault";
import { isDesktop } from "./services/ipc";
import { navigate } from "./navigation";

const icon = (Icon: LucideIcon): ReactNode => createElement(Icon, { size: 14, "aria-hidden": true });
const reportError = (message: string, error: unknown) => useUIStore.getState().toast(`${message}：${errorMessage(error)}`);
const unavailable = (reason: string) => ({ disabled: true, disabledReason: reason });
const projectRoute = (project: Project) => `/project/${encodeURIComponent(project.id)}`;
const recordRoute = (record: RecordItem, edit = false) => `/records/${encodeURIComponent(record.type)}?sel=${encodeURIComponent(record.id)}${edit ? "&edit=1" : ""}`;
const fileRoute = (file: FileHit) => `/files?root=${encodeURIComponent(file.rootId || "self")}&path=${encodeURIComponent(file.path)}`;

export function projectMenuItems(project: Project): ContextMenuItem[] {
  const archived = project.status === "archived";
  const noun = project.kind === "stage" ? "阶段" : "课题";
  return [
    { id: "open", label: `打开${noun}`, icon: icon(FolderOpen), run: () => navigate(projectRoute(project)) },
    { id: "edit", label: `编辑${noun}`, icon: icon(Pencil), run: () => navigate(`${projectRoute(project)}?tab=edit`) },
    {
      id: "archive", label: archived ? "取消归档" : `归档${noun}`, icon: icon(Archive),
      run: () => useUIStore.getState().requestConfirm(
        archived ? "取消归档" : `归档${noun}`,
        archived ? `${noun}将恢复为规划中，Markdown 与文件不会改动。` : "归档不会删除 Markdown 或文件，可随时恢复。",
        async () => {
          try {
            const latest = await projectService.get(project.id);
            await projectService.archive(latest.id, latest.status !== "archived");
            useUIStore.getState().toast(latest.status === "archived" ? `${noun}已恢复` : `${noun}已归档`);
          } catch (error) { reportError("归档状态未保存", error); }
        },
      ),
    },
    { id: "properties", label: "属性", icon: icon(Info), separatorBefore: true, run: () => useUIStore.getState().openInspector(projectInspector(project)) },
    { id: "new-record", label: "新建记录", icon: icon(Plus), run: () => useUIStore.getState().openOverlay("new", "record", project.id) },
  ];
}

export function recordMenuItems(record: RecordItem): ContextMenuItem[] {
  return [
    { id: "open", label: "打开记录", icon: icon(FileText), run: () => navigate(recordRoute(record)) },
    { id: "edit", label: "编辑记录", icon: icon(Pencil), run: () => navigate(recordRoute(record, true)) },
    {
      id: "trash", label: "移入回收站", icon: icon(Trash2), danger: true,
      run: () => useUIStore.getState().requestConfirm(
        "移入回收站", `“${record.title}”会从课题中移除，但可从回收站恢复。`,
        async () => {
          try {
            await recordService.trashRecord(record);
            useUIStore.getState().toast("记录已移入回收站");
          } catch (error) { reportError("记录未移入回收站", error); }
        }, true,
      ),
    },
    { id: "properties", label: "属性", icon: icon(Info), separatorBefore: true, run: () => useUIStore.getState().openInspector(recordInspector(record)) },
    { id: "project", label: "打开所属课题", icon: icon(ArrowUpRight), run: () => navigate(`/project/${encodeURIComponent(record.projectId)}`) },
  ];
}

export function taskMenuItems(project: Project, task: Task): ContextMenuItem[] {
  return [
    {
      id: "toggle", label: task.done ? "重新打开" : "标记为完成", icon: icon(task.done ? RotateCcw : Check),
      run: async () => {
        const data = await taskService.list(project.id);
        const latest = data.tasks.find((item) => item.id === task.id);
        if (!latest) throw new Error("任务不存在或已删除");
        await taskService.toggle(project.id, latest);
        useUIStore.getState().toast(latest.done ? "任务已重新打开" : "任务已完成");
      },
    },
    { id: "project", label: "打开所属课题", icon: icon(ArrowUpRight), run: () => navigate(`${projectRoute(project)}?tab=tasks`) },
    {
      id: "delete", label: "删除任务", icon: icon(Trash2), danger: true, separatorBefore: true,
      run: () => useUIStore.getState().requestConfirm(
        "删除任务", `“${task.title}”将从 tasks.md 中移除，其他行保持不变。`,
        async () => {
          try {
            const latestProject = await projectService.get(project.id);
            const data = await taskService.list(latestProject.id);
            const latest = data.tasks.find((item) => item.id === task.id);
            if (!latest) throw new Error("任务不存在或已删除");
            await taskService.remove(latestProject.id, latest);
            useUIStore.getState().toast("任务已删除");
          } catch (error) { reportError("任务未删除", error); }
        }, true,
      ),
    },
    { id: "properties", label: "属性", icon: icon(Info), run: () => useUIStore.getState().openInspector(taskInspector(project, task)) },
  ];
}

export function fileMenuItems(file: FileHit, projects: Project[], vault: VaultInfo | null): ContextMenuItem[] {
  let absolutePath = "";
  let relativePath = "";
  let pathError = "";
  try {
    if (!vault) throw new Error("尚未打开资料库");
    const rootPath = resolveRootPath(vault, projects, file.rootId || "self");
    relativePath = toRootRelativePath(rootPath, file.path);
    absolutePath = resolveVaultPath(vault, projects, file.rootId || "self", file.path);
  } catch (error) { pathError = errorMessage(error); }
  const isDir = Boolean((file as FileHit & { isDir?: boolean }).isDir) || file.kind === "dir" || file.kind === "directory";
  return [
    {
      id: "open", label: isDir ? "打开文件夹" : "打开预览", icon: icon(isDir ? Folder : Eye),
      ...(file.missing ? unavailable("文件已缺失") : {}),
      run: () => navigate(fileRoute(file)),
    },
    {
      id: "open-external", label: isDir ? "在资源管理器中打开" : "用默认程序打开", icon: icon(FileOutput),
      ...(file.missing ? unavailable("文件已缺失") : !isDesktop ? unavailable("浏览器预览不支持用默认程序打开") : pathError ? unavailable(pathError) : {}),
      run: async () => {
        await indexService.openExternal(file.rootId || "self", relativePath);
        useUIStore.getState().toast(isDir ? "已在资源管理器中打开文件夹" : "已用默认程序打开");
      },
    },
    {
      id: "reveal", label: "在文件管理器中显示", icon: icon(ExternalLink),
      ...(!isDesktop ? unavailable("浏览器预览不支持在文件管理器中显示") : pathError ? unavailable(pathError) : {}),
      run: async () => {
        await indexService.reveal(file.rootId || "self", relativePath);
        useUIStore.getState().toast("已在系统文件管理器中显示");
      },
    },
    {
      id: "copy-relative", label: "复制相对路径", icon: icon(Copy), separatorBefore: true,
      ...(pathError ? unavailable(pathError) : {}),
      run: () => copyText(relativePath, "相对路径"),
    },
    {
      id: "copy-absolute", label: "复制绝对路径", icon: icon(Clipboard),
      ...(pathError ? unavailable(pathError) : {}),
      run: () => copyText(absolutePath, "绝对路径"),
    },
  ];
}

async function syncRoots(projects: Project[]) {
  const roots: IndexRoot[] = projects.flatMap((project) => project.roots.map((root) => ({
    rootId: root.id, path: root.path, kind: "data", projectId: project.id,
    label: root.label || root.path, status: "active", lastScanAt: null,
  })));
  await indexService.syncRoots(roots);
}

export function rootMenuItems(project: Project, root: RootLink): ContextMenuItem[] {
  return [
    { id: "open", label: "打开数据根", icon: icon(FolderOpen), run: () => navigate(`/files?root=${encodeURIComponent(root.id)}&path=`) },
    {
      id: "scan", label: "扫描此根", icon: icon(RefreshCw),
      run: async () => {
        const result = await indexService.scan(root.id);
        if (result.status !== "done" || result.message?.trim()) throw new Error(result.message?.trim() || `扫描未完成（状态：${result.status}）`);
        useUIStore.getState().toast(`扫描完成：${result.seen} 个文件`);
      },
    },
    {
      id: "remove", label: "移除关联", icon: icon(Link2), danger: true, separatorBefore: true,
      run: () => useUIStore.getState().requestConfirm(
        "移除数据根", "只会移除索引关联，不会移动或删除任何磁盘文件。",
        async () => {
          try {
            const latest = await projectService.get(project.id);
            if (!latest.roots.some((item) => item.id === root.id)) throw new Error("数据根关联已移除");
            await projectService.update(latest.id, { roots: latest.roots.filter((item) => item.id !== root.id) });
            await syncRoots(await projectService.list());
            useUIStore.getState().toast("数据根已移除，磁盘文件未改动");
          } catch (error) { reportError("数据根关联未移除", error); }
        }, true,
      ),
    },
    { id: "copy-path", label: "复制路径", icon: icon(Copy), run: () => copyText(root.path, "数据根路径") },
  ];
}

export function vaultMenuItems(vault: VaultInfo): ContextMenuItem[] {
  const path = vault.rootPath || vault.root;
  return [
    { id: "copy-path", label: "复制路径", icon: icon(Copy), run: () => copyText(path, "资料库路径") },
    {
      id: "reveal", label: "在文件管理器中显示", icon: icon(HardDrive),
      ...(!isDesktop ? unavailable("浏览器预览不支持在文件管理器中显示") : {}),
      run: async () => {
        await indexService.reveal("self", "");
        useUIStore.getState().toast("已在系统文件管理器中显示资料库");
      },
    },
    { id: "settings", label: "切换资料库", icon: icon(Settings), separatorBefore: true, run: () => navigate("/settings/general") },
  ];
}

export function trashMenuItems(item: TrashItem): ContextMenuItem[] {
  return [
    {
      id: "restore", label: "恢复", icon: icon(RotateCcw),
      run: async () => {
        const latest = (await vaultService.listTrash()).find((entry) => entry.id === item.id);
        if (!latest) throw new Error("回收站项目不存在或已恢复");
        await vaultService.restoreTrash(latest.id);
        useUIStore.getState().toast("文件已恢复");
      },
    },
    { id: "copy-original", label: "复制原路径", icon: icon(Copy), run: () => copyText(item.originalPath || item.path, "原路径") },
  ];
}
