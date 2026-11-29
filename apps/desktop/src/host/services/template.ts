import { parseProject, sectionText } from "@labkit/vault-format";
import type { ProjectTemplate, ProjectTemplateSection } from "../../lib/projectTemplates";
import { builtinTemplates, findBuiltinTemplate } from "../../lib/projectTemplates";
import { vaultService } from "./vault";

export interface TemplateSummary {
  id: string;
  name: string;
  description: string;
  source: "builtin" | "vault";
  broken?: string;
}

export interface TemplateContent {
  projectSource?: string;
  tasksSource?: string;
  sections?: ProjectTemplateSection[];
  milestones?: string[];
  tasks?: string[];
  stage?: string;
}

const templateRoot = (root: string) => `${root}/templates/projects`;

export class TemplateService {
  async list(): Promise<TemplateSummary[]> {
    const builtins: TemplateSummary[] = builtinTemplates.map((template: ProjectTemplate) => ({
      id: template.id, name: template.name, description: template.description, source: "builtin",
    }));
    const info = await vaultService.info();
    if (!info) return builtins;
    const entries = await vaultService.listDir(templateRoot(info.root)).catch(() => []);
    const custom = await Promise.all(entries.filter((entry) => entry.isDir).map(async (entry): Promise<TemplateSummary> => {
      const id = `vault:${entry.name}`;
      try {
        const file = await vaultService.read(`${templateRoot(info.root)}/${entry.name}/project.md`);
        const parsed = parseProject(file.text);
        const body = file.text.slice(parsed.ranges.body.start, parsed.ranges.body.end);
        return { id, name: parsed.data.title, description: sectionText(body, "模板说明") || "资料库中的自定义模板", source: "vault" };
      } catch (error) {
        return { id, name: entry.name, description: "模板无法解析，创建时会被拒绝", source: "vault", broken: error instanceof Error ? error.message : String(error) };
      }
    }));
    return [...builtins, ...custom];
  }

  async read(id: string): Promise<TemplateContent | undefined> {
    const builtin = findBuiltinTemplate(id);
    if (builtin) return { sections: builtin.sections, milestones: builtin.milestones, tasks: builtin.tasks, stage: builtin.stage };
    if (!id.startsWith("vault:")) return undefined;
    const slug = id.slice("vault:".length);
    if (!slug || slug.includes("/") || slug.includes("\\")) throw new Error("模板标识无效");
    const info = await vaultService.info();
    if (!info) throw new Error("请先打开资料库");
    const project = await vaultService.read(`${templateRoot(info.root)}/${slug}/project.md`);
    parseProject(project.text);
    const tasks = await vaultService.read(`${templateRoot(info.root)}/${slug}/tasks.md`).catch(() => null);
    return { projectSource: project.text, tasksSource: tasks?.text };
  }
}

export const templateService = new TemplateService();
