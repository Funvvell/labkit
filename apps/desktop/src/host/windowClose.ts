import { useUIStore } from "./store";

let allowClose = false;

export const isCloseAllowed = () => allowClose;

export function resetCloseAllowance() {
  allowClose = false;
}

export async function closeCurrentWindow() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const current = getCurrentWindow();
  allowClose = true;
  try {
    await current.close();
  } catch (error) {
    allowClose = false;
    throw error;
  }
}

export function requestWindowClose() {
  const state = useUIStore.getState();
  if (state.closeRequested) return;
  if (state.dirtyPaths.size) {
    state.setCloseRequested(true);
    return;
  }
  void closeCurrentWindow().catch((error: unknown) => {
    state.toast(`窗口关闭失败：${error instanceof Error ? error.message : String(error)}`);
  });
}
