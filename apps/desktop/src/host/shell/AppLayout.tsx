import { useEffect, useMemo } from "react";
import { Outlet } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TitleBar } from "./TitleBar";
import { Sidebar } from "./Sidebar";
import { Inspector } from "./Inspector";
import { OverlayHost } from "../../components/overlays";
import { ContextMenuHost } from "../../components/ContextMenu";
import { ContextMenuGuard } from "../../components/ContextMenuGuard";
import { projectService, projectKeys } from "../services/project";
import { recordService, recordKeys } from "../services/record";
import { settingsService } from "../services/settings";
import { indexService } from "../services/index";
import { ipc } from "../services/ipc";
import { useUIStore } from "../store";
import { pageCommands } from "../commands";
import type { CommandItem } from "../ModuleRegistry";

export function AppLayout() {
  const queryClient = useQueryClient();
  const projects = useQuery({ queryKey: projectKeys.all, queryFn: () => projectService.list() });
  const records = useQuery({ queryKey: recordKeys.all, queryFn: () => recordService.list() });
  const config = useQuery({ queryKey: ["config"], queryFn: () => settingsService.read() });
  const registeredCommands = useUIStore((state) => state.commands);
  useEffect(() => { if (config.data) useUIStore.setState({ theme: config.data.theme, density: config.data.density, sidebar: config.data.sidebar }); }, [config.data]);
  useEffect(() => {
    const invalidate = () => { void queryClient.invalidateQueries(); };
    const listeners = [ipc.listen("vault://changed", invalidate), ipc.listen("index://changed", invalidate)];
    let active = true; const unlisteners: Array<() => void> = [];
    void Promise.all(listeners).then((values) => { if (!active) values.forEach((fn) => fn()); else unlisteners.push(...values); });
    return () => { active = false; unlisteners.forEach((fn) => fn()); };
  }, [queryClient]);
  useEffect(() => { if (config.data?.scanOnOpen) void indexService.scan().catch(() => undefined); }, [config.data?.scanOnOpen]);
  const rootSyncKey = projects.data ? JSON.stringify(projects.data.flatMap((project) => project.roots.map((root) => ({ rootId: root.id, path: root.path, kind: "data", projectId: project.id, label: root.label || root.path, status: "active", lastScanAt: null })))) : "";
  useEffect(() => {
    if (!rootSyncKey) return;
    void indexService.syncRoots(JSON.parse(rootSyncKey)).catch(() => undefined);
  }, [rootSyncKey]);
  const commands = useMemo<CommandItem[]>(() => {
    const ui = useUIStore.getState();
    return [
      ...registeredCommands,
      ...(projects.data ?? []).map((project) => ({ id: `p-${project.id}`, group: "课题" as const, title: project.title, meta: project.kind === "stage" ? `阶段 · ${project.status}` : project.status, route: `/project/${project.id}` })),
      ...(records.data ?? []).slice(0, 6).map((record) => ({ id: `r-${record.id}`, group: "记录" as const, title: record.title, meta: record.type, route: `/records/${record.type}?sel=${record.id}` })),
      ...pageCommands((title, meta, route) => ({ id: `page-${route}`, group: "页面", title, meta, route, icon: "page" })),
      { id: "new-project", group: "动作", title: "新建课题", meta: "Ctrl N", icon: "action", run: () => { useUIStore.setState({ newKind: "project" }); ui.openOverlay("new"); } },
      { id: "new-task", group: "动作", title: "新建任务", meta: "归入课题", icon: "action", run: () => { useUIStore.setState({ newKind: "task" }); ui.openOverlay("new"); } },
      { id: "toggle-theme", group: "动作", title: "切换主题", meta: ui.theme, icon: "action", run: () => ui.setTheme(ui.theme === "dark" ? "light" : "dark") },
    ];
  }, [projects.data, records.data, registeredCommands]);
  return <div className="app" data-sidebar={useUIStore((state) => state.sidebar)}><TitleBar /><Sidebar /><div className="main-shell"><Outlet /><Inspector /></div><OverlayHost items={commands} /><ContextMenuHost /><ContextMenuGuard /></div>;
}
