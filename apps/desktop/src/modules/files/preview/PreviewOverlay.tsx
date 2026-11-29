import { useMemo } from "react";
import { ExternalLink, FolderOpen, X } from "lucide-react";
import { Button } from "@labkit/ui";
import { FocusTrap } from "../../../components/overlays";
import { PreviewRenderer, type PreviewActions } from "./PreviewRenderer";
import type { FilePreview } from "../../../lib/types";

export function PreviewOverlay({ preview, actions, onClose, onNext, onPrev, position }: {
  preview: FilePreview;
  actions?: PreviewActions;
  onClose: () => void;
  onNext?: () => void;
  onPrev?: () => void;
  position?: { index: number; total: number };
}) {
  const label = useMemo(() => `预览 ${preview.name}`, [preview.name]);
  return <FocusTrap onClose={onClose} label={label}>
    <div className="preview-overlay-panel" onKeyDown={(event) => {
      if (event.key === " " || event.key === "Spacebar") { event.preventDefault(); onClose(); }
      else if (event.key === "ArrowDown" || event.key === "ArrowRight") { event.preventDefault(); onNext?.(); }
      else if (event.key === "ArrowUp" || event.key === "ArrowLeft") { event.preventDefault(); onPrev?.(); }
      else if (event.key === "Enter" && actions?.openExternal && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); actions.openExternal(); }
    }}>
      <header className="preview-overlay-head">
        <div>
          <strong>{preview.name}</strong>
          <span>{preview.mime || preview.kind}{preview.absPath ? ` · ${preview.absPath}` : ""}</span>
        </div>
        <div className="preview-overlay-actions">
          {actions?.openExternal && <Button size="small" onClick={actions.openExternal}><ExternalLink size={12} />打开</Button>}
          {actions?.reveal && <Button size="small" variant="ghost" onClick={actions.reveal} aria-label="在文件管理器中显示"><FolderOpen size={12} /></Button>}
          <Button size="small" variant="ghost" onClick={onClose} aria-label="关闭预览"><X size={13} /></Button>
        </div>
      </header>
      <div className="preview-overlay-body"><PreviewRenderer preview={preview} actions={actions} /></div>
      <footer className="preview-overlay-foot">
        <span>空格 / Esc 关闭</span><span>↑↓ 切换文件</span><span>Enter 用默认程序打开</span>
        {position && <span className="preview-overlay-position">{position.index + 1} / {position.total}</span>}
      </footer>
    </div>
  </FocusTrap>;
}
