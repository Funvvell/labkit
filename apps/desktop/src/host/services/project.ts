import { format } from "date-fns";
import { pinyin } from "pinyin-pro";
import { appendStatusUpdate, parseProject, patchProject } from "@labkit/vault-format";
import type { StatusHealth } from "@labkit/vault-format";
import type { Project } from "../../lib/domain";
import { builtinTemplates } from "../../lib/projectTemplates";
import { projectColors } from "../../lib/utils";
import { ids, markdownFile, parseProjectDocument, parseTasksDocument, patchProjectSource, removeSection, replaceSection } from "./format";
import { templateService } from "./template";
import type { TemplateContent } from "./template";
import { vaultService } from "./vault";

export const projectKeys = { all: ["projects"] as const, top: ["projects", "top"] as const, detail: (id: string) => ["projects", id] as const };
const slug = (title: string) => pinyin(title, { toneType: "none", type: "array" }).join("-").replace(/[^a-zA-Z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "project";
const defaultSections = builtinTemplates[0]!.sections;

interface CreateFields {
  id: string;
  title: string;
  slug: string;
  status: Project["status"];
  kind: Project["kind"];
  parent: string;
  stage: string;
  owner: string;
  created: string;
  start: string;
  end: string;
}

/** Templates contain illustrative checklists; a new project always starts unchecked. */
function resetCheckboxes(text: string): string {
  return text.replace(/^([ \t]{0,3}[-*][ \t]+\[)[xX](\])/gm, "$1 $2");
}

function taskLines(source: string | undefined, fallback: readonly string[]): string[] {
  const lines: string[] = [];
  for (const line of (source ?? "").split(/\r\n|\n|\r/)) {
    const match = /^[ \t]{0,3}[-*+][ \t]+\[[ xX]\][ \t]+(.*)$/.exec(line);
    if (!match) continue;
    const title = (match[1] ?? "").replace(/[ \t]+\^[A-Za-z0-9_]+[ \t]*$/, "").trim();
    if (title) lines.push(`- [ ] ${title} ^${ids.task()}`);
  }
  if (!lines.length) {
    for (const title of fallback) if (title.trim()) lines.push(`- [ ] ${title.trim()} ^${ids.task()}`);
  }
  return lines;
}

function instantiateBuiltin(template: TemplateContent | undefined, fields: CreateFields, aim?: string): string {
  const sections = template?.sections?.length ? template.sections : defaultSections;
  const milestones = template?.milestones ?? [];
  const parts = [`# ${fields.title}`];
  for (const section of sections) {
    const body = section.heading === "目标" && aim?.trim() ? aim.trim() : section.body.trim();
    parts.push(`## ${section.heading}\n${body}`);
  }
  parts.push(milestones.length ? `## 里程碑\n${milestones.map((item) => `- [ ] ${item}`).join("\n")}` : "## 里程碑");
  return markdownFile("project", {
    id: fields.id,
    title: fields.title,
    slug: fields.slug,
    status: fields.status,
    kind: fields.kind,
    parent: fields.parent,
    stage: template?.stage || fields.stage,
    owner: fields.owner,
    created: fields.created,
    updated: fields.created,
    start: fields.start,
    end: fields.end,
    progress: null,
    tags: [],
    roots: [],
  }, parts.join("\n\n"));
}

function instantiateSource(source: string, fields: CreateFields, aim?: string): string {
  let text = removeSection(removeSection(resetCheckboxes(source), "状态更新"), "结题复盘");
  const parsed = parseProject(text);
  text = patchProject(parsed, {
    id: fields.id,
    title: fields.title,
    slug: fields.slug,
    status: fields.status,
    kind: fields.kind,
    parent: fields.parent,
    stage: parsed.data.stage || fields.stage,
    owner: fields.owner || parsed.data.owner,
    created: fields.created,
    updated: fields.created,
    start: fields.start,
    end: fields.end,
    progress: null,
    tags: [],
    roots: [],
  });
  if (aim?.trim()) text = replaceSection(text, "目标", aim.trim());
  return text;
}

const MAX_STAGE_DEPTH = 8;

export class ProjectService {
  async list(): Promise<Project[]> {
    const info = await vaultService.info(); if (!info) return [];
    const entries = await vaultService.listDir(`${info.root}/projects`).catch(() => []);
    const projects: Project[] = [], errors: string[] = [];
    const scan = async (folder: string, depth: number) => {
      if (depth > MAX_STAGE_DEPTH) {
        errors.push(`${folder}: 阶段层级超过 ${MAX_STAGE_DEPTH} 层，已跳过`);
        return;
      }
      const dir = `${info.root}/projects/${folder}`;
      let project: Project;
      try {
        const [file] = await vaultService.readBatch([`${dir}/project.md`]);
        project = parseProjectDocument(file.text, folder, `${dir}/project.md`).project;
        let openTaskCount = 0, recordCount = 0;
        try {
          const tasksPath = `${dir}/tasks.md`;
          const [tasksFile] = await vaultService.readBatch([tasksPath]);
          openTaskCount = parseTasksDocument(tasksFile.text, tasksPath, project.id).tasks.filter((task) => !task.done).length;
        } catch { /* absent tasks file is valid */ }
        try {
          recordCount = (await vaultService.listDir(`${dir}/records`)).filter((item) => !item.isDir && item.name.endsWith(".md")).length;
        } catch { /* absent records directory is valid */ }
        projects.push({ ...project, sha256: file.sha256, recordCount, openTaskCount, color: projectColors[projects.length % projectColors.length], childIds: [], stageCount: 0, stageDone: 0, stageProgress: null });
      } catch (error) {
        errors.push(`${folder}: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
      const stages = await vaultService.listDir(`${dir}/stages`).catch(() => []);
      for (const stage of stages.filter((entry) => entry.isDir)) {
        await scan(`${folder}/stages/${stage.name}`, depth + 1);
      }
    };
    await Promise.all(entries.filter((entry) => entry.isDir).map((entry) => scan(entry.name, 0)));
    const duplicates = new Map<string, string[]>();
    for (const project of projects) {
      const paths = duplicates.get(project.id) ?? [];
      paths.push(project.path);
      duplicates.set(project.id, paths);
    }
    const repeated = [...duplicates].filter(([, paths]) => paths.length > 1).map(([id, paths]) => `${id} (${paths.join("、")})`);
    if (repeated.length) throw new Error(`课题 ID 重复，已拒绝加载：${repeated.join("；")}`);
    if (!projects.length && errors.length) throw new Error(errors.join("\n"));

    const byId = new Map(projects.map((project) => [project.id, project]));
    for (const project of projects) {
      if (project.kind !== "stage") { project.parent = ""; continue; }
      if (!project.parent) { project.hierarchyWarning = "阶段缺少父课题，已按顶层显示"; continue; }
      const seen = new Set([project.id]);
      let cursor = project.parent;
      while (cursor) {
        if (seen.has(cursor)) { project.parent = ""; project.hierarchyWarning = "阶段层级存在循环，已按顶层显示"; break; }
        seen.add(cursor);
        const parent = byId.get(cursor);
        if (!parent) { project.parent = ""; project.hierarchyWarning = "父课题不存在，已按顶层显示"; break; }
        cursor = parent.parent;
      }
    }

    const depthOf = (project: Project) => {
      let depth = 0, cursor: Project | undefined = project;
      const seen = new Set<string>();
      while (cursor?.parent && !seen.has(cursor.id)) { seen.add(cursor.id); depth += 1; cursor = byId.get(cursor.parent); }
      return depth;
    };
    const deepestFirst = [...projects].sort((a, b) => depthOf(b) - depthOf(a));
    for (const project of deepestFirst) {
      const children = projects
        .filter((candidate) => candidate.parent === project.id)
        .sort((a, b) => (a.created || "").localeCompare(b.created || "") || a.title.localeCompare(b.title));
      project.childIds = children.map((child) => child.id);
      project.stageCount = children.length;
      project.stageDone = children.filter((child) => child.status === "done").length;
      project.stageProgress = children.length ? Math.round(children.reduce((sum, child) => sum + child.progressValue, 0) / children.length) : null;
      project.progressAuto = project.progress === null;
      project.progressValue = project.progress ?? project.stageProgress ?? project.autoProgress;
    }
    return projects.sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
  }
  /** Top-level list for boards, sidebars and the command palette; orphan/cyclic stages stay visible. */
  async listTopLevel() {
    return (await this.list()).filter((project) => project.kind !== "stage" || Boolean(project.hierarchyWarning));
  }
  async get(id: string) { const projects = await this.list(); const project = projects.find((item) => item.id === id); if (!project) throw Object.assign(new Error("课题不存在或已移除"), { code: "NOT_FOUND" }); return project; }
  async create(input: { title: string; owner?: string; aim?: string; status?: Project["status"]; start?: string; end?: string; templateId?: string; kind?: Project["kind"]; parentId?: string; scaffold?: boolean }) {
    const info = await vaultService.info(); if (!info) throw new Error("请先打开资料库");
    const id = ids.project(), date = format(new Date(), "yyyy-MM-dd"), title = input.title.trim();
    if (!title) throw new Error("请输入课题名称");
    const kind = input.kind ?? "project";
    const all = await this.list();
    const parent = input.parentId ? all.find((item) => item.id === input.parentId) : undefined;
    if (kind === "stage") {
      if (!parent) throw new Error("新建阶段需要有效的父课题或父阶段");
      const seen = new Set<string>([parent.id]);
      let cursor: Project | undefined = parent, depth = 1;
      while (cursor?.parent && !seen.has(cursor.parent)) {
        seen.add(cursor.parent);
        depth += 1;
        cursor = all.find((item) => item.id === cursor?.parent);
      }
      if (depth > MAX_STAGE_DEPTH) throw new Error(`阶段层级最多 ${MAX_STAGE_DEPTH} 层`);
    }
    let template: TemplateContent | undefined;
    if (input.templateId) {
      try {
        template = await templateService.read(input.templateId);
      } catch (error) {
        throw new Error(`模板不存在或已被移除：${error instanceof Error ? error.message : String(error)}`);
      }
      if (!template) throw new Error("模板不存在或已被移除");
    }
    const folder = `${parent ? `${parent.folder}/stages/` : ""}${date}-${slug(title)}-${id.slice(2, 8)}`;
    const fields: CreateFields = { id, title, slug: slug(title), status: input.status ?? "planning", kind, parent: parent?.id ?? "", stage: parent?.stage || "研究", owner: input.owner?.trim() ?? "", created: date, start: input.start ?? date, end: input.end ?? "" };
    const projectText = template?.projectSource ? instantiateSource(template.projectSource, fields, input.aim) : instantiateBuiltin(template, fields, input.aim);
    const tasksText = markdownFile("tasks", { project: id }, `# 任务\n\n${taskLines(template?.tasksSource, template?.tasks ?? []).join("\n")}`);
    const dirs = input.scaffold === false ? [] : ["data", "outputs", "records", "stages"];
    await vaultService.createBundle(`${info.root}/projects/${folder}`, [{ path: "project.md", text: projectText }, { path: "tasks.md", text: tasksText }], dirs);
    return this.get(id);
  }
  async createStage(parentId: string, input: { title: string; owner?: string; aim?: string; status?: Project["status"]; start?: string; end?: string; templateId?: string; scaffold?: boolean }) {
    return this.create({ ...input, kind: "stage", parentId });
  }
  /** Copy structure only: no records, data, outputs, history or status updates. */
  async duplicate(id: string) {
    const source = await this.get(id), info = await vaultService.info();
    if (!info) throw new Error("请先打开资料库");
    const file = await vaultService.read(source.path);
    const tasksFile = await vaultService.read(`${info.root}/projects/${source.folder}/tasks.md`).catch(() => null);
    const newId = ids.project(), date = format(new Date(), "yyyy-MM-dd"), title = `${source.title} 副本`;
    const folder = `${date}-${slug(title)}-${newId.slice(2, 8)}`;
    let projectText = removeSection(removeSection(file.text, "状态更新"), "结题复盘");
    projectText = resetCheckboxes(projectText);
    const parsed = parseProject(projectText);
    projectText = patchProject(parsed, { id: newId, title, slug: slug(title), status: "planning", kind: "project", parent: "", created: date, updated: date, start: date, end: "", progress: null, roots: [] });
    const tasksText = markdownFile("tasks", { project: newId }, `# 任务\n\n${taskLines(tasksFile?.text, []).join("\n")}`);
    await vaultService.createBundle(`${info.root}/projects/${folder}`, [{ path: "project.md", text: projectText }, { path: "tasks.md", text: tasksText }]);
    return this.get(newId);
  }
  async update(id: string, changes: Partial<Pick<Project, "title" | "owner" | "status" | "stage" | "start" | "end" | "progress" | "aim" | "tags" | "roots">> | Record<string, unknown>) {
    const project = await this.get(id), file = await vaultService.read(project.path);
    const next = patchProjectSource(file.text, project.folder, project.path, { ...changes, updated: format(new Date(), "yyyy-MM-dd") });
    const saved = await vaultService.write(project.path, next, file.sha256);
    return saved;
  }
  saveRaw(path: string, folder: string, value: string, baseSha256: string) {
    if (!value.trim()) throw new Error("文档不能为空");
    // Parsing before any write prevents malformed Markdown from replacing a valid source.
    parseProjectDocument(value, folder, path);
    return vaultService.write(path, value, baseSha256);
  }
  async addStatusUpdate(id: string, input: { health: StatusHealth; body: string; date?: string }) {
    const project = await this.get(id), file = await vaultService.read(project.path);
    const date = input.date?.trim() || format(new Date(), "yyyy-MM-dd");
    let next = appendStatusUpdate(file.text, { date, health: input.health, body: input.body });
    next = patchProjectSource(next, project.folder, project.path, { updated: format(new Date(), "yyyy-MM-dd") });
    parseProjectDocument(next, project.folder, project.path);
    return vaultService.write(project.path, next, file.sha256);
  }
  async closeOut(id: string, input: { conclusion: string; outputs: string; remaining: string; lessons: string }, archive = false) {
    const project = await this.get(id), file = await vaultService.read(project.path);
    const sections: string[] = [];
    const push = (heading: string, value: string) => {
      if (value.trim()) sections.push(`### ${heading}\n${value.trim()}`);
    };
    push("结论", input.conclusion);
    push("主要产出", input.outputs);
    push("未完成与遗留", input.remaining);
    push("经验与改进", input.lessons);
    if (!sections.length) throw new Error("请至少填写一项结题复盘");
    let next = replaceSection(file.text, "结题复盘", sections.join("\n\n"));
    next = patchProjectSource(next, project.folder, project.path, { status: archive ? "archived" : "done" });
    parseProjectDocument(next, project.folder, project.path);
    return vaultService.write(project.path, next, file.sha256);
  }
  async archive(id: string, archived: boolean) { return this.update(id, { status: archived ? "archived" : "planning" }); }
}
export const projectService = new ProjectService();
