import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button, Chip, EmptyState, Input, Select } from "@labkit/ui";
import { projectService, projectKeys } from "../../host/services/project";
import { milestoneService } from "../../host/services/milestone";
import { taskService } from "../../host/services/task";
import { taskMenuItems } from "../../host/contextMenuActions";
import { useContextMenuTrigger } from "../../components/ContextMenu";
import { useUIStore } from "../../host/store";
import { MarkdownView } from "../../markdown/MarkdownPreview";
import { filterTasks, sortTasks, taskFilterLabels } from "../../lib/taskFilters";
import type { TaskFilter } from "../../lib/taskFilters";
import { healthLabel, localDate, shortDate } from "../../lib/utils";
import type { Milestone, Project, Task, TasksData } from "../../lib/domain";

export function useProjectRefresh(projectId: string) {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
    await queryClient.invalidateQueries({ queryKey: projectKeys.all });
  };
}

/* ---------------------------------------------------------------- milestones */

export function MilestonePanel({ project, onOpenRaw }: { project: Project; onOpenRaw?: () => void }) {
  const toast = useUIStore((state) => state.toast);
  const requestConfirm = useUIStore((state) => state.requestConfirm);
  const refresh = useProjectRefresh(project.id);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDate, setDraftDate] = useState("");

  const done = project.milestones.filter((item) => item.status === "done").length;
  const refreshAndToast = async (message: string) => {
    await refresh();
    toast(message);
  };
  const add = useMutation({
    mutationFn: () => milestoneService.add(project.id, { title, date }),
    onSuccess: async () => {
      setTitle(""); setDate(""); setAdding(false);
      await refreshAndToast("里程碑已添加");
    },
    onError: (error) => toast(error.message),
  });
  const update = useMutation({
    mutationFn: (milestone: Milestone) => milestoneService.update(project.id, milestone, { title: draftTitle, date: draftDate }),
    onSuccess: async () => {
      setEditingId(null);
      await refreshAndToast("里程碑已更新");
    },
    onError: (error) => toast(`里程碑未保存：${error.message}`),
  });
  const toggle = useMutation({
    mutationFn: (milestone: Milestone) => milestoneService.toggle(project.id, milestone),
    onSuccess: () => void refreshAndToast("里程碑状态已更新"),
    onError: (error) => toast(`状态未保存：${error.message}`),
  });
  const remove = useMutation({
    mutationFn: (milestone: Milestone) => milestoneService.remove(project.id, milestone),
    onSuccess: () => void refreshAndToast("里程碑已删除"),
    onError: (error) => toast(`删除失败：${error.message}`),
  });

  const beginEdit = (milestone: Milestone) => {
    setEditingId(milestone.id);
    setDraftTitle(milestone.name);
    setDraftDate(milestone.date);
  };

  return <section className="sect">
    <div className="sect-h">里程碑 <span className="n">{done}/{project.milestones.length}</span><span className="progress-note">{project.progressValue}% · {project.progressAuto ? "按里程碑自动计算" : "手动填写"}</span>{onOpenRaw && <button className="more" onClick={onOpenRaw}>原始 Markdown</button>}</div>
    <div className="bar" aria-hidden="true"><i style={{ width: `${project.progressValue}%` }} /></div>
    <div className="ms-list">
      {project.milestones.map((milestone) => editingId === milestone.id
        ? <div className="ms-row editing" key={milestone.id}>
          <span className={`ms-ico ${milestone.status}`}>{milestone.status === "done" ? <Check size={10} /> : null}</span>
          <div className="ms-edit">
            <Input aria-label="里程碑标题" value={draftTitle} onChange={(event) => setDraftTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") update.mutate(milestone); if (event.key === "Escape") setEditingId(null); }} autoFocus />
            <Input aria-label="里程碑日期" type="date" value={draftDate} onChange={(event) => setDraftDate(event.target.value)} />
          </div>
          <div className="ms-actions open">
            <Button size="icon" variant="ghost" title="保存" aria-label={`保存 ${milestone.name}`} loading={update.isPending} onClick={() => update.mutate(milestone)}><Check size={12} /></Button>
            <Button size="icon" variant="ghost" title="取消" aria-label="取消编辑" onClick={() => setEditingId(null)}><X size={12} /></Button>
          </div>
        </div>
        : <div className="ms-row group" key={milestone.id}>
          <button className={`ms-ico ${milestone.status}`} aria-label={`${milestone.status === "done" ? "重新打开" : "完成"} ${milestone.name}`} onClick={() => toggle.mutate(milestone)} disabled={toggle.isPending}>{milestone.status === "done" ? <Check size={10} /> : milestone.status === "now" ? "▶" : ""}</button>
          <div>
            <button className="ms-name as-text" onClick={() => beginEdit(milestone)}>{milestone.name}</button>
            {milestone.status === "overdue" && <div className="ms-sub danger">已逾期</div>}
          </div>
          <div className={`ms-date ${milestone.status === "overdue" ? "danger" : ""}`}>{milestone.date ? shortDate(milestone.date) : "未设日期"}</div>
          <div className="ms-actions">
            <Button size="icon" variant="ghost" title="编辑里程碑" aria-label={`编辑 ${milestone.name}`} onClick={() => beginEdit(milestone)}><Pencil size={11} /></Button>
            <Button size="icon" variant="danger" title="删除里程碑" aria-label={`删除 ${milestone.name}`} onClick={() => requestConfirm("删除里程碑", `“${milestone.name}”将从 project.md 的里程碑章节移除，其他内容保持不变。`, () => remove.mutateAsync(milestone), true)}><Trash2 size={11} /></Button>
          </div>
        </div>)}
    </div>
    {project.milestones.length === 0 && !adding && <EmptyState title="还没有里程碑" description="先定一个可验收的节点，进度会按完成情况自动计算。" action={<Button onClick={() => setAdding(true)}><Plus size={13} />添加里程碑</Button>} />}
    {adding
      ? <form className="toolbar ms-add" onSubmit={(event) => { event.preventDefault(); if (title.trim()) add.mutate(); }}>
        <Input aria-label="里程碑标题" autoFocus placeholder="如：12 周取样" value={title} onChange={(event) => setTitle(event.target.value)} />
        <Input aria-label="里程碑日期" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        <Button variant="primary" loading={add.isPending} disabled={!title.trim()}>添加</Button>
        <Button onClick={() => { setAdding(false); setTitle(""); setDate(""); }}>取消</Button>
      </form>
      : project.milestones.length > 0 && <form className="toolbar ms-add" onSubmit={(event) => { event.preventDefault(); if (title.trim()) add.mutate(); }}>
        <Input aria-label="新里程碑" placeholder="添加里程碑，Enter 保存" value={title} onChange={(event) => setTitle(event.target.value)} />
        <Input aria-label="新里程碑日期" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        <Button loading={add.isPending} disabled={!title.trim()}><Plus size={13} />添加</Button>
      </form>}
  </section>;
}

