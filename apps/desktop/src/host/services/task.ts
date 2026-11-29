import type { Task, TasksData } from "../../lib/domain";
import { applyTasksPatch, ids, markdownFile, parseTasksDocument } from "./format";
import { projectService } from "./project";
import { vaultService } from "./vault";

export const taskKeys = { project: (id: string) => ["tasks", id] as const };
export class TaskService {
  async list(projectId: string): Promise<TasksData> {
    const project = await projectService.get(projectId), info = await vaultService.info(); if (!info) throw new Error("尚未打开资料库");
    const path = `${info.root}/projects/${project.folder}/tasks.md`;
    let file;
    try { file = await vaultService.read(path); } catch { const raw = markdownFile("tasks", { project: projectId }, "# 任务\n"); await vaultService.write(path, raw, "new"); file = await vaultService.read(path); }
    return { ...parseTasksDocument(file.text, path, projectId), raw: file.text, sha256: file.sha256 };
  }
  private async mutate(projectId: string, operation: string, task?: Task) {
    const data = await this.list(projectId), nextTask = task ? { ...task, id: task.id || ids.task() } : undefined;
    const next = applyTasksPatch(data.raw, data.path, projectId, operation, nextTask as Task);
    await vaultService.write(data.path, next, data.sha256); return this.list(projectId);
  }
  add(projectId: string, title: string, due = "", priority: Task["priority"] = "normal") { return this.mutate(projectId, "add", { id: ids.task(), title: title.trim(), done: false, priority, due, lineIndex: -1 }); }
  toggle(projectId: string, task: Task) { return this.mutate(projectId, "update", { ...task, done: !task.done }); }
  update(projectId: string, task: Task) { return this.mutate(projectId, "update", task); }
  remove(projectId: string, task: Task) { return this.mutate(projectId, "delete", task); }
}
export const taskService = new TaskService();
