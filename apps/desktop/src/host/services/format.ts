import { stringify } from "yaml";
import { parseProject, patchProject, parseRecord, patchRecord, parseTasks, applyTaskPatch, parseMilestones, parseStatusUpdates, sectionMarkdown, sectionText, newProjectId, newRecordId, newTaskId, newRootId } from "@labkit/vault-format";
import type { MarkdownPatch, ParsedDocument } from "@labkit/vault-format";
import type { Milestone, Project, RecordItem, Task } from "../../lib/domain";

const bodyOf = (source: string, ranges: ParsedDocument<unknown>["ranges"]) => source.slice(ranges.body.start, ranges.body.end);
export function localToday(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
export function replaceSection(source: string, heading: string, value: string): string {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(/(?<=\n)/);
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${heading}\\s*\\r?\\n?$`).test(line.trimEnd()));
  if (start < 0) return `${source.trimEnd()}${eol}${eol}## ${heading}${eol}${value.trim()}${eol}`;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index++) if (/^#{1,2}\s/.test(lines[index])) { end = index; break; }
  return [...lines.slice(0, start + 1), `${value.trim()}${eol}${eol}`, ...lines.slice(end)].join("");
}
/** Remove an exact level-2 section and the blank line that introduced it. */
export function removeSection(source: string, heading: string): string {
  const lines = source.split(/(?<=\n)/);
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${heading}\\s*\\r?\\n?$`).test(line.trimEnd()));
  if (start < 0) return source;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index++) if (/^#{1,2}\s/.test(lines[index])) { end = index; break; }
  const from = start > 0 && lines[start - 1]?.trim() === "" ? start - 1 : start;
  return [...lines.slice(0, from), ...lines.slice(end)].join("");
}
export function parseProjectDocument(source: string, folder: string, path: string): { parsed: ParsedDocument<import("@labkit/vault-format").ProjectData>; project: Project } {
  let parsed: ParsedDocument<import("@labkit/vault-format").ProjectData>;
  try { parsed = parseProject(source); } catch (error) { throw new Error(`无法解析 project.md：${error instanceof Error ? error.message : String(error)}`); }
  const body = bodyOf(source, parsed.ranges);
  const milestones = normalizeMilestones(parseMilestones(body));
  const statusUpdates = parseStatusUpdates(body);
  const done = milestones.filter((item) => item.status === "done").length;
  const autoProgress = milestones.length ? Math.round((done / milestones.length) * 100) : 0;
  const progressAuto = parsed.data.progress === null;
  const latest = statusUpdates[0];
  const project: Project = {
    ...parsed.data, folder, path,
    aim: sectionText(body, "目标") || sectionText(body, "Objective") || "还没有填写目标。",
    milestones,
    autoProgress,
    progressValue: parsed.data.progress ?? autoProgress,
    progressAuto,
    statusUpdates,
    health: latest?.health ?? null,
    healthUpdated: latest?.date ?? null,
    retrospective: sectionMarkdown(body, "结题复盘"),
    recordCount: 0, openTaskCount: 0, color: "#4F5BD5", sha256: "", childIds: [], stageCount: 0, stageDone: 0, stageProgress: null,
  };
  return { parsed, project };
}
export function patchProjectSource(source: string, _folder: string, _path: string, changes: Record<string, unknown>): string {
  const parsed = parseProject(source);
  const { aim, ...fields } = changes;
  let next = patchProject(parsed, fields);
  if (typeof aim === "string") next = replaceSection(next, "目标", aim);
  parseProject(next);
  return next;
}
export function parseRecordDocument(source: string, folder: string, path: string): { parsed: ParsedDocument<import("@labkit/vault-format").RecordData>; record: RecordItem } {
  let parsed: ParsedDocument<import("@labkit/vault-format").RecordData>;
  try { parsed = parseRecord(source); } catch (error) { throw new Error(`无法解析记录：${error instanceof Error ? error.message : String(error)}`); }
  const body = bodyOf(source, parsed.ranges).replace(/^\s*#\s+.*(?:\r?\n|$)/, "").trim();
  const record: RecordItem = { ...parsed.data, projectId: parsed.data.project, folder, path, body, sha256: "", excerpt: body.replace(/[#*`>]/g, "").trim().slice(0, 160) };
  return { parsed, record };
}
export function patchRecordSource(source: string, _folder: string, _path: string, changes: Record<string, unknown>): string {
  const parsed = parseRecord(source);
  const { body, ...fields } = changes;
  let next = patchRecord(parsed, fields);
  if (typeof body === "string") {
    const heading = parsed.ranges.heading;
    next = heading ? next.slice(0, heading.end) + `\n\n${body.trim()}\n` : `${next.trimEnd()}\n\n${body.trim()}\n`;
  }
  parseRecord(next);
  return next;
}
function normalizeMilestones(values: import("@labkit/vault-format").MilestoneItem[]): Milestone[] {
  const today = localToday();
  return values.map((item) => ({
    id: `m_${item.lineIndex}`,
    name: item.title,
    description: "",
    date: item.date,
    status: item.done ? "done" : item.date && item.date < today ? "overdue" : item.date === today ? "now" : "todo",
  }));
}
export interface ParsedTasks { path: string; projectId: string; tasks: Task[]; raw: string; parsed: ParsedDocument<import("@labkit/vault-format").TaskItem[]>; }
export function parseTasksDocument(source: string, path: string, projectId: string): ParsedTasks {
  let parsed: ParsedDocument<import("@labkit/vault-format").TaskItem[]>;
  try { parsed = parseTasks(source); } catch (error) { throw new Error(`无法解析 tasks.md：${error instanceof Error ? error.message : String(error)}`); }
  return { path, projectId, tasks: parsed.data.map((task, lineIndex) => ({ ...task, lineIndex })), raw: source, parsed };
}
export function applyTasksPatch(source: string, path: string, projectId: string, operation: string, task: Task): string {
  const parsed = parseTasksDocument(source, path, projectId).parsed;
  if (operation === "add") return applyTaskPatch(parsed, { add: [task] });
  if (operation === "delete") return applyTaskPatch(parsed, { remove: [task.id] });
  return applyTaskPatch(parsed, { upsert: [task] });
}
export function markdownFile(kind: "project" | "tasks" | "record", values: Record<string, unknown>, body: string): string {
  return `---\n${stringify({ labkit: kind, schema: 1, ...values }).trimEnd()}\n---\n\n${body.trim()}\n`;
}
export const ids = { project: newProjectId, record: newRecordId, task: newTaskId, root: newRootId };
export type { MarkdownPatch, ParsedDocument };
