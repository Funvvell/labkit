import { format } from "date-fns";
import type { RecordItem, RecordKind } from "../../lib/domain";
import { ids, markdownFile, parseRecordDocument, patchRecordSource } from "./format";
import { projectService } from "./project";
import { vaultService } from "./vault";

export const recordKeys = { all: ["records"] as const, detail: (id: string) => ["records", id] as const, project: (id: string) => ["records", "project", id] as const };
export class RecordService {
  async list(): Promise<RecordItem[]> {
    const info = await vaultService.info(); if (!info) return [];
    const projects = await vaultService.listDir(`${info.root}/projects`).catch(() => []);
    const paths: Array<{ path: string; folder: string }> = [];
    for (const project of projects.filter((entry) => entry.isDir)) {
      const records = await vaultService.listDir(`${info.root}/projects/${project.name}/records`).catch(() => []);
      records.filter((entry) => !entry.isDir && entry.name.endsWith(".md")).forEach((entry) => paths.push({ path: entry.path, folder: project.name }));
    }
    if (!paths.length) return [];
    const files = await vaultService.readBatch(paths.map((item) => item.path));
    const records = files.map((file, index) => ({ ...parseRecordDocument(file.text, paths[index].folder, file.path).record, sha256: file.sha256 }));
    const duplicates = new Map<string, string[]>();
    for (const record of records) {
      const recordPaths = duplicates.get(record.id) ?? [];
      recordPaths.push(record.path);
      duplicates.set(record.id, recordPaths);
    }
    const repeated = [...duplicates].filter(([, recordPaths]) => recordPaths.length > 1).map(([id, recordPaths]) => `${id} (${recordPaths.join("、")})`);
    if (repeated.length) throw new Error(`记录 ID 重复，已拒绝加载：${repeated.join("；")}`);
    return records.sort((a, b) => b.date.localeCompare(a.date));
  }
  async get(id: string) { const items = await this.list(); const item = items.find((record) => record.id === id); if (!item) throw Object.assign(new Error("记录不存在或已移除"), { code: "NOT_FOUND" }); return item; }
  async create(input: { projectId: string; title: string; type?: RecordKind; body?: string; tags?: string[]; date?: string }) {
    const project = await projectService.get(input.projectId), info = await vaultService.info(); if (!info) throw new Error("请先打开资料库");
    const id = ids.record(), date = input.date ?? format(new Date(), "yyyy-MM-dd"), title = input.title.trim(); if (!title) throw new Error("请输入记录标题");
    const fileId = `${date}-${id.slice(2, 10)}.md`, path = `${info.root}/projects/${project.folder}/records/${fileId}`;
    const value = markdownFile("record", { id, project: project.id, type: input.type ?? "note", date, title, tags: input.tags ?? [], files: [] }, `# ${title}\n\n## 摘要\n${input.body?.trim() || "记录观察、结论与下一步。"}\n`);
    await vaultService.write(path, value, "new"); return this.get(id);
  }
  async update(id: string, changes: Partial<Pick<RecordItem, "title" | "type" | "date" | "tags" | "body">>) {
    const item = await this.get(id), file = await vaultService.read(item.path);
    const next = patchRecordSource(file.text, item.folder, item.path, changes);
    return vaultService.write(item.path, next, file.sha256);
  }
  saveRaw(path: string, folder: string, value: string, baseSha256: string) { parseRecordDocument(value, folder, path); return vaultService.write(path, value, baseSha256); }
  async trashRecord(record: RecordItem) {
    const file = await vaultService.read(record.path);
    const latest = parseRecordDocument(file.text, record.folder, file.path).record;
    if (latest.id !== record.id || latest.projectId !== record.projectId) {
      throw new Error("记录身份已变化（ID 或归属课题不匹配），已拒绝移入回收站");
    }
    return vaultService.trash(file.path);
  }
}
export const recordService = new RecordService();
