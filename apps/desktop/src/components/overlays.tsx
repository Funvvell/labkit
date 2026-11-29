import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Command, FileText, Folder, Search } from "lucide-react";
import { Button, Input, Select } from "@labkit/ui";
import type { CommandItem } from "../host/ModuleRegistry";
import { searchService } from "../host/services/search";
import { projectService, projectKeys } from "../host/services/project";
import { recordService } from "../host/services/record";
import { taskService } from "../host/services/task";
import { templateService } from "../host/services/template";
import { defaultTemplateId } from "../lib/projectTemplates";
import { useUIStore } from "../host/store";
import { matchesQuery, errorMessage, localDate } from "../lib/utils";
import { useLocation, useNavigate } from "react-router";
import { closeCurrentWindow } from "../host/windowClose";

export function FocusTrap({ children, onClose, label, closeDisabled = false, returnFocus }: { children: ReactNode; onClose: () => void; label: string; closeDisabled?: boolean; returnFocus?: HTMLElement | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose), closeDisabledRef = useRef(closeDisabled);
  onCloseRef.current = onClose;
  closeDisabledRef.current = closeDisabled;
  useEffect(() => {
    const previous = (returnFocus ?? document.activeElement) as HTMLElement | null;
    const node = ref.current;
    const focusable = () => Array.from(node?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]') ?? []).filter((item) => item.offsetParent !== null);
    (focusable()[0] ?? node)?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Tab" && document.querySelector('[role="menu"]')) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!closeDisabledRef.current) onCloseRef.current(); return; }
      if (event.key !== "Tab") return;
      const items = focusable(); if (!items.length) { event.preventDefault(); return; }
      const first = items[0], last = items.at(-1)!;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === node)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    node?.addEventListener("keydown", key);
    return () => {
      node?.removeEventListener("keydown", key);
      const target = returnFocus ?? previous;
      if (target?.isConnected) target.focus();
    };
  }, [returnFocus]);
  return createPortal(<div className="overlay" onMouseDown={(event) => { if (!closeDisabled && event.target === event.currentTarget) onClose(); }}>
    <div className="scrim" aria-hidden="true" />
    <div ref={ref} className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
      <span id={titleId} className="sr-only">{label}</span>{children}
    </div>
  </div>, document.body);
}

export function Dialog({ title, description, children, footer, onClose, closeDisabled = false, returnFocus }: { title: string; description?: string; children: ReactNode; footer: ReactNode; onClose: () => void; closeDisabled?: boolean; returnFocus?: HTMLElement | null }) {
  return <FocusTrap onClose={onClose} label={title} closeDisabled={closeDisabled} returnFocus={returnFocus}><div className="d-head"><h2 className="d-title">{title}</h2>{description && <div className="d-sub">{description}</div>}</div><div className="d-body">{children}</div><div className="d-foot">{!closeDisabled && <span className="d-hint">Esc 取消</span>}<div className="page-actions">{footer}</div></div></FocusTrap>;
}

export function ConfirmDialog() {
  const confirm = useUIStore((state) => state.confirm), close = useUIStore((state) => state.closeConfirm), closeRequested = useUIStore((state) => state.closeRequested);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { setError(""); }, [confirm]);
  if (!confirm || closeRequested) return null;
  const cancel = () => { if (!busy) close(); };
  return <Dialog title={confirm.title} description={confirm.message} onClose={cancel} closeDisabled={busy} returnFocus={confirm.returnFocus} footer={<><Button onClick={cancel} disabled={busy}>取消</Button><Button variant={confirm.danger ? "danger" : "primary"} loading={busy} disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await confirm.action(); close(); } catch (reason) { setError(errorMessage(reason)); useUIStore.getState().toast(`操作失败：${errorMessage(reason)}`); } finally { setBusy(false); } }}>{confirm.danger ? "确认执行" : "继续"}</Button></>}><p className="muted" style={{ fontSize: 11 }}>此操作会更新本地资料库。</p>{error && <p className="conflict-card" role="alert">{error}</p>}</Dialog>;
}

