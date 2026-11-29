import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { markdown } from "@codemirror/lang-markdown";
import { EditorView, keymap } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { AlertTriangle, Check, Clock3, FileClock, Save } from "lucide-react";
import { Button } from "@labkit/ui";
import { vaultService, vaultKeys } from "../host/services/vault";
import { projectKeys } from "../host/services/project";
import { recordKeys } from "../host/services/record";
import { taskKeys } from "../host/services/task";
import { useUIStore } from "../host/store";
import { asLabKitError } from "../lib/utils";
import { Dialog } from "../components/overlays";
import { MarkdownView } from "./MarkdownPreview";
import { SerialSaveQueue } from "./autosave";

type SaveState = "saved" | "dirty" | "saving" | "conflict" | "error";
export interface MarkdownEditorProps { path: string; folder: string; kind: "project" | "record"; baseSha256: string; initialText: string; projectId?: string; }
export function MarkdownEditor({ path, folder, kind, baseSha256, initialText, projectId }: MarkdownEditorProps) {
  const queryClient = useQueryClient(), toast = useUIStore((state) => state.toast), markDirty = useUIStore((state) => state.markDirty), registerSaveFlush = useUIStore((state) => state.registerSaveFlush), unregisterSaveFlush = useUIStore((state) => state.unregisterSaveFlush);
  const [value, setValue] = useState(initialText), [state, setState] = useState<SaveState>("saved"), [message, setMessage] = useState("");
  const [conflict, setConflict] = useState<{ disk: string; hash: string } | null>(null), [historyOpen, setHistoryOpen] = useState(false), [busy, setBusy] = useState(false);
  const baseHash = useRef(baseSha256), savedText = useRef(initialText), queue = useRef(new SerialSaveQueue()), dirty = useRef(false), mounted = useRef(true), editorRef = useRef<EditorView | null>(null), containerRef = useRef<HTMLDivElement>(null), stateRef = useRef(state), saveRef = useRef<() => Promise<void>>(async () => undefined);
  const history = useQuery({ queryKey: ["history", path], queryFn: () => vaultService.history(path), enabled: historyOpen });
  const blocker = useBlocker(dirty.current || state === "dirty" || state === "saving" || state === "conflict");
  const invalidate = useCallback(async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: projectKeys.all }), queryClient.invalidateQueries({ queryKey: recordKeys.all }), queryClient.invalidateQueries({ queryKey: projectId ? taskKeys.project(projectId) : ["tasks"] }), queryClient.invalidateQueries({ queryKey: vaultKeys.text(path) })]); }, [path, projectId, queryClient]);
  const persist = useCallback((text: string, expected?: string) => {
    const hash = expected ?? baseHash.current;
    const write = kind === "project"
      ? import("../host/services/project").then(({ projectService }) => projectService.saveRaw(path, folder, text, hash))
      : import("../host/services/record").then(({ recordService }) => recordService.saveRaw(path, folder, text, hash));
    return write;
  }, [folder, kind, path]);
  const save = useCallback((text = value) => {
    if (!dirty.current && state !== "dirty" && state !== "conflict") return Promise.resolve();
    setState("saving"); setMessage("正在保存…"); markDirty(path, true);
    const task = queue.current.enqueue(async () => {
      try {
        const saved = await persist(text);
        if (!mounted.current) return;
        baseHash.current = saved.sha256; savedText.current = text; dirty.current = false; markDirty(path, false); setState("saved"); setMessage(`已保存 · ${new Date().toLocaleTimeString()}`); setConflict(null); await invalidate();
      } catch (error) {
        if (!mounted.current) return;
        const normalized = asLabKitError(error);
        if (normalized.code === "CONFLICT") {
          try { const disk = await vaultService.read(path); setConflict({ disk: disk.text, hash: disk.sha256 }); setState("conflict"); setMessage("检测到外部修改"); }
          catch { setState("error"); setMessage(normalized.message); }
        } else { setState("error"); setMessage(normalized.message); }
        markDirty(path, true);
      }
    });
    return task;
  }, [invalidate, markDirty, path, persist, state, value]);
  stateRef.current = state;
  saveRef.current = save;
  const flush = useCallback(async () => {
    await saveRef.current();
    if (dirty.current || stateRef.current === "conflict" || stateRef.current === "error") throw new Error("文档仍有未保存修改或保存冲突");
  }, []);
  useEffect(() => {
    registerSaveFlush(path, flush);
    return () => unregisterSaveFlush(path, flush);
  }, [flush, path, registerSaveFlush, unregisterSaveFlush]);
  useEffect(() => {
    if (!containerRef.current) return;
    const view = new EditorView({ parent: containerRef.current, state: EditorState.create({ doc: initialText, extensions: [markdown(), EditorView.lineWrapping, keymap.of([{ key: "Mod-s", run: () => { void save(view.state.doc.toString()); return true; } }]), EditorView.updateListener.of((update) => { if (update.docChanged) { const next = update.state.doc.toString(); setValue(next); dirty.current = next !== savedText.current; setState(next === savedText.current ? "saved" : "dirty"); setMessage(next === savedText.current ? "" : "有未保存修改"); markDirty(path, next !== savedText.current); } })] }) });
    editorRef.current = view;
    return () => { mounted.current = false; view.destroy(); };
  }, [path]);
  useEffect(() => {
    mounted.current = true;
    if (!dirty.current || state === "saving" || state === "conflict") return;
    const timer = window.setTimeout(() => { void save(value); }, 800);
    return () => window.clearTimeout(timer);
  }, [value, save, state]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty.current || state === "saving" || state === "conflict") { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", beforeUnload); return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [state]);
  const reloadDisk = async () => {
    if (!conflict) return;
    dirty.current = false; savedText.current = conflict.disk; markDirty(path, false); setValue(conflict.disk); baseHash.current = conflict.hash; editorRef.current?.dispatch({ changes: { from: 0, to: editorRef.current.state.doc.length, insert: conflict.disk } }); setConflict(null); setState("saved"); setMessage("已载入磁盘版本"); await invalidate();
  };
  const keepMine = async () => {
    if (!conflict) return; setBusy(true);
    try { const latest = await vaultService.read(path); const saved = await persist(value, latest.sha256); baseHash.current = saved.sha256; savedText.current = value; dirty.current = false; markDirty(path, false); setConflict(null); setState("saved"); setMessage("已用最新磁盘版本校验后保存"); toast("已保留我的版本"); await invalidate(); }
    catch (error) { const normalized = asLabKitError(error); setMessage(normalized.message); if (normalized.code === "CONFLICT") { const latest = await vaultService.read(path); setConflict({ disk: latest.text, hash: latest.sha256 }); } }
    finally { setBusy(false); }
  };
  const saveCopy = async () => { if (!conflict) return; setBusy(true); try { const result = await vaultService.saveConflictCopy(path, value); toast(`冲突副本已保存：${result.path}`); await invalidate(); } catch (error) { setMessage(asLabKitError(error).message); } finally { setBusy(false); } };
  const restore = async (id: string) => { setBusy(true); try { await vaultService.historyRestore(id, baseHash.current); const latest = await vaultService.read(path); dirty.current = false; savedText.current = latest.text; markDirty(path, false); baseHash.current = latest.sha256; setValue(latest.text); editorRef.current?.dispatch({ changes: { from: 0, to: editorRef.current.state.doc.length, insert: latest.text } }); setState("saved"); setHistoryOpen(false); await invalidate(); toast("历史版本已恢复"); } catch (error) { setMessage(asLabKitError(error).message); } finally { setBusy(false); } };
  const label = state === "saved" ? <><Check size={11} />{message || "已保存"}</> : state === "saving" ? <><Clock3 size={11} />保存中…</> : state === "conflict" ? <><AlertTriangle size={11} />存在冲突</> : state === "error" ? <><AlertTriangle size={11} />保存失败</> : "未保存";
  return <div>
    <div className="editor-shell">
      <div className="editor-pane"><div className="editor-toolbar"><span className="muted" style={{ fontSize: 10.5 }}>Markdown</span><Button size="small" variant="ghost" onClick={() => void save()} disabled={state === "saving" || !dirty.current}><Save size={12} />保存</Button><Button size="small" variant="ghost" onClick={() => setHistoryOpen(true)}><FileClock size={12} />历史</Button><span className={`save-state ${state === "error" || state === "conflict" ? "muted" : ""}`}>{label}</span></div><div ref={containerRef} className="cm-wrap cm-editor" aria-label="Markdown 编辑器" /></div>
      <div className="editor-pane"><div className="editor-toolbar"><span className="muted" style={{ fontSize: 10.5 }}>只读预览 · 已净化 HTML</span></div><MarkdownView source={value} /></div>
    </div>
    {state === "error" && <div className="conflict-card" role="alert"><h3>无法保存</h3><p>{message}。磁盘内容未被覆盖。</p><div className="conflict-actions"><Button size="small" onClick={() => void save()}>重试</Button><Button size="small" onClick={() => { const latest = vaultService.read(path); void latest.then((file) => { setConflict({ disk: file.text, hash: file.sha256 }); setState("conflict"); }); }}>查看磁盘版本</Button></div></div>}
    {conflict && <div className="conflict-card" role="alert"><h3>文件已在外部修改</h3><p>你的修改仍在编辑器中。可载入磁盘版本、另存冲突副本，或以最新磁盘 SHA-256 做二次 CAS 保留我的版本。</p><div className="conflict-actions"><Button size="small" onClick={() => void reloadDisk()}>载入磁盘版本</Button><Button size="small" loading={busy} onClick={() => void saveCopy()}>另存副本</Button><Button size="small" variant="primary" loading={busy} onClick={() => void keepMine()}>保留我的（二次校验）</Button></div></div>}
    {historyOpen && <Dialog title="版本历史" description="恢复前会再次校验当前文件哈希，避免覆盖外部修改。" onClose={() => setHistoryOpen(false)} footer={<Button onClick={() => setHistoryOpen(false)}>关闭</Button>}><div className="table-wrap"><table className="tbl"><thead><tr><th>时间</th><th>操作</th></tr></thead><tbody>{history.data?.map((item) => <tr key={item.id}><td>{new Date(item.createdAt).toLocaleString()}</td><td><Button size="small" loading={busy} onClick={() => void restore(item.id)}>恢复此版本</Button></td></tr>)}</tbody></table></div>{!history.data?.length && <p className="muted">还没有历史版本。</p>}</Dialog>}
    {blocker.state === "blocked" && <Dialog title="离开前保存修改？" description="当前文档尚未保存。离开会丢失这些修改。" onClose={() => blocker.reset?.()} footer={<><Button onClick={() => blocker.reset?.()}>继续编辑</Button><Button variant="primary" onClick={() => { void save().then(() => { if (!dirty.current) blocker.proceed?.(); }); }}>保存并离开</Button><Button variant="danger" onClick={() => { dirty.current = false; markDirty(path, false); setState("saved"); blocker.proceed?.(); }}>放弃修改</Button></>}><p className="muted">Markdown 是唯一真源。建议先保存。</p></Dialog>}
  </div>;
}
