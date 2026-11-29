import type { Project, RecordItem, Task } from "../lib/domain";
import { recordTypeLabel, shortDate, statusLabel } from "../lib/utils";
import type { InspectorData } from "./store";

export function projectInspector(project: Project): InspectorData {
  return {
    title: "课题属性",
    values: [
      ["ID", project.id],
      ["目录", project.folder],
      ["状态", statusLabel[project.status] ?? project.status],
      ["负责人", project.owner],
      ["开始", project.start],
      ["结束", project.end],
      ["标签", project.tags.join("、")],
      ["来源", "project.md"],
    ],
    note: "由 labkit.projects 提供。未知 frontmatter 与正文章节在保存时保留。",
  };
}

export function recordInspector(record: RecordItem): InspectorData {
  return {
    title: "记录属性",
    values: [
      ["ID", record.id],
      ["课题", record.projectId],
      ["类型", recordTypeLabel[record.type] ?? record.type],
      ["日期", record.date],
      ["标签", record.tags.join("、")],
      ["路径", record.path],
    ],
    note: "由 labkit.records 提供。正文与未知 frontmatter 原样保留。",
  };
}

export function taskInspector(project: Project, task: Task): InspectorData {
  return {
    title: "任务属性",
    values: [
      ["ID", task.id],
      ["课题", project.title],
      ["截止", shortDate(task.due)],
      ["优先级", task.priority],
      ["来源", "tasks.md"],
    ],
    note: "今日、课题页与这里指向同一份任务。",
  };
}
