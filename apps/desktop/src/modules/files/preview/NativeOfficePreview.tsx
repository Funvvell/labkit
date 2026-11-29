import { useEffect, useRef, useState } from "react";
import { ExternalLink, FolderOpen, Loader2 } from "lucide-react";
import { Button } from "@labkit/ui";
import { nativePreviewService } from "../../../host/services/nativePreview";
import type { FilePreview } from "../../../lib/types";
import type { PreviewActions } from "./PreviewRenderer";

function boundsFor(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

/**
 * Places the Windows shell IPreviewHandler popup exactly over this element.
 * The popup itself is a native, non-activating window owned by the main window.
 */
export function NativeOfficePreview({ preview, actions }: { preview: FilePreview; actions?: PreviewActions }) {
  const host = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let disposed = false;
    const open = () => {
      if (disposed) return;
      void nativePreviewService.open(preview.rootId, preview.path, boundsFor(element))
        .then(() => { if (!disposed) { opened.current = true; setState("ready"); } else { void nativePreviewService.close().catch(() => undefined); } })
        .catch((reason) => {
          if (disposed) return;
          setState("error");
          setError(reason instanceof Error ? reason.message : String(reason));
        });
    };
    const frame = requestAnimationFrame(open);
    const observer = new ResizeObserver(() => {
      if (opened.current && !disposed) void nativePreviewService.setBounds(boundsFor(element)).catch(() => undefined);
    });
    observer.observe(element);
    const onResize = () => { if (opened.current && !disposed) void nativePreviewService.setBounds(boundsFor(element)).catch(() => undefined); };
    window.addEventListener("resize", onResize);
    document.addEventListener("scroll", onResize, true);
    let unlistenMove: (() => void) | undefined;
    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const unlisten = await getCurrentWindow().onMoved(onResize);
        if (disposed) unlisten(); else unlistenMove = unlisten;
      } catch { /* browser preview has no native window */ }
    })();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", onResize);
      document.removeEventListener("scroll", onResize, true);
      unlistenMove?.();
      opened.current = false;
      void nativePreviewService.close().catch(() => undefined);
    };
  }, [preview.path, preview.rootId]);

  return <div className="native-preview-host" ref={host}>
    {state === "loading" && <div className="native-preview-status"><Loader2 size={18} className="spin" /><p>正在载入 Windows 预览组件…</p></div>}
    {state === "ready" && <div className="native-preview-status native-preview-ready"><p>Windows 预览已载入</p></div>}
    {state === "error" && <div className="preview-fallback">
      <h3>{preview.name}</h3>
      <p>当前系统没有可用的预览组件，或组件加载失败。</p>
      <p className="muted">{error}</p>
      <div className="preview-fallback-actions">
        {actions?.openExternal && <Button variant="primary" onClick={actions.openExternal}><ExternalLink size={13} />用默认程序打开</Button>}
        {actions?.reveal && <Button onClick={actions.reveal}><FolderOpen size={13} />在文件管理器中显示</Button>}
      </div>
    </div>}
  </div>;
}
