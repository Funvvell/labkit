import { FileText, FlaskConical, FolderKanban, ListTodo, Plus, Settings, Table2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { NavLink, useLocation } from "react-router";
import { projectService, projectKeys } from "../services/project";
import { recordService, recordKeys } from "../services/record";
import { useUIStore } from "../store";
import { useContextMenuTrigger } from "../../components/ContextMenu";
import { projectMenuItems } from "../contextMenuActions";
import { buildInfo } from "../../lib/buildInfo";

export function Sidebar() {
  const location = useLocation(), openOverlay = useUIStore((state) => state.openOverlay), setNewKind = useUIStore((state) => state.setNewKind), toggleSidebar = useUIStore((state) => state.toggleSidebar);
  const openMenu = useContextMenuTrigger();
  const projects = useQuery({ queryKey: projectKeys.top, queryFn: () => projectService.listTopLevel() });
  const records = useQuery({ queryKey: recordKeys.all, queryFn: () => recordService.list() });
  const pinned = (projects.data ?? []).filter((project) => project.status !== "archived").slice(0, 3);
  const openTasks = records.data?.filter((record) => record.type === "note").length ?? 0;
  const activeProject = location.pathname.startsWith("/project/") ? location.pathname.split("/")[2] : "";
  return <aside className="sidebar" aria-label="主导航">
    <button className="sb-workspace" onClick={() => { setNewKind("project"); openOverlay("new"); }} title="我的实验室"><span className="sb-ava">L</span><span className="sb-name">我的实验室</span><span className="sb-chevron muted">⌄</span></button>
    <div className="sb-newrow"><button className="sb-new" onClick={() => openOverlay("new")} title="新建（Ctrl N）"><Plus size={13} className="muted" /><span className="txt">新建</span><span className="kbd">Ctrl N</span></button><button className="sb-collapse" onClick={toggleSidebar} aria-label="收起侧栏">⌃</button></div>
    <div className="sb-scroll">
      <div className="sb-section"><div className="sb-label"><FolderKanban size={11} /><span className="t">课题</span><span className="n">{projects.data?.length ?? 0}</span></div>
        <NavLink className="sb-item" to="/projects" title="课题总览"><FolderKanban size={14} /><span className="txt">课题总览</span></NavLink>
        {pinned.map((project) => <NavLink key={project.id} className={`sb-item sb-sub ${activeProject === project.id ? "active" : ""}`} to={`/project/${project.id}`} title={project.title} onContextMenu={(event) => openMenu(event, { kind: "project", project }, projectMenuItems(project))} onKeyDown={(event) => openMenu(event, { kind: "project", project }, projectMenuItems(project))} style={{ "--project-color": project.color } as React.CSSProperties}><span className="dot" /><span className="txt">{project.title}</span></NavLink>)}
        <NavLink className="sb-item sb-sub" to="/projects" title="全部课题"><ListTodo size={12} /><span className="txt">全部课题 →</span></NavLink>
      </div>
      <div className="sb-section"><div className="sb-label"><FlaskConical size={11} /><span className="t">记录</span><span className="n">{records.data?.length ?? 0}</span></div><NavLink className="sb-item" to="/records/tasks" title="全部记录"><Table2 size={14} /><span className="txt">全部记录</span><span className="count">{openTasks}</span></NavLink></div>
      <div className="sb-section"><div className="sb-label"><FileText size={11} /><span className="t">文件</span></div><NavLink className="sb-item" to="/files" title="文件"><FileText size={14} /><span className="txt">索引与预览</span></NavLink></div>
    </div>
    <div className="sb-foot"><NavLink className="sb-item" to="/settings/general" title="设置"><Settings size={14} /><span className="txt">设置</span></NavLink><div className="sb-version"><span className="live" />{buildInfo.displayVersion} · 本地模式</div></div>
  </aside>;
}