export function CloseGuardDialog() {
  const requested = useUIStore((state) => state.closeRequested), setRequested = useUIStore((state) => state.setCloseRequested), flushAllSaves = useUIStore((state) => state.flushAllSaves);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { if (requested) setError(""); }, [requested]);
  if (!requested) return null;
  const cancel = () => { if (!busy) setRequested(false); };
  const finish = async (save: boolean) => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      if (save) await flushAllSaves();
      await closeCurrentWindow();
      setRequested(false);
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      useUIStore.getState().toast(`窗口未关闭：${message}`);
    } finally { setBusy(false); }
  };
  return <Dialog title="关闭前保存修改？" description="当前有未保存的 Markdown 修改。保存并关闭会先写入所有文档；放弃将永久丢失这些修改。" onClose={cancel} closeDisabled={busy} footer={<><Button onClick={cancel} disabled={busy}>取消</Button><Button variant="primary" loading={busy} disabled={busy} onClick={() => void finish(true)}>保存并关闭</Button><Button variant="danger" disabled={busy} onClick={() => void finish(false)}>放弃并关闭</Button></>}><p className="muted">只有所有保存都成功后才会关闭窗口。</p>{error && <p className="conflict-card" role="alert">{error}</p>}</Dialog>;
}

export function ToastHost() {
  const toasts = useUIStore((state) => state.toasts);
  return createPortal(<div className="toast-host" aria-live="polite">{toasts.map((toast) => <div className="toast" key={toast.id} role="status">{toast.message}</div>)}</div>, document.body);
}

