import { X } from "lucide-react";
import { useUIStore } from "../store";

export function Inspector() {
  const open = useUIStore((state) => state.inspectorOpen), data = useUIStore((state) => state.inspector), close = useUIStore((state) => state.closeInspector);
  if (!open) return null;
  return <aside className="inspector" aria-label="检查器"><div className="insp-head"><span className="t">{data?.title ?? "属性"}</span><button className="btn btn-icon btn-ghost" onClick={close} aria-label="关闭检查器"><X size={13} /></button></div><div className="insp-body">{data ? <><div className="insp-sect">{data.values.map(([key, value]) => <div className="insp-kv" key={key}><span className="k">{key}</span><span className="v">{value || "—"}</span></div>)}</div>{data.note && <div className="insp-sect"><div className="insp-h">来源</div><div className="insp-note">{data.note}</div></div>}</> : <div className="insp-note">当前页面没有可检查的对象。</div>}</div></aside>;
}