/* ------------------------------------------------------------- status update */

const healthTone = { on_track: "ok", at_risk: "warn", off_track: "danger" } as const;

export function StatusUpdatePanel({ project }: { project: Project }) {
  const [writing, setWriting] = useState(false);
  const [history, setHistory] = useState(false);
  const latest = project.statusUpdates[0];
  return <section className="sect">
    <div className="sect-h">最新状态 <span className="n">{project.healthUpdated ? `更新于 ${shortDate(project.healthUpdated)}` : "尚未汇报"}</span><button className="more" onClick={() => setWriting(true)}>写状态更新</button></div>
    {latest
      ? <div className="status-card">
        <div className="status-head">
          {latest.health ? <Chip tone={healthTone[latest.health]}>{healthLabel[latest.health]}</Chip> : <Chip>{latest.label || "未分类"}</Chip>}
          <span className="status-date">{shortDate(latest.date)}</span>
        </div>
        <MarkdownView source={latest.body} className="status-body" />
      </div>
      : <div className="status-card empty">
        <p>还没有状态更新。每周写一条，记录进展、计划和风险，列表页会据此显示健康度。</p>
        <Button onClick={() => setWriting(true)}><Plus size={13} />写第一条</Button>
      </div>}
    {project.statusUpdates.length > 1 && <button className="more history-toggle" onClick={() => setHistory((value) => !value)}>{history ? "收起历史" : `查看历史 ${project.statusUpdates.length - 1} 条`}</button>}
    {history && project.statusUpdates.slice(1).map((update) => <div className="status-card compact" key={`${update.date}-${update.lineIndex}`}>
      <div className="status-head">
        {update.health ? <Chip tone={healthTone[update.health]}>{healthLabel[update.health]}</Chip> : <Chip>{update.label || "未分类"}</Chip>}
        <span className="status-date">{shortDate(update.date)}</span>
      </div>
      <MarkdownView source={update.body} className="status-body" />
    </div>)}
    {writing && <StatusUpdateDialog projectId={project.id} onClose={() => setWriting(false)} />}
  </section>;
}