function CommandIcon({ name }: { name?: string }) {
  if (name === "file") return <FileText size={14} />;
  if (name === "action") return <Command size={14} />;
  return <Folder size={14} />;
}
export function CommandPalette({ items }: { items: CommandItem[] }) {
  const query = useUIStore((state) => state.paletteQuery), setQuery = useUIStore((state) => state.setPaletteQuery), close = useUIStore((state) => state.closeOverlay);
  const navigate = useNavigate();
  const [selected, setSelected] = useState(0);
  const remote = useQuery({ queryKey: ["command-search", query], queryFn: () => searchService.search(query), enabled: query.trim().length > 0, staleTime: 1000 });
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => previous?.focus();
  }, []);
  const dynamic: CommandItem[] = query.trim() ? [
    ...(remote.data?.projects ?? []).map((project) => ({ id: `project-${project.id}`, group: "课题" as const, title: project.title, meta: project.status, route: `/project/${project.id}` })),
    ...(remote.data?.records ?? []).map((record) => ({ id: `record-${record.id}`, group: "记录" as const, title: record.title, meta: record.type, route: `/records/${record.type}?sel=${record.id}` })),
    ...(remote.data?.files ?? []).map((file) => ({ id: `file-${file.fileId}`, group: "文件" as const, title: file.name, meta: file.path, route: `/files?path=${encodeURIComponent(file.path)}` })),
  ] : [];
  const combined = [...items, ...dynamic].filter((item) => !query.trim() || matchesQuery(`${item.title} ${item.meta ?? ""} ${item.keywords ?? ""}`, query));
  const seen = new Set<string>();
  const all = combined.filter((item) => { const key = `${item.group}:${item.title}:${item.route ?? item.id}`; if (seen.has(key)) return false; seen.add(key); return true; });
  const order = ["课题", "记录", "文件", "页面", "动作"];
  const groups = order.map((group) => [group, all.filter((item) => item.group === group).slice(0, 6)] as const).filter(([, rows]) => rows.length);
  const visible = groups.flatMap(([, rows]) => [...rows]);
  useEffect(() => { setSelected(0); }, [query]);
  const execute = (item?: CommandItem) => { if (!item || item.disabledReason) return; close(); if (item.route) navigate(item.route); void item.run?.(); };
  return createPortal(<div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><div className="scrim" aria-hidden="true" /><div className="palette" role="dialog" aria-modal="true" aria-label="命令面板" onKeyDown={(event) => {
    if (event.key === "ArrowDown") { event.preventDefault(); setSelected((value) => Math.min(visible.length - 1, value + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setSelected((value) => Math.max(0, value - 1)); }
    else if (event.key === "Enter") { event.preventDefault(); execute(visible[selected]); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === "Tab") {
      const focusable = [inputRef.current, ...Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".p-row:not([disabled])"))].filter((item): item is HTMLInputElement | HTMLButtonElement => Boolean(item));
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}><div className="p-inputrow"><Search size={15} /><input ref={inputRef} className="p-input" aria-label="搜索命令" placeholder="搜索课题、记录、文件，或输入动作…" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" /><span className="kbd">Esc</span></div>
    <div className="p-results">{groups.length ? groups.map(([group, rows]) => <div key={group}><div className="p-group-h">{group}</div>{rows.map((item) => { const index = visible.indexOf(item); return <button key={item.id} className={`p-row ${index === selected ? "sel" : ""}`} onMouseMove={() => setSelected(index)} onClick={() => execute(item)} disabled={Boolean(item.disabledReason)}><CommandIcon name={item.icon} /><span className="t">{item.title}</span>{item.disabledReason && <span className="m">{item.disabledReason}</span>}<span className="m">{item.meta}</span></button>; })}</div>) : <div className="p-empty">没有匹配项。试试课题名、记录标题或“新建任务”。</div>}</div>
    <div className="p-foot"><span><span className="kbd">↑</span> <span className="kbd">↓</span> 选择</span><span><span className="kbd">↵</span> 打开</span><span className="grow" /><span>{visible.length} 项</span></div></div></div>, document.body);
}

export function NewItemDialog() {
  const kind = useUIStore((state) => state.newKind), setKind = useUIStore((state) => state.setNewKind), close = useUIStore((state) => state.closeOverlay), toast = useUIStore((state) => state.toast);
  const presetProjectId = useUIStore((state) => state.newProjectId);
  const queryClient = useQueryClient();
  const location = useLocation();
  const routeProject = location.pathname.startsWith("/project/") ? location.pathname.split("/")[2] : undefined;
  const projects = useQuery({ queryKey: projectKeys.all, queryFn: () => projectService.list() });
  const templates = useQuery({ queryKey: ["project-templates"], queryFn: () => templateService.list(), enabled: kind === "project" });
  const [title, setTitle] = useState(""), [projectId, setProjectId] = useState(presetProjectId ?? ""), [owner, setOwner] = useState(""), [body, setBody] = useState(""), [date, setDate] = useState(new Date().toISOString().slice(0, 10)), [templateId, setTemplateId] = useState(defaultTemplateId), [scaffold, setScaffold] = useState(true);
  useEffect(() => { setProjectId(presetProjectId ?? ""); }, [presetProjectId]);
  const selectedProject = projectId || presetProjectId || routeProject || projects.data?.[0]?.id || "";
  const mutation = useMutation({
    mutationFn: async () => {
      if (kind === "project") return projectService.create({ title, owner, aim: body, templateId, scaffold });
      if (!selectedProject) throw new Error("请先选择归属课题");
      if (kind === "task") return taskService.add(selectedProject, title, date);
      return recordService.create({ projectId: selectedProject, title, body, date });
    },
    onSuccess: async () => { await queryClient.invalidateQueries(); toast(kind === "project" ? "课题已创建" : kind === "task" ? "任务已保存" : "记录已保存"); close(); setTitle(""); setBody(""); },
  });
  return <FocusTrap onClose={close} label="新建"><div className="d-head"><h2 className="d-title">新建</h2><div className="d-sub">创建后会立即写入本地 Markdown。</div></div><div className="d-body"><div className="seg" role="tablist" aria-label="新建类型">{([["project", "课题"], ["task", "任务"], ["record", "记录"]] as const).map(([id, label]) => <button key={id} role="tab" aria-selected={kind === id} className={kind === id ? "on" : ""} onClick={() => setKind(id)}>{label}</button>)}</div>
    <div className="d-label">名称</div><Input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder={kind === "project" ? "给这个课题起个名字" : kind === "task" ? "要做什么？" : "记录标题"} onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && title.trim()) mutation.mutate(); }} />
    {kind === "project" && <><div className="d-label">模板</div><div className="selectwrap"><Select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>{templates.data?.map((template) => <option key={template.id} value={template.id} disabled={Boolean(template.broken)}>{template.name}{template.source === "vault" ? "（资料库）" : ""}</option>)}</Select><ArrowRight size={11} /></div>{templates.data?.find((template) => template.id === templateId)?.description && <p className="field-hint">{templates.data.find((template) => template.id === templateId)?.description}</p>}<div className="d-label">负责人</div><Input value={owner} onChange={(event) => setOwner(event.target.value)} placeholder="可选" /><label className="check-row"><input type="checkbox" checked={scaffold} onChange={(event) => setScaffold(event.target.checked)} /><span><strong>创建标准文件夹</strong><small>data / outputs / records / stages，创建后即可放入数据与产出</small></span></label><p className="field-hint mono">projects/{localDate()}-{title.trim() || "课题名称"}/</p></>}
    {kind !== "project" && <><div className="d-label">归属课题</div><div className="selectwrap"><Select value={selectedProject} onChange={(event) => setProjectId(event.target.value)}>{projects.data?.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</Select><ArrowRight size={11} /></div></>}
    {kind === "task" && <><div className="d-label">截止日期</div><Input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></>}
    {kind !== "task" && <><div className="d-label">{kind === "project" ? "目标" : "内容"}</div><Input value={body} onChange={(event) => setBody(event.target.value)} placeholder={kind === "project" ? "这个课题要回答什么问题？" : "可选"} /></>}
    {mutation.isError && <div className="conflict-card" role="alert"><h3>创建失败</h3><p>{mutation.error instanceof Error ? mutation.error.message : "未知错误"}</p></div>}
  </div><div className="d-foot"><span className="d-hint">Ctrl ↵ 创建</span><div className="page-actions"><Button onClick={close}>取消</Button><Button variant="primary" disabled={!title.trim() || !projects.data && kind !== "project"} loading={mutation.isPending} onClick={() => mutation.mutate()}>{mutation.isPending ? "创建中…" : "创建"}</Button></div></div></FocusTrap>;
}

