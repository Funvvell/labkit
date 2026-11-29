import { useEffect, useRef } from "react";
import { BinaryPreviewError, EmptyPreview, usePreviewBytes, type PreviewActions } from "./PreviewRenderer";
import type { FilePreview } from "../../../lib/types";

export default function DocxPreview({ preview, actions }: { preview: FilePreview; actions?: PreviewActions }) {
  const container = useRef<HTMLDivElement>(null);
  const { data, error, loading } = usePreviewBytes(preview);
  useEffect(() => {
    if (!data || !container.current) return;
    let active = true;
    void (async () => {
      try {
        const { renderAsync } = await import("docx-preview");
        if (!active || !container.current) return;
        container.current.replaceChildren();
        await renderAsync(data, container.current, undefined, { inWrapper: true, breakPages: true, ignoreWidth: false, ignoreHeight: false, useBase64URL: true });
      } catch (reason) {
        if (active) container.current?.replaceChildren(document.createTextNode(`Word 渲染失败：${reason instanceof Error ? reason.message : String(reason)}`));
      }
    })();
    return () => { active = false; };
  }, [data]);
  if (loading) return <div className="preview-loading">正在读取 Word 文档…</div>;
  if (error) return <BinaryPreviewError preview={preview} actions={actions} error={error} />;
  if (!data) return <EmptyPreview preview={preview} actions={actions} />;
  return <div className="preview-docx"><div ref={container} className="docx-preview" /><p className="muted">只读预览 · 复杂排版可能与 Word 略有差异</p></div>;
}
