import { create } from "zustand";
import { persist } from "zustand/middleware";
import { settingsService } from "./services/settings";
import type { CommandItem } from "./ModuleRegistry";
import type { AppConfig } from "../lib/types";
import type { ContextMenuState } from "../components/ContextMenu";

type Toast = { id: string; message: string };
type Overlay = "palette" | "new" | "shortcuts" | "notifications" | null;
type NewKind = "project" | "task" | "record";
type ConfirmState = { title: string; message: string; action: () => unknown | Promise<unknown>; danger?: boolean; returnFocus?: HTMLElement | null } | null;
export type SaveFlush = () => void | Promise<void>;
export interface InspectorData { title: string; values: Array<[string, string]>; note?: string }
interface UIState {
  theme: AppConfig["theme"]; density: AppConfig["density"]; sidebar: AppConfig["sidebar"];
  inspectorOpen: boolean; inspector: InspectorData | null;
  overlay: Overlay; newKind: NewKind; newProjectId: string | null; paletteQuery: string; toasts: Toast[]; commands: CommandItem[];
  dirtyPaths: Set<string>; saveFlushes: Map<string, SaveFlush>; scan: { active: boolean; progress: number; message: string } | null; confirm: ConfirmState; closeRequested: boolean;
  contextMenu: ContextMenuState | null;
  requestConfirm: (title: string, message: string, action: () => unknown | Promise<unknown>, danger?: boolean, returnFocus?: HTMLElement | null) => void; closeConfirm: () => void;
  registerSaveFlush: (path: string, flush: SaveFlush) => void; unregisterSaveFlush: (path: string, flush: SaveFlush) => void; flushAllSaves: () => Promise<void>;
  setCloseRequested: (requested: boolean) => void;
  setTheme: (theme: AppConfig["theme"]) => void; setDensity: (density: AppConfig["density"]) => void; toggleSidebar: () => void; setSidebar: (sidebar: AppConfig["sidebar"]) => void;
  openOverlay: (overlay: Overlay, kind?: NewKind, projectId?: string) => void; closeOverlay: () => void; setNewKind: (kind: NewKind) => void; setPaletteQuery: (query: string) => void; registerCommands: (items: CommandItem[]) => void;
  toast: (message: string) => void; dismissToast: (id: string) => void;
  openInspector: (data: InspectorData | null) => void; closeInspector: () => void;
  openContextMenu: (menu: ContextMenuState) => void; closeContextMenu: () => void;
  markDirty: (path: string, dirty: boolean) => void; setScan: (scan: UIState["scan"]) => void;
}
export const useUIStore = create<UIState>()(persist((set, get) => ({
  theme: "system", density: "comfortable", sidebar: "expanded", inspectorOpen: false, inspector: null, overlay: null, newKind: "project", newProjectId: null, paletteQuery: "", toasts: [], commands: [], dirtyPaths: new Set(), saveFlushes: new Map(), scan: null, confirm: null, closeRequested: false, contextMenu: null,
  requestConfirm: (title, message, action, danger = false, returnFocus = null) => set({ confirm: { title, message, action, danger, returnFocus } }), closeConfirm: () => set({ confirm: null }),
  registerSaveFlush: (path, flush) => { const saveFlushes = new Map(get().saveFlushes); saveFlushes.set(path, flush); set({ saveFlushes }); },
  unregisterSaveFlush: (path, flush) => { if (get().saveFlushes.get(path) !== flush) return; const saveFlushes = new Map(get().saveFlushes); saveFlushes.delete(path); set({ saveFlushes }); },
  flushAllSaves: async () => {
    const results = await Promise.allSettled([...get().saveFlushes.values()].map(async (flush) => flush()));
    const errors = results.flatMap((result) => result.status === "rejected" ? [result.reason instanceof Error ? result.reason : new Error(String(result.reason))] : []);
    if (errors.length) throw new Error(`部分文档保存失败：${errors.map((error) => error.message).join("；")}`);
    if (get().dirtyPaths.size) throw new Error("仍有文档未能保存");
  },
  setCloseRequested: (closeRequested) => set({ closeRequested }),
  setTheme: (theme) => { set({ theme }); void settingsService.write({ theme }).catch((error: unknown) => get().toast(`主题未保存：${error instanceof Error ? error.message : "未知错误"}`)); },
  setDensity: (density) => { set({ density }); void settingsService.write({ density }).catch((error: unknown) => get().toast(`密度未保存：${error instanceof Error ? error.message : "未知错误"}`)); },
  toggleSidebar: () => { const sidebar = get().sidebar === "expanded" ? "collapsed" : "expanded"; set({ sidebar }); void settingsService.write({ sidebar }).catch(() => undefined); },
  setSidebar: (sidebar) => { set({ sidebar }); void settingsService.write({ sidebar }).catch(() => undefined); },
  openOverlay: (overlay, kind, projectId) => set({ overlay, paletteQuery: "", newProjectId: overlay === "new" ? projectId ?? null : null, ...(kind ? { newKind: kind } : {}) }), closeOverlay: () => set({ overlay: null, newProjectId: null }), setNewKind: (newKind) => set({ newKind }), setPaletteQuery: (paletteQuery) => set({ paletteQuery }),
  registerCommands: (items) => { const merged = new Map(get().commands.map((item) => [item.id, item])); items.forEach((item) => merged.set(item.id, item)); set({ commands: [...merged.values()] }); },
  toast: (message) => { const id = crypto.randomUUID(); set({ toasts: [...get().toasts.slice(-2), { id, message }] }); window.setTimeout(() => get().dismissToast(id), 2400); },
  dismissToast: (id) => set({ toasts: get().toasts.filter((toast) => toast.id !== id) }),
  openInspector: (inspector) => set({ inspectorOpen: Boolean(inspector), inspector }), closeInspector: () => set({ inspectorOpen: false }),
  openContextMenu: (contextMenu) => set({ contextMenu }), closeContextMenu: () => set({ contextMenu: null }),
  markDirty: (path, dirty) => { const next = new Set(get().dirtyPaths); if (dirty) next.add(path); else next.delete(path); set({ dirtyPaths: next }); },
  setScan: (scan) => set({ scan }),
}), { name: "labkit.ui", partialize: (state) => ({ theme: state.theme, density: state.density, sidebar: state.sidebar }) }));