export function ShortcutDialog() {
  const close = useUIStore((state) => state.closeOverlay);
  const rows = [["Ctrl K", "命令面板"], ["Ctrl N", "新建"], ["Ctrl B", "展开 / 收起侧栏"], ["Ctrl I", "检查器"], ["Ctrl 1", "课题"], ["Ctrl 2", "记录"], ["Ctrl 3", "文件"], ["Esc", "逐层关闭"], ["?", "快捷键帮助"]];
  return <Dialog title="键盘快捷键" description="Windows 使用 Ctrl；键位在当前窗口内生效。" onClose={close} footer={<Button onClick={close}>完成</Button>}><div className="table-wrap"><table className="tbl"><tbody>{rows.map(([key, label]) => <tr key={key}><td><span className="kbd">{key}</span></td><td>{label}</td></tr>)}</tbody></table></div></Dialog>;
}

export function NotificationsDialog() {
  const close = useUIStore((state) => state.closeOverlay);
  const projects = useQuery({ queryKey: projectKeys.all, queryFn: () => projectService.list() });
  const tasks = useQuery({ queryKey: ["notification-tasks"], queryFn: async () => (await Promise.all((projects.data ?? []).map(async (project) => (await taskService.list(project.id)).tasks.map((task) => ({ project, task }))))).flat(), enabled: Boolean(projects.data) });
  const today = new Date().toISOString().slice(0, 10);
  const week = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const pending = (tasks.data ?? []).filter(({ task }) => !task.done && task.due && task.due <= week);
  return <Dialog title="待处理" description="来自各课题 tasks.md 的真实任务；点击可回到课题继续处理。" onClose={close} footer={<Button onClick={close}>关闭</Button>}>{tasks.isLoading ? <p className="muted">正在读取任务…</p> : pending.length ? <div className="notification-list">{pending.map(({ project, task }) => <a key={task.id} href={`#/project/${project.id}?tab=tasks`} onClick={close}><span className={`status ${task.due < today ? "warn" : "run"}`}><span className="dot" /></span><span className="grow"><strong>{task.title}</strong><small>{project.title} · {task.due < today ? "已逾期" : task.due === today ? "今天" : task.due}</small></span></a>)}</div> : <p className="muted">未来 7 天没有待处理任务。</p>}</Dialog>;
}
export function OverlayHost({ items }: { items: CommandItem[] }) {
  const overlay = useUIStore((state) => state.overlay);
  return <>{overlay === "palette" && <CommandPalette items={items} />}{overlay === "new" && <NewItemDialog />}{overlay === "shortcuts" && <ShortcutDialog />}{overlay === "notifications" && <NotificationsDialog />}<ConfirmDialog /><CloseGuardDialog /></>;
}
