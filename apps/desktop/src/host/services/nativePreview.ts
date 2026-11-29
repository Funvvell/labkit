import { ipc } from "./ipc";

export interface NativePreviewBounds { x: number; y: number; width: number; height: number; }
export interface NativePreviewSession { hwnd: number; threadId: number; }

export const nativePreviewService = {
  open(rootId: string, path: string, bounds: NativePreviewBounds) {
    return ipc.invoke<NativePreviewSession>("native_preview_open", { rootId, path, bounds });
  },
  setBounds(bounds: NativePreviewBounds) {
    return ipc.invoke("native_preview_set_bounds", { bounds });
  },
  close() {
    return ipc.invoke("native_preview_close");
  }
};
