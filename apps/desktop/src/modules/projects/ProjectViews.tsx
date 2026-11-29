import { useMemo, useState } from "react";
import { addDays, addMonths, differenceInCalendarDays, eachMonthOfInterval, endOfMonth, format, parseISO, startOfMonth, subMonths } from "date-fns";
import { AlertTriangle, ArrowRight, CalendarRange } from "lucide-react";
import { Chip, EmptyState, Select } from "@labkit/ui";
import { daysSinceReport, healthLabel, localDate, shortDate, statusLabel } from "../../lib/utils";
import type { Project, ProjectStatus } from "../../lib/domain";

export type ProjectView = "list" | "board" | "roadmap";

export const statusColumns: Array<{ id: ProjectStatus; label: string }> = [
  { id: "planning", label: "规划中" },
  { id: "active", label: "进行中" },
  { id: "paused", label: "已暂停" },
  { id: "done", label: "已完成" },
];

export interface TimelineWindow {
  start: Date;
  end: Date;
  days: number;
  months: Date[];
}

/** One month of lead-in and `months` months of runway, aligned to whole months. */
export function timelineWindow(now = new Date(), months = 6): TimelineWindow {
  const start = startOfMonth(subMonths(now, 1));
  const end = endOfMonth(addMonths(start, months));
  return { start, end, days: differenceInCalendarDays(end, start) + 1, months: eachMonthOfInterval({ start, end }) };
}

export function inferRange(project: Project, today = localDate()): { start: string; end: string } {
  const start = project.start || project.created || today;
  const nextMilestone = project.milestones
    .filter((item) => item.status !== "done" && item.date && item.date >= today)
    .map((item) => item.date)
    .sort()[0];
  let end = project.end || nextMilestone || format(addDays(parseISO(start), 30), "yyyy-MM-dd");
  if (end < start) end = format(addDays(parseISO(start), 30), "yyyy-MM-dd");
  return { start, end };
}

/** Percent offset of an ISO date inside the window, clamped to [0, 100]. */
export function positionPercent(date: string, timeline: Pick<TimelineWindow, "start" | "days">): number {
  const parsed = parseISO(date);
  if (Number.isNaN(parsed.getTime())) return 0;
  const offset = differenceInCalendarDays(parsed, timeline.start);
  return Math.max(0, Math.min(100, (offset / timeline.days) * 100));
}

export function spanPercent(start: string, end: string, timeline: Pick<TimelineWindow, "start" | "days">): { left: number; width: number } {
  const left = positionPercent(start, timeline);
  const right = positionPercent(format(addDays(parseISO(end), 1), "yyyy-MM-dd"), timeline);
  return { left, width: Math.max(1.2, right - left) };
}

const progressOf = (project: Project) => project.progressValue;

function HealthMark({ project }: { project: Project }) {
  if (!project.health) return <span className="board-health none" title="尚未写状态更新" />;
  return <span className={`board-health ${project.health}`} title={healthLabel[project.health]} />;
}

export function ProjectBoard({ projects, onMove, pendingId }: { projects: Project[]; onMove: (id: string, status: ProjectStatus) => void; pendingId?: string }) {
  const [dragId, setDragId] = useState<string | null>(null);
  return <div className="board" role="list" aria-label="课题看板">
    {statusColumns.map((column) => {
      const items = projects.filter((project) => project.status === column.id);
      return <section
        className={`board-col ${dragId ? "dragging" : ""}`}
        key={column.id}
        role="listitem"
        onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }}
        onDrop={(event) => {
          event.preventDefault();
          const id = event.dataTransfer.getData("text/project") || dragId;
          const current = projects.find((project) => project.id === id);
          if (id && current && current.status !== column.id) onMove(id, column.id);
          setDragId(null);
        }}
      >
        <header className="board-col-h"><span>{column.label}</span><span className="n">{items.length}</span></header>
        <div className="board-body">
          {items.map((project) => <article
            className={`board-card ${pendingId === project.id ? "pending" : ""}`}
            key={project.id}
            draggable
            onDragStart={(event) => { event.dataTransfer.setData("text/project", project.id); event.dataTransfer.effectAllowed = "move"; setDragId(project.id); }}
            onDragEnd={() => setDragId(null)}
            style={{ "--project-color": project.color } as React.CSSProperties}
          >
            <div className="board-card-h"><HealthMark project={project} /><a href={`#/project/${project.id}`}>{project.title}</a></div>
            <p className="board-aim">{project.aim}</p>
            <div className="bar"><i style={{ width: `${progressOf(project)}%` }} /></div>
            <div className="board-meta">
              <span>{progressOf(project)}%</span>
              <span>{project.openTaskCount} 项待办</span>
              <span>{project.owner || "未设负责人"}</span>
              {project.status === "active" && (daysSinceReport(project) ?? 0) > 10 && <span className="board-stale">待更新</span>}
            </div>
            <div className="board-foot">
              <span className="board-next">{(() => { const next = project.milestones.find((item) => item.status !== "done"); return next ? `${shortDate(next.date)} · ${next.name}` : "未设节点"; })()}</span>
              <Select aria-label={`移动 ${project.title}`} value={project.status} onChange={(event) => onMove(project.id, event.target.value as ProjectStatus)}>
                {statusColumns.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </Select>
            </div>
          </article>)}
          {!items.length && <div className="board-empty">{dragId ? "松手移动到这里" : "暂无课题"}</div>}
        </div>
      </section>;
    })}
  </div>;
}

