import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { Archive, ChevronDown, ChevronRight, CircleCheck, Copy, FileOutput, FolderOpen, Info, Layers, Plus, RotateCcw } from "lucide-react";
import { Button, Chip } from "@labkit/ui";
import { projectService, projectKeys } from "../../host/services/project";
import { indexService } from "../../host/services/index";
import { useContextMenuTrigger, type ContextMenuItem } from "../../components/ContextMenu";
import { useUIStore } from "../../host/store";
import { copyText } from "../../lib/clipboard";
import { isDesktop } from "../../host/services/ipc";
import { shortDate, statusLabel } from "../../lib/utils";
import { stageChildren } from "../../lib/stages";
import type { Project } from "../../lib/domain";
import { StageDialog } from "./StageDialog";

export function StagePanel({ project }: { project: Project }) {
  const queryClient = useQueryClient(), navigate = useNavigate();
  const toast = useUIStore((state) => state.toast), requestConfirm = useUIStore((state) => state.requestConfirm), openInspector = useUIStore((state) => state.openInspector);
  const openMenu = useContextMenuTrigger();
  const projects = useQuery({ queryKey: projectKeys.all, queryFn: () => projectService.list() });
  const [dialogParent, setDialogParent] = useState<Project | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const children = stageChildren(projects.data ?? [], project.id);
  const done = children.filter((child) => child.status === "done").length;
  const refresh = async () => { await queryClient.invalidateQueries(); };

  const toggleDone = useMutation({
    mutationFn: (stage: Project) => projectService.update(stage.id, { status: stage.status === "done" ? "active" : "done" }),
    onSuccess: async () => { await refresh(); toast("阶段状态已更新"); },
    onError: (error) => toast(`阶段状态未保存：${error instanceof Error ? error.message : String(error)}`),
  });
  const archive = useMutation({
    mutationFn: (stage: Project) => projectService.archive(stage.id, stage.status !== "archived"),
    onSuccess: async () => { await refresh(); toast("阶段归档状态已更新"); },
    onError: (error) => toast(`阶段归档未保存：${error instanceof Error ? error.message : String(error)}`),
  });

  const menuItems = (stage: Project): ContextMenuItem[] => [
    { id: "open", label: "打开阶段", icon: <FolderOpen size={14} aria-hidden />, run: () => navigate(`/project/${encodeURIComponent(stage.id)}`) },
    { id: "new-child", label: "新建子阶段", icon: <Plus size={14} aria-hidden />, run: () => setDialogParent(stage) },
    { id: "toggle", label: stage.status === "done" ? "重新打开阶段" : "标记为完成", icon: stage.status === "done" ? <RotateCcw size={14} aria-hidden /> : <CircleCheck size={14} aria-hidden />, run: () => toggleDone.mutateAsync(stage) },
    { id: "reveal", label: "在文件管理器中显示", icon: <FileOutput size={14} aria-hidden />, ...(!isDesktop ? { disabled: true, disabledReason: "浏览器预览不支持" } : {}), run: async () => { await indexService.reveal("self", `projects/${stage.folder}`); toast("已在文件管理器中显示阶段文件夹"); } },
    { id: "copy-path", label: "复制文件夹路径", icon: <Copy size={14} aria-hidden />, separatorBefore: true, run: () => copyText(`projects/${stage.folder}`, "阶段文件夹路径") },
    { id: "archive", label: stage.status === "archived" ? "取消归档" : "归档阶段", icon: <Archive size={14} aria-hidden />, separatorBefore: true, run: () => requestConfirm(stage.status === "archived" ? "取消归档阶段" : "归档阶段", "阶段与其中的记录、任务、文件都会保留，可随时恢复。", () => archive.mutateAsync(stage)) },
    { id: "properties", label: "属性", icon: <Info size={14} aria-hidden />, run: () => openInspector({ title: "阶段属性", values: [["ID", stage.id], ["父级", stage.parent], ["目录", `projects/${stage.folder}`], ["状态", statusLabel[stage.status]], ["负责人", stage.owner], ["开始", stage.start], ["结束", stage.end]], note: "阶段是独立子课题，存放在父课题的 stages 目录下。" }) },
  ];

  const toggleCollapsed = (id: string) => setCollapsed((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return <section className="sect">
    <div className="sect-h">阶段 <span className="n">{children.length}</span>{children.length > 0 && <span className="stage-summary">{done} / {children.length} 完成</span>}<button className="more" onClick={() => setDialogParent(project)}><Plus size={12} />新建阶段</button></div>
    {project.hierarchyWarning && <div className="conflict-card" role="status"><h3>阶段层级提示</h3><p>{project.hierarchyWarning}</p></div>}
    {children.length ? <div className="stage-tree" role="tree" aria-label={`${project.title} 的阶段`}>{children.map((child) => <StageNode key={child.id} stage={child} all={projects.data ?? []} depth={0} collapsed={collapsed} onToggleCollapsed={toggleCollapsed} onOpen={(stage) => navigate(`/project/${encodeURIComponent(stage.id)}`)} onAddChild={setDialogParent} onMenu={(event, stage) => openMenu(event, { kind: "project", project: stage }, menuItems(stage))} onToggleDone={(stage) => toggleDone.mutate(stage)} />)}</div>
      : <div className="stage-empty"><Layers size={16} /><div><strong>还没有阶段</strong><p>把课题拆成可交付的小阶段；每个阶段都有自己的文件夹、任务与记录。</p></div><Button size="small" onClick={() => setDialogParent(project)}>新建第一个阶段</Button></div>}
    {dialogParent && <StageDialog parent={dialogParent} onClose={() => setDialogParent(null)} />}
  </section>;
}

function StageNode({ stage, all, depth, collapsed, onToggleCollapsed, onOpen, onAddChild, onMenu, onToggleDone }: {
  stage: Project;
  all: Project[];
  depth: number;
  collapsed: Set<string>;
  onToggleCollapsed: (id: string) => void;
  onOpen: (stage: Project) => void;
  onAddChild: (stage: Project) => void;
  onMenu: (event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>, stage: Project) => void;
  onToggleDone: (stage: Project) => void;
}) {
  const children = stageChildren(all, stage.id);
  const expanded = !collapsed.has(stage.id);
  const next = [...stage.milestones].filter((item) => item.status !== "done").sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"))[0];
  return <div role="treeitem" aria-expanded={children.length ? expanded : undefined} aria-selected={false}>
    <div className="stage-row" style={{ paddingLeft: 8 + depth * 16 }} tabIndex={0} onContextMenu={(event) => onMenu(event, stage)} onKeyDown={(event) => { if (event.key === "Enter") onOpen(stage); else onMenu(event, stage); }}>
      <button className="stage-expand" aria-label={expanded ? "收起子阶段" : "展开子阶段"} disabled={!children.length} onClick={() => onToggleCollapsed(stage.id)}>{children.length ? expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : <span className="stage-bullet" />}</button>
      <button className={`stage-check ${stage.status === "done" ? "done" : ""}`} aria-label={stage.status === "done" ? "重新打开阶段" : "标记阶段完成"} onClick={() => onToggleDone(stage)}>{stage.status === "done" ? <CircleCheck size={15} /> : <span />}</button>
      <button className="stage-title" onClick={() => onOpen(stage)}>{stage.title}</button>
      {stage.status === "archived" && <Chip>已归档</Chip>}
      <span className="stage-progress" title={`进度 ${stage.progressValue}%`}><i style={{ width: `${stage.progressValue}%` }} /></span>
      <span className="stage-pct">{stage.progressValue}%</span>
      <span className="stage-meta">{stage.openTaskCount} 待办</span>
      {next && <span className="stage-meta stage-next">下一里程碑 {shortDate(next.date)}</span>}
      {children.length > 0 && <span className="stage-meta">{children.length} 子阶段</span>}
      <button className="stage-add" aria-label={`在 ${stage.title} 下新建子阶段`} title="新建子阶段" onClick={() => onAddChild(stage)}><Plus size={13} /></button>
    </div>
    {children.length > 0 && expanded && <div role="group">{children.map((child) => <StageNode key={child.id} stage={child} all={all} depth={depth + 1} collapsed={collapsed} onToggleCollapsed={onToggleCollapsed} onOpen={onOpen} onAddChild={onAddChild} onMenu={onMenu} onToggleDone={onToggleDone} />)}</div>}
  </div>;
}
