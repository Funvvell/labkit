import { createContext, useContext, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { recordService } from "./services/record";
import { projectService } from "./services/project";
import { taskService } from "./services/task";
import { indexService } from "./services/index";
import { searchService } from "./services/search";
import { settingsService } from "./services/settings";
import { vaultService } from "./services/vault";
import { useUIStore } from "./store";

export interface CommandItem { id: string; group: "课题" | "记录" | "文件" | "页面" | "动作"; title: string; meta?: string; keywords?: string; icon?: string; route?: string; run?: () => void | Promise<void>; disabledReason?: string; }
export interface ModuleContextValue {
  services: { vault: typeof vaultService; projects: typeof projectService; records: typeof recordService; tasks: typeof taskService; index: typeof indexService; search: typeof searchService; settings: typeof settingsService };
  navigate: (route: string) => void; toast: (message: string) => void;
  dialogs: { newItem: (kind?: "project" | "task" | "record") => void; confirm: (title: string, message: string, action: () => unknown | Promise<unknown>, danger?: boolean) => void };
  commands: { register: (items: CommandItem[]) => void; open: () => void };
}
export const ModuleContext = createContext<ModuleContextValue | null>(null);
export function useModules() { const value = useContext(ModuleContext); if (!value) throw new Error("ModuleContext 未提供"); return value; }

export interface ModuleDefinition { id: string; title: string; routes: string[]; commands?: CommandItem[] }
export class ModuleRegistry {
  private readonly modules: ModuleDefinition[];
  constructor() { this.modules = [
    { id: "labkit.projects", title: "课题", routes: ["/projects", "/project/:id"] },
    { id: "labkit.records", title: "记录", routes: ["/records/:type?"] },
    { id: "labkit.files", title: "文件", routes: ["/files"] },
    { id: "labkit.settings", title: "设置", routes: ["/settings/:section?"] },
  ]; }
  list() { return [...this.modules]; }
  match(path: string) { return this.modules.find((module) => module.routes.some((route) => routePattern(route).test(path))); }
}
function routePattern(route: string) { return new RegExp(`^${route.replace(/:[^/]+/g, "[^/]+").replace(/\//g, "\\/")}\\/?$`); }
export const moduleRegistry = new ModuleRegistry();

export function ModuleProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const toast = useUIStore((state) => state.toast);
  const openOverlay = useUIStore((state) => state.openOverlay);
  const value: ModuleContextValue = {
    services: { vault: vaultService, projects: projectService, records: recordService, tasks: taskService, index: indexService, search: searchService, settings: settingsService },
    navigate,
    toast,
    dialogs: { newItem: (kind = "project") => { useUIStore.setState({ newKind: kind }); openOverlay("new"); }, confirm: (title, message, action, danger = false) => useUIStore.getState().requestConfirm(title, message, action, danger) },
    commands: { register: (items: CommandItem[]) => useUIStore.getState().registerCommands(items), open: () => openOverlay("palette") },
  };
  return <ModuleContext.Provider value={value}>{children}</ModuleContext.Provider>;
}
