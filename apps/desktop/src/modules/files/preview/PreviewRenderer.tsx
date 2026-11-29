import { Suspense, lazy, useEffect, useState } from "react";
import { ExternalLink, FileWarning, FolderOpen } from "lucide-react";
import { Button } from "@labkit/ui";
import { indexService } from "../../../host/services/index";
import { assetUrl, formatBytes } from "../../../lib/preview";
import { MarkdownView } from "../../../markdown/MarkdownPreview";
import { NativeOfficePreview } from "./NativeOfficePreview";
import type { FilePreview } from "../../../lib/types";

const DocxPreview = lazy(() => import("./DocxPreview"));
const XlsxPreview = lazy(() => import("./XlsxPreview"));

export interface PreviewActions {
  openExternal?: () => void;
  reveal?: () => void;
}

function EmptyPreview({ preview, actions, message }: { preview: FilePreview; actions?: PreviewActions; message?: string }) {
  return <div className="preview-fallback">
    <div className="preview-fallback-icon"><FileWarning size={26} /></div>
    <h3>{preview.name}</h3>
    <p>{message ?? `暂不支持在应用内预览 ${preview.mime || preview.kind}。`}</p>
    <div className="preview-fallback-meta">{preview.mime || preview.kind} · {formatBytes(preview.size)}</div>
    <div className="preview-fallback-actions">
      {actions?.openExternal && <Button variant="primary" onClick={actions.openExternal}><ExternalLink size={13} />用默认程序打开</Button>}
      {actions?.reveal && <Button onClick={actions.reveal}><FolderOpen size={13} />在文件管理器中显示</Button>}
    </div>
  </div>;
}

function ImagePreview({ preview, actions }: { preview: FilePreview; actions?: PreviewActions }) {
  const src = preview.dataUrl || assetUrl(preview.absPath);
  if (!src) return <EmptyPreview preview={preview} actions={actions} message="图片路径不可用，或当前浏览器预览无法读取本地文件。" />;
  return <div className="preview-image"><img src={src} alt={preview.name} />{preview.width && preview.height && <p className="muted">{preview.width} × {preview.height} · {formatBytes(preview.size)}</p>}</div>;
}

function PdfPreview({ preview, actions }: { preview: FilePreview; actions?: PreviewActions }) {
  const src = assetUrl(preview.absPath);
  if (!src) return <EmptyPreview preview={preview} actions={actions} message="PDF 需要桌面版才能内嵌预览。" />;
  return <div className="preview-pdf"><iframe title={preview.name} src={`${src}#toolbar=1&navpanes=0`} />{preview.truncated && <p className="muted">PDF 较大，已交给系统查看器流式加载。</p>}</div>;
}

function MediaPreview({ preview, actions }: { preview: FilePreview; actions?: PreviewActions }) {
  const src = assetUrl(preview.absPath);
  if (!src) return <EmptyPreview preview={preview} actions={actions} message="音视频需要桌面版才能播放。" />;
  return <div className="preview-media">{preview.kind === "video" ? <video src={src} controls preload="metadata" /> : <audio src={src} controls preload="metadata" />}<p className="muted">{preview.mime} · {formatBytes(preview.size)}</p></div>;
}

function TextPreview({ preview }: { preview: FilePreview }) {
  const text = preview.text ?? "";
  if (/\.(md|markdown)$/i.test(preview.path)) return <div className="preview-markdown"><MarkdownView source={text} />{preview.truncated && <p className="muted">内容已截断，仅显示前 1 MB。</p>}</div>;
  return <><pre className="preview-text">{text}</pre>{preview.truncated && <p className="muted">内容已截断，仅显示前 1 MB。</p>}</>;
}

function CsvPreview({ preview }: { preview: FilePreview }) {
  const columns = preview.columns ?? [], rows = preview.rows ?? [];
  return <><div className="table-wrap"><table className="tbl"><thead><tr>{columns.map((column, index) => <th key={`${column}-${index}`}>{column || `列 ${index + 1}`}</th>)}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{columns.map((_, index) => <td key={index}>{row[index] ?? ""}</td>)}</tr>)}</tbody></table></div>{preview.truncated && <p className="muted">内容已截断，仅预览前 200 行 / 50 列。</p>}</>;
}

function ArchivePreview({ preview, actions }: { preview: FilePreview; actions?: PreviewActions }) {
  const entries = preview.archiveEntries ?? [];
  return <div className="preview-archive"><div className="preview-archive-h"><strong>{preview.name}</strong><span>{entries.length} 项{preview.truncated ? "（仅前 200 项）" : ""}</span></div><div className="table-wrap"><table className="tbl"><thead><tr><th>名称</th><th>大小</th><th>压缩后</th></tr></thead><tbody>{entries.map((entry, index) => <tr key={`${entry.name}-${index}`}><td className="mono">{entry.name}{entry.isDir ? "/" : ""}</td><td>{entry.isDir ? "—" : formatBytes(entry.size)}</td><td>{entry.isDir ? "—" : formatBytes(entry.compressedSize)}</td></tr>)}</tbody></table></div>{!entries.length && <p className="muted">压缩包目录无法读取，可改用默认程序打开。</p>}<div className="preview-fallback-actions">{actions?.openExternal && <Button onClick={actions.openExternal}><ExternalLink size={13} />用默认程序打开</Button>}</div></div>;
}

function OfficeNativePlaceholder({ preview, actions }: { preview: FilePreview; actions?: PreviewActions }) {
  return <NativeOfficePreview preview={preview} actions={actions} />;
}

export function PreviewRenderer({ preview, actions }: { preview: FilePreview; actions?: PreviewActions }) {
  switch (preview.kind) {
    case "image": return <ImagePreview preview={preview} actions={actions} />;
    case "pdf": return <PdfPreview preview={preview} actions={actions} />;
    case "video":
    case "audio": return <MediaPreview preview={preview} actions={actions} />;
    case "csv":
    case "tsv": return <CsvPreview preview={preview} />;
    case "text": return <TextPreview preview={preview} />;
    case "docx": return <Suspense fallback={<div className="preview-loading">正在加载 Word 预览…</div>}><DocxPreview preview={preview} actions={actions} /></Suspense>;
    case "xlsx": return <Suspense fallback={<div className="preview-loading">正在加载表格预览…</div>}><XlsxPreview preview={preview} actions={actions} /></Suspense>;
    case "archive": return <ArchivePreview preview={preview} actions={actions} />;
    case "office-native": return <OfficeNativePlaceholder preview={preview} actions={actions} />;
    default: return <EmptyPreview preview={preview} actions={actions} />;
  }
}

/** Small hook shared by binary renderers. */
export function usePreviewBytes(preview: FilePreview) {
  const [state, setState] = useState<{ data?: ArrayBuffer; error?: string; loading: boolean }>({ loading: true });
  useEffect(() => {
    let active = true;
    setState({ loading: true });
    indexService.readBinary(preview.rootId, preview.path)
      .then((data) => { if (active) setState({ data, loading: false }); })
      .catch((error) => { if (active) setState({ loading: false, error: error instanceof Error ? error.message : String(error) }); });
    return () => { active = false; };
  }, [preview.path, preview.rootId]);
  return state;
}

export function BinaryPreviewError({ preview, actions, error }: { preview: FilePreview; actions?: PreviewActions; error: string }) {
  return <EmptyPreview preview={preview} actions={actions} message={`无法读取文件内容：${error}`} />;
}

export { EmptyPreview };
