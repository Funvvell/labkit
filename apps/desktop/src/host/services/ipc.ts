import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { createMockAdapter } from "./mockAdapter";

export type Unlisten = () => void;
export interface IpcAdapter {
  readonly kind: "tauri" | "mock";
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  listen<T>(event: string, handler: (payload: T) => void): Promise<Unlisten>;
}

declare global { interface Window { __TAURI_INTERNALS__?: unknown; } }

const tauriAdapter: IpcAdapter = {
  kind: "tauri",
  invoke: <T>(command: string, args: Record<string, unknown> = {}) => tauriInvoke<T>(command, args),
  listen: <T>(event: string, handler: (payload: T) => void) => tauriListen<T>(event, (message) => handler(message.payload)),
};

export const ipc: IpcAdapter = typeof window !== "undefined" && window.__TAURI_INTERNALS__ ? tauriAdapter : createMockAdapter();
export const isDesktop = ipc.kind === "tauri";
