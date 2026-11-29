import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { useUIStore } from "./store";

export function useKeybindings() {
  const navigate = useNavigate(), location = useLocation();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const state = useUIStore.getState();
      if (state.contextMenu) {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); state.closeContextMenu(); }
        return;
      }
      if (state.confirm || state.closeRequested) return;
      if (!(event.ctrlKey || event.metaKey)) {
        if (event.key === "Escape") {
          if (state.overlay) { event.preventDefault(); state.closeOverlay(); }
          else if (state.inspectorOpen) { event.preventDefault(); state.closeInspector(); }
        }
        if (event.key === "?" && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) useUIStore.getState().openOverlay("shortcuts");
        return;
      }
      const key = event.key.toLowerCase();
      const target = event.target as HTMLElement | null;
      const editing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable;
      if (editing && key !== "k") return;
      if (key === "k") { event.preventDefault(); useUIStore.getState().openOverlay("palette"); }
      else if (key === "n") { event.preventDefault(); useUIStore.getState().openOverlay("new"); }
      else if (key === "b") { event.preventDefault(); useUIStore.getState().toggleSidebar(); }
      else if (key === "i") { event.preventDefault(); { const state = useUIStore.getState(); if (state.inspectorOpen) state.closeInspector(); else state.openInspector({ title: "页面属性", values: [["路由", location.pathname]] }); } }
      else if (key === "1") { event.preventDefault(); navigate("/projects"); }
      else if (key === "2") { event.preventDefault(); navigate("/records/tasks"); }
      else if (key === "3") { event.preventDefault(); navigate("/files"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, location.pathname]);
}