export function StatusUpdateDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useUIStore((state) => state.toast);
  const [health, setHealth] = useState<"on_track" | "at_risk" | "off_track">("on_track");
  const [date, setDate] = useState(localDate());
  const [progress, setProgress] = useState("");
  const [plan, setPlan] = useState("");
  const [risks, setRisks] = useState("");
  const body = [
    progress.trim() && `**本周进展**：${progress.trim()}`,
    plan.trim() && `**下周计划**：${plan.trim()}`,
    risks.trim() && `**风险与求助**：${risks.trim()}`,
  ].filter(Boolean).join("\n\n");
  const save = useMutation({
    mutationFn: () => projectService.addStatusUpdate(projectId, { health, date, body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      toast("状态更新已写入 project.md");
      onClose();
    },
    onError: (error) => toast(`状态未保存：${error.message}`),
  });
  return <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !save.isPending) onClose(); }}>
    <div className="scrim" aria-hidden="true" />
    <div className="dialog" role="dialog" aria-modal="true" aria-label="写状态更新">
      <div className="d-head"><h2 className="d-title">写状态更新</h2><div className="d-sub">写入 project.md 的「状态更新」章节，最新一条显示在课题概览与列表。</div></div>
      <div className="d-body">
        <div className="field"><label>健康度</label><div className="seg" role="group" aria-label="健康度">{(Object.keys(healthLabel) as Array<"on_track" | "at_risk" | "off_track">).map((key) => <button key={key} type="button" className={health === key ? "on" : ""} onClick={() => setHealth(key)}>{healthLabel[key]}</button>)}</div></div>
        <div className="field"><label>日期</label><Input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></div>
        <div className="field"><label>本周进展</label><textarea className="input textarea" rows={2} value={progress} onChange={(event) => setProgress(event.target.value)} placeholder="完成了什么" /></div>
        <div className="field"><label>下周计划</label><textarea className="input textarea" rows={2} value={plan} onChange={(event) => setPlan(event.target.value)} placeholder="接下来做什么" /></div>
        <div className="field"><label>风险与求助</label><textarea className="input textarea" rows={2} value={risks} onChange={(event) => setRisks(event.target.value)} placeholder="有什么阻塞、需要谁支持" /></div>
        {save.isError && <div className="conflict-card" role="alert"><p>{save.error.message}</p></div>}
      </div>
      <div className="d-foot"><span className="d-hint">至少填写一项</span><div className="page-actions"><Button onClick={onClose} disabled={save.isPending}>取消</Button><Button variant="primary" loading={save.isPending} disabled={!date || !body} onClick={() => save.mutate()}>保存更新</Button></div></div>
    </div>
  </div>;
}

/* -------------------------------------------------------------------- tasks */

