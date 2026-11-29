import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { AlertTriangle, CalendarDays, Check, ChevronRight, Filter, LayoutGrid, List, Plus, Waypoints } from "lucide-react";
import { Button, Chip, EmptyState, ErrorState, LoadingState, Select } from "@labkit/ui";
import { projectService, projectKeys } from "../../host/services/project";
import { taskService } from "../../host/services/task";
import { projectMenuItems, taskMenuItems } from "../../host/contextMenuActions";
import { useContextMenuTrigger } from "../../components/ContextMenu";
import { useUIStore } from "../../host/store";
import { daysSinceReport, relativeTime, shortDate, statusLabel, thisWeek } from "../../lib/utils";
import { HealthChip, PortfolioSummary, ProjectBoard, ProjectRoadmap } from "./ProjectViews";
import type { ProjectView } from "./ProjectViews";
import type { Project, ProjectStatus, Task } from "../../lib/domain";

interface TodayTask { project: Project; task: Task; }
const staleDays = 10;
export function ProjectsPage() {
  const [params, setParams] = useSearchParams(), [status, setStatus] = useState("all"), [owner, setOwner] = useState("all"), [health, setHealth] = useState("all"), [filtersOpen, setFiltersOpen] = useState(false);
  const queryClient = useQueryClient(), newItem = useUIStore((state) => state.openOverlay), toast = useUIStore((state) => state.toast);
  const projects = useQuery({ queryKey: projectKeys.top, queryFn: () => projectService.listTopLevel() });
  const today = useQuery({ queryKey: ["today-tasks"], queryFn: async (): Promise<TodayTask[]> => { const items = await projectService.list(); const groups = await Promise.all(items.filter((p) => p.status !== "archived").map((p) => taskService.list(p.id))); return groups.flatMap((group, index) => group.tasks.filter((task) => !task.done).slice(0, 2).map((task) => ({ project: items.filter((p) => p.status !== "archived")[index], task }))); } });
  const toggle = useMutation({ mutationFn: (item: TodayTask) => taskService.toggle(item.project.id, item.task), onMutate: async (item) => { await queryClient.cancelQueries({ queryKey: ["today-tasks"] }); const previous = queryClient.getQueryData<TodayTask[]>(["today-tasks"]); queryClient.setQueryData<TodayTask[]>(["today-tasks"], (rows) => rows?.map((row) => row.task.id === item.task.id ? { ...row, task: { ...row.task, done: !row.task.done } } : row)); return { previous }; }, onError: (error, _item, context) => { queryClient.setQueryData(["today-tasks"], context?.previous); useUIStore.getState().toast(`任务状态未保存：${error instanceof Error ? error.message : "未知错误"}`); }, onSettled: () => queryClient.invalidateQueries({ queryKey: ["today-tasks"] }) });
  const move = useMutation({
    mutationFn: ({ id, status: next }: { id: string; status: ProjectStatus }) => projectService.update(id, { status: next }),
    onMutate: async ({ id, status: next }) => {
      await queryClient.cancelQueries({ queryKey: projectKeys.top });
      const previous = queryClient.getQueryData<Project[]>(projectKeys.top);
      queryClient.setQueryData<Project[]>(projectKeys.top, (rows) => rows?.map((project) => project.id === id ? { ...project, status: next } : project));
      return { previous };
    },
    onError: (error, _variables, context) => { queryClient.setQueryData(projectKeys.top, context?.previous); toast(`状态未保存：${error.message}`); },
    onSettled: () => queryClient.invalidateQueries({ queryKey: projectKeys.top }),
  });
  const archived = params.get("filter") === "archived", isToday = params.get("view") === "today";
  const view = ((params.get("view") ?? "list") as ProjectView);
  const owners = [...new Set((projects.data ?? []).map((p) => p.owner).filter(Boolean))];
  const visible = useMemo(() => (projects.data ?? []).filter((p) => archived ? p.status === "archived" : p.status !== "archived").filter((p) => status === "all" || p.status === status).filter((p) => owner === "all" || p.owner === owner).filter((p) => {
    if (health === "all") return true;
    if (health === "stale") return p.status === "active" && (daysSinceReport(p) ?? 0) > staleDays;
    return p.health === health;
  }), [archived, health, owner, projects.data, status]);
  const setView = (next: ProjectView) => {
    const updated = new URLSearchParams(params);
    if (next === "list") updated.delete("view"); else updated.set("view", next);
    setParams(updated);
  };
  if (projects.isLoading) return <main className="main"><div className="page"><LoadingState rows={5} /></div></main>;
  if (projects.isError) return <main className="main"><div className="page"><ErrorState message={projects.error.message} onRetry={() => void projects.refetch()} /></div></main>;
  if (isToday) return <TodayView tasks={today.data ?? []} loading={today.isLoading} error={today.error} onToggle={(item) => toggle.mutate(item)} onNew={() => newItem("new", "task")} />;
  const activeCount = (projects.data ?? []).filter((p) => p.status === "active").length;
  return <main className="main"><div className="page">
    <div className="page-head"><div className="page-head-l"><h1 className="page-title">课题</h1><div className="page-sub">{activeCount} 个进行中 · 本周 {(projects.data ?? []).filter((p) => p.milestones.some((m) => thisWeek(m.date))).length} 个节点</div></div><div className="page-actions"><Button variant="ghost" onClick={() => setFiltersOpen(!filtersOpen)}><Filter size={13} />筛选</Button><Button variant="primary" onClick={() => newItem("new", "project")}><Plus size={13} />新建课题</Button></div></div>
    {filtersOpen && <div className="toolbar card" style={{ padding: 10 }}><Select aria-label="按状态筛选" value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">全部状态</option>{Object.entries(statusLabel).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select><Select aria-label="按负责人筛选" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="all">全部负责人</option>{owners.map((name) => <option key={name}>{name}</option>)}</Select><Select aria-label="按健康度筛选" value={health} onChange={(e) => setHealth(e.target.value)}><option value="all">全部健康度</option><option value="stale">需要更新（{staleDays} 天未汇报）</option><option value="at_risk">有风险</option><option value="off_track">受阻</option><option value="on_track">正常</option></Select><Button size="small" variant="ghost" onClick={() => { setStatus("all"); setOwner("all"); setHealth("all"); }}>清除</Button></div>}
    {!archived && <TodayBand tasks={today.data ?? []} loading={today.isLoading} onToggle={(item) => toggle.mutate(item)} onExpand={() => setParams({ view: "today" })} />}
    {!archived && <PortfolioSummary projects={(projects.data ?? []).filter((p) => p.status !== "archived")} />}
    <div className="viewtabs" role="tablist" aria-label="课题筛选"><button role="tab" aria-selected={!archived} className={`viewtab ${!archived ? "on" : ""}`} onClick={() => { const next = new URLSearchParams(params); next.delete("filter"); setParams(next); }}>全部 <span className="n">{(projects.data ?? []).filter((p) => p.status !== "archived").length}</span></button><button role="tab" aria-selected={archived} className={`viewtab ${archived ? "on" : ""}`} onClick={() => { const next = new URLSearchParams(params); next.set("filter", "archived"); next.delete("view"); setParams(next); }}>已归档 <span className="n">{(projects.data ?? []).filter((p) => p.status === "archived").length}</span></button><span className="tail">{!archived && <span className="seg viewswitch" role="group" aria-label="课题视图"><button type="button" className={view === "list" ? "on" : ""} onClick={() => setView("list")}><List size={11} />列表</button><button type="button" className={view === "board" ? "on" : ""} onClick={() => setView("board")}><LayoutGrid size={11} />看板</button><button type="button" className={view === "roadmap" ? "on" : ""} onClick={() => setView("roadmap")}><Waypoints size={11} />路线图</button></span>}{view === "list" && <span className="tail-note">最近活动 ↓</span>}</span></div>
    {archived || view === "list" ? <div className="plist">{visible.length ? visible.map((project) => <ProjectRow key={project.id} project={project} />) : <EmptyState title={archived ? "还没有归档课题" : "还没有课题"} description="新建课题后，记录、任务、数据与产出都会挂在它下面。" action={<Button variant="primary" onClick={() => newItem("new", "project")}><Plus size={13} />新建课题</Button>} />}</div> : view === "board" ? <ProjectBoard projects={visible} onMove={(id, next) => move.mutate({ id, status: next })} pendingId={move.isPending ? move.variables?.id : undefined} /> : <ProjectRoadmap projects={visible} />}
    {!archived && <div className="overview-bottom"><section><div className="mini-sect-h"><AlertTriangle size={12} />待处理 <span className="n">{today.data?.length ?? 0}</span></div>{today.data?.slice(0, 3).map((item) => <button className="minirow" key={item.task.id} onClick={() => toggle.mutate(item)}><span className="status warn"><span className="dot" /></span><span className="grow">{item.task.title}</span><span className="meta">{shortDate(item.task.due)}</span></button>)}</section><section><div className="mini-sect-h"><CalendarDays size={12} />本周节点 <span className="n">{(projects.data ?? []).flatMap((p) => p.milestones).filter((m) => thisWeek(m.date)).length}</span></div>{(projects.data ?? []).flatMap((p) => p.milestones.map((m) => ({ ...m, project: p }))).filter((m) => thisWeek(m.date)).slice(0, 3).map((m) => <a className="minirow" key={`${m.project.id}-${m.id}`} href={`#/project/${m.project.id}`}><span className="grow">{m.name}</span><span className="meta">{shortDate(m.date)}</span></a>)}</section></div>}
  </div></main>;
}
function TodayBand({ tasks, loading, onToggle, onExpand }: { tasks: TodayTask[]; loading: boolean; onToggle: (item: TodayTask) => void; onExpand: () => void }) {
  const date = new Date();
  const openMenu = useContextMenuTrigger();
  return <div className="today-band"><div className="today-date"><CalendarDays size={13} />今天 · {date.getMonth() + 1} 月 {date.getDate()} 日</div><div className="today-tasks">{loading ? <span className="muted">读取任务…</span> : tasks.slice(0, 3).map((item) => <button className="today-task" key={item.task.id} onClick={() => onToggle(item)} onContextMenu={(event) => openMenu(event, { kind: "task", project: item.project, task: item.task }, taskMenuItems(item.project, item.task))} onKeyDown={(event) => openMenu(event, { kind: "task", project: item.project, task: item.task }, taskMenuItems(item.project, item.task))} title={`完成任务：${item.task.title}`}><span className="box">{item.task.done && <Check size={9} />}</span><span>{item.task.title}</span><span className="who">{item.project.title}</span></button>)}</div><button className="today-more" onClick={onExpand}>展开今日 →</button></div>;
}
function ProjectRow({ project }: { project: Project }) {
  const openMenu = useContextMenuTrigger();
  const next = project.milestones.find((m) => m.status !== "done");
  const stale = project.status === "active" && (daysSinceReport(project) ?? 0) > staleDays;
  const menu = () => projectMenuItems(project);
  const retro = project.status === "archived" && project.retrospective ? project.retrospective.split("\n").map((line) => line.replace(/^#+\s*/, "").trim()).filter((line) => line && !["结论", "主要产出", "未完成与遗留", "经验与改进"].includes(line)).join(" · ").slice(0, 96) : "";
  return <a className={`prow ${project.status === "archived" ? "archived" : ""}`} href={`#/project/${project.id}`} onContextMenu={(event) => openMenu(event, { kind: "project", project }, menu())} onKeyDown={(event) => openMenu(event, { kind: "project", project }, menu())} style={{ "--project-color": project.color } as React.CSSProperties}><div className="prow-main"><div className="prow-title"><h3>{project.title}</h3><Chip tone={project.status === "active" ? "accent" : project.status === "paused" ? "warn" : "neutral"}>{statusLabel[project.status] ?? project.status}</Chip><HealthChip project={project} />{stale && <Chip tone="warn">待更新</Chip>}<span className="prow-code">{project.id.toUpperCase()}</span></div><div className="prow-desc">{project.aim}</div>{retro && <div className="prow-retro">复盘：{retro}{retro.length >= 96 ? "…" : ""}</div>}<div className="prow-meta"><span>负责人 {project.owner || "未设"}</span><span>{project.start || "未设日期"}{project.end ? ` → ${project.end}` : ""}</span>{project.healthUpdated && <span>状态更新于 {shortDate(project.healthUpdated)}</span>}</div></div><div className="prow-progress"><div className="bar"><i style={{ width: `${project.progressValue}%` }} /></div><div className="num"><span>{project.progressValue}% · {project.progressAuto ? "按里程碑" : "手动"}</span><span>{project.openTaskCount} 项待办</span></div></div><div className="prow-next"><div className="k">下一个节点</div><div className="v">{next ? <><span className={`date ${next.status === "overdue" ? "danger" : ""}`}>{shortDate(next.date)}</span>{next.name}</> : "未设节点"}</div></div><div className="prow-stats"><div className="cnt">{relativeTime(project.updated)}<br />最近活动</div><span className="avatar">{project.owner.slice(0, 1) || "—"}</span></div><ChevronRight size={14} className="muted" /></a>;
}
function TodayView({ tasks, loading, error, onToggle, onNew }: { tasks: TodayTask[]; loading: boolean; error: Error | null; onToggle: (item: TodayTask) => void; onNew: () => void }) {
  const openMenu = useContextMenuTrigger();
  return <main className="main"><div className="page"><div className="page-head"><div><h1 className="page-title">今日</h1><div className="page-sub">{new Date().toLocaleDateString("zh-CN", { dateStyle: "full" })} · {tasks.length} 项行动</div></div><div className="page-actions"><a className="btn btn-secondary" href="#/projects">返回课题总览</a><Button variant="primary" onClick={onNew}><Plus size={13} />记一笔</Button></div></div>{error ? <ErrorState message={error.message} /> : loading ? <LoadingState /> : tasks.length ? <section className="sect" style={{ marginTop: 8 }}><div className="sect-h">今天要推进 <span className="n">{tasks.length}</span></div>{tasks.map((item) => <div className="xrow" key={item.task.id} tabIndex={0} onContextMenu={(event) => openMenu(event, { kind: "task", project: item.project, task: item.task }, taskMenuItems(item.project, item.task))} onKeyDown={(event) => openMenu(event, { kind: "task", project: item.project, task: item.task }, taskMenuItems(item.project, item.task))}><button className="btn btn-icon btn-secondary" onClick={() => onToggle(item)} aria-label={`完成任务 ${item.task.title}`}><Check size={12} /></button><div className="xrow-main"><div className="xrow-name">{item.task.title}</div><div className="xrow-meta">{item.project.title} · {shortDate(item.task.due)}</div></div><a href={`#/project/${item.project.id}?tab=tasks`} className="btn btn-sm btn-ghost">打开</a></div>)}</section> : <EmptyState title="今天没有必须推进的事" description="可以去课题总览，或记一笔。" action={<Button variant="primary" onClick={onNew}><Plus size={13} />记一笔</Button>} />}</div></main>;
}
