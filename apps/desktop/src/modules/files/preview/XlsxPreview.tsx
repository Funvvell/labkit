import { useEffect, useState } from "react";
import { BinaryPreviewError, EmptyPreview, usePreviewBytes, type PreviewActions } from "./PreviewRenderer";
import type { FilePreview } from "../../../lib/types";

interface Sheet { name: string; rows: string[][]; columns: number; }

export default function XlsxPreview({ preview, actions }: { preview: FilePreview; actions?: PreviewActions }) {
  const { data, error, loading } = usePreviewBytes(preview);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [active, setActive] = useState(0);
  const [renderError, setRenderError] = useState("");
  useEffect(() => {
    if (!data) return;
    let mounted = true;
    void (async () => {
      try {
        const ExcelJS = await import("exceljs");
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(data as unknown as ArrayBuffer);
        const next: Sheet[] = workbook.worksheets.slice(0, 12).map((worksheet) => {
          const rows: string[][] = [];
          const columnCount = Math.min(24, Math.max(1, worksheet.columnCount));
          worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
            if (rowNumber > 120) return;
            const values: string[] = [];
            for (let column = 1; column <= columnCount; column++) {
              const cell = row.getCell(column);
              values.push(String(cell.text ?? cell.value ?? ""));
            }
            rows.push(values);
          });
          return { name: worksheet.name, rows, columns: columnCount };
        });
        if (mounted) setSheets(next);
      } catch (reason) {
        if (mounted) setRenderError(reason instanceof Error ? reason.message : String(reason));
      }
    })();
    return () => { mounted = false; };
  }, [data]);
  if (loading) return <div className="preview-loading">正在读取表格…</div>;
  if (error) return <BinaryPreviewError preview={preview} actions={actions} error={error} />;
  if (renderError) return <BinaryPreviewError preview={preview} actions={actions} error={renderError} />;
  if (!data) return <EmptyPreview preview={preview} actions={actions} />;
  const sheet = sheets[active];
  return <div className="preview-xlsx">
    {sheets.length > 1 && <div className="preview-sheet-tabs" role="tablist" aria-label="工作表">{sheets.map((item, index) => <button key={item.name} role="tab" aria-selected={index === active} className={index === active ? "on" : ""} onClick={() => setActive(index)}>{item.name}</button>)}</div>}
    {sheet ? <><div className="table-wrap"><table className="tbl"><tbody>{sheet.rows.map((row, rowIndex) => <tr key={rowIndex}>{Array.from({ length: sheet.columns }, (_, index) => <td key={index}>{row[index] ?? ""}</td>)}</tr>)}</tbody></table></div><p className="muted">只读预览 · 前 120 行 / 24 列 · 公式显示计算结果</p></> : <p className="muted">工作表为空。</p>}
  </div>;
}
