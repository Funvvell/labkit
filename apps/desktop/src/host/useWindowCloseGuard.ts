import { useEffect } from "react";
import { isDesktop } from "./services/ipc";
import { useUIStore } from "./store";
import { isCloseAllowed, requestWindowClose } from "./windowClose";

export function useWindowCloseGuard() {
  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().onCloseRequested((event) => {
      if (isCloseAllowed()) return;
      if (!useUIStore.getState().dirtyPaths.size) return;
      event.preventDefault();
      requestWindowClose();
    })).then((cleanup) => {
      if (active) unlisten = cleanup;
      else cleanup();
    }).catch((error: unknown) => {
      console.error("LabKit native close guard failed", error);
      useUIStore.getState().toast(`原生关闭保护注册失败：${error instanceof Error ? error.message : String(error)}`);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);
}