export function ProjectRoadmap({ projects }: { projects: Project[] }) {
  const [months, setMonths] = useState(6);
  const timeline = useMemo(() => timelineWindow(new Date(), months), [months]);
  const today = localDate();
  const rows = projects.map((project) => {
    const range = inferRange(project, today);
    return { project, range, span: spanPercent(range.start, range.end, timeline) };
  });
  if (!projects.length) return <EmptyState title="还没有课题" description="新建课题后，这里会显示时间跨度与里程碑。" icon={<CalendarRange size={20} />} />;
  return <div className="roadmap">
    <div className="roadmap-tools">
      <span className="muted">课题时间窗 · 仅课题级，不做任务依赖</span>
      <div className="seg" role="group" aria-label="路线图时间范围">
        <button type="button" className={months === 6 ? "on" : ""} onClick={() => setMonths(6)}>6 个月</button>
        <button type="button" className={months === 12 ? "on" : ""} onClick={() => setMonths(12)}>12 个月</button>
      </div>
    </div>
    <div className="roadmap-scroll">
      <div className="roadmap-head" style={{ gridTemplateColumns: `180px repeat(${timeline.months.length}, minmax(64px, 1fr))` }}>
        <span className="roadmap-corner">课题</span>
        {timeline.months.map((month) => <span className="roadmap-month" key={month.toISOString()}>{format(month, "yyyy年M月")}</span>)}
      </div>
      <div className="roadmap-body">
        <div className="roadmap-today" style={{ left: `calc(180px + (100% - 180px) * ${positionPercent(today, timeline) / 100})` }} aria-hidden="true"><span>今天</span></div>
        {rows.map(({ project, range, span }) => <div className="roadmap-row" key={project.id} style={{ "--project-color": project.color } as React.CSSProperties}>
          <a className="roadmap-label" href={`#/project/${project.id}`}>
            <span className="roadmap-dot" />
            <span className="roadmap-name">{project.title}</span>
            <span className="roadmap-state">{statusLabel[project.status] ?? project.status}</span>
          </a>
          <div className="roadmap-track">
            <div className="roadmap-grid" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${timeline.months.length}, 1fr)` }}>{timeline.months.map((month) => <span key={month.toISOString()} />)}</div>
            <a
              className={`roadmap-bar ${project.end ? "" : "open-end"}`}
              href={`#/project/${project.id}`}
              style={{ left: `${span.left}%`, width: `${span.width}%` }}
              title={`${project.title} · ${range.start} → ${range.end}${project.end ? "" : "（结束日期未定）"}`}
            >
              <span>{progressOf(project)}%</span>
            </a>
            {project.milestones.filter((item) => item.date).map((milestone) => <a
              key={milestone.id}
              className={`roadmap-ms ${milestone.status}`}
              href={`#/project/${project.id}`}
              style={{ left: `${positionPercent(milestone.date, timeline)}%` }}
              title={`${milestone.name} · ${milestone.date}${milestone.status === "overdue" ? " · 已逾期" : ""}`}
              aria-label={`${milestone.name} ${milestone.date}`}
            >
              <span className="roadmap-ms-dot" />
            </a>)}
          </div>
        </div>)}
      </div>
    </div>
    <div className="roadmap-legend">
      <span><i className="legend-dot done" />已完成</span>
      <span><i className="legend-dot now" />今天/进行中</span>
      <span><i className="legend-dot overdue" />逾期</span>
      <span><i className="legend-line" />课题跨度（虚线为结束日期未定）</span>
    </div>
  </div>;
}

/** Summary strip used above list/board views. */
export function PortfolioSummary({ projects }: { projects: Project[] }) {
  const active = projects.filter((project) => project.status === "active");
  const risky = active.filter((project) => project.health === "at_risk" || project.health === "off_track");
  const overdue = projects.reduce((sum, project) => sum + project.milestones.filter((item) => item.status === "overdue").length, 0);
  return <div className="portfolio-strip">
    <span><strong>{active.length}</strong> 个进行中</span>
    <span className={risky.length ? "warn" : ""}><AlertTriangle size={12} />{risky.length} 个有风险</span>
    <span className={overdue ? "danger" : ""}>{overdue} 个逾期里程碑</span>
    <a className="portfolio-link" href="#/projects?view=roadmap">查看路线图 <ArrowRight size={11} /></a>
  </div>;
}

export function healthTone(project: Project): "neutral" | "ok" | "warn" | "danger" {
  if (project.health === "on_track") return "ok";
  if (project.health === "at_risk") return "warn";
  if (project.health === "off_track") return "danger";
  return "neutral";
}

export function HealthChip({ project }: { project: Project }) {
  if (!project.health) return null;
  return <Chip tone={healthTone(project)}>{healthLabel[project.health]}</Chip>;
}