export function TaskPanel({ project, data, isLoading }: { project: Project; data?: TasksData; isLoading: boolean }) {
  const queryClient = useQueryClient();
  const toast = useUIStore((state) => state.toast);
  const openMenu = useContextMenuTrigger();
  const requestConfirm = useUIStore((state) => state.requestConfirm);
  const [filter, setFilter] = useState<TaskFilter>("open");
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState<Task["priority"]>("normal");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDue, setDraftDue] = useState("");
  const [draftPriority, setDraftPriority] = useState<Task["priority"]>("normal");
  const today = localDate();
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["tasks", project.id] });
    await queryClient.invalidateQueries({ queryKey: projectKeys.all });
  };
  const add = useMutation({
    mutationFn: () => taskService.add(project.id, title, due, priority),
    onSuccess: async () => { setTitle(""); setDue(""); setPriority("normal"); await refresh(); },
    onError: (error) => toast(`任务未保存：${error.message}`),
  });
  const toggle = useMutation({
    mutationFn: (task: Task) => taskService.toggle(project.id, task),
    onMutate: async (task) => {
      await queryClient.cancelQueries({ queryKey: ["tasks", project.id] });
      const previous = queryClient.getQueryData<TasksData>(["tasks", project.id]);
      queryClient.setQueryData<TasksData>(["tasks", project.id], (old) => old ? { ...old, tasks: old.tasks.map((item) => item.id === task.id ? { ...item, done: !item.done } : item) } : old);
      return { previous };
    },
    onError: (error, _task, context) => { queryClient.setQueryData(["tasks", project.id], context?.previous); toast(`任务状态未保存：${error.message}`); },
    onSettled: () => void refresh(),
  });
  const update = useMutation({
    mutationFn: (task: Task) => taskService.update(project.id, { ...task, title: draftTitle.trim(), due: draftDue, priority: draftPriority }),
    onSuccess: async () => { setEditingId(null); await refresh(); toast("任务已更新"); },
    onError: (error) => toast(`任务未保存：${error.message}`),
  });
  const remove = useMutation({
    mutationFn: (task: Task) => taskService.remove(project.id, task),
    onSuccess: () => void refresh(),
  });
  const all = data?.tasks ?? [];
  const visible = sortTasks(filterTasks(all, filter, today));
  const counts = Object.fromEntries((Object.keys(taskFilterLabels) as TaskFilter[]).map((key) => [key, filterTasks(all, key, today).length])) as Record<TaskFilter, number>;
  return <section className="sect">
    <div className="sect-h">任务 <span className="n">{all.filter((task) => !task.done).length} 项待办</span></div>
    <form className="toolbar task-add" onSubmit={(event) => { event.preventDefault(); if (title.trim()) add.mutate(); }}>
      <Input aria-label="新任务" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="添加任务，Enter 保存" />
      <Input aria-label="截止日期" type="date" value={due} onChange={(event) => setDue(event.target.value)} />
      <Select aria-label="优先级" value={priority} onChange={(event) => setPriority(event.target.value as Task["priority"])}><option value="normal">普通</option><option value="high">高</option><option value="low">低</option></Select>
      <Button variant="primary" loading={add.isPending} disabled={!title.trim()}>添加任务</Button>
    </form>
    <div className="seg task-filters" role="group" aria-label="任务筛选">{(Object.keys(taskFilterLabels) as TaskFilter[]).map((key) => <button key={key} type="button" className={filter === key ? "on" : ""} onClick={() => setFilter(key)}>{taskFilterLabels[key]}<span className="n">{counts[key]}</span></button>)}</div>
    {isLoading ? <p className="muted">正在读取任务…</p> : visible.length ? <div className="checklist">{visible.map((task) => editingId === task.id
      ? <form className="checkrow editing" key={task.id} onSubmit={(event) => { event.preventDefault(); if (draftTitle.trim()) update.mutate(task); }}>
        <Input aria-label="任务标题" autoFocus value={draftTitle} onChange={(event) => setDraftTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setEditingId(null); }} />
        <Input aria-label="任务截止日期" type="date" value={draftDue} onChange={(event) => setDraftDue(event.target.value)} />
        <Select aria-label="任务优先级" value={draftPriority} onChange={(event) => setDraftPriority(event.target.value as Task["priority"])}><option value="normal">普通</option><option value="high">高</option><option value="low">低</option></Select>
        <Button size="icon" variant="ghost" title="保存" aria-label="保存任务" loading={update.isPending} disabled={!draftTitle.trim()}><Check size={12} /></Button>
        <Button size="icon" variant="ghost" title="取消" aria-label="取消编辑" onClick={() => setEditingId(null)}><X size={12} /></Button>
      </form>
      : <div className={`checkrow ${task.done ? "done" : ""}`} key={task.id} tabIndex={0} onContextMenu={(event) => openMenu(event, { kind: "task", project, task }, taskMenuItems(project, task))} onKeyDown={(event) => openMenu(event, { kind: "task", project, task }, taskMenuItems(project, task))}>
        <button className="box" onClick={() => toggle.mutate(task)} aria-label={`${task.done ? "重新打开" : "完成"} ${task.title}`}>{task.done && <Check size={10} />}</button>
        <button className="txt as-text" onClick={() => { setEditingId(task.id); setDraftTitle(task.title); setDraftDue(task.due); setDraftPriority(task.priority); }}>{task.title}</button>
        {task.due ? <span className={`due ${!task.done && task.due < today ? "danger" : ""}`}>{shortDate(task.due)}</span> : null}
        {task.priority !== "normal" && <Chip tone={task.priority === "high" ? "danger" : "neutral"}>{task.priority === "high" ? "高" : "低"}</Chip>}
        <Button size="icon" variant="ghost" title="编辑任务" aria-label={`编辑 ${task.title}`} onClick={() => { setEditingId(task.id); setDraftTitle(task.title); setDraftDue(task.due); setDraftPriority(task.priority); }}><Pencil size={11} /></Button>
        <Button size="icon" variant="danger" title="删除任务" aria-label={`删除 ${task.title}`} onClick={() => requestConfirm("删除任务", `“${task.title}”将从 tasks.md 中移除，其他行保持不变。`, () => remove.mutateAsync(task), true)}><Trash2 size={12} /></Button>
      </div>)}
    </div> : <EmptyState title={all.length ? "没有符合筛选的任务" : "还没有任务"} description={all.length ? "换一个筛选条件，或新建一项任务。" : "把下一步拆成可勾选的小任务。"} />}
  </section>;
}
