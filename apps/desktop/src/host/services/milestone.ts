import { parseMilestones, parseProject, sourceLines } from "@labkit/vault-format";
import type { Milestone } from "../../lib/domain";
import { parseProjectDocument } from "./format";
import { projectService } from "./project";
import { vaultService } from "./vault";

const HEADING = "里程碑";
const SECTION_HEADING_RE = /^[ \t]{0,3}##[ \t]+里程碑[ \t]*$/;
const SHALLOW_HEADING_RE = /^[ \t]{0,3}#{1,2}[ \t]+/;
const MILESTONE_RE = /^([ \t]{0,3}[-*][ \t]+\[)([ xX])(\][ \t]+)(?:(\d{4}-\d{2}-\d{2})[ \t]+)?(.*)$/;

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function milestoneLine(input: { title: string; date?: string; done?: boolean }): string {
  const title = input.title.trim().replace(/[\r\n]+/g, " ");
  if (!title) throw new Error("请填写里程碑标题");
  const date = (input.date ?? "").trim();
  if (date && !isCalendarDate(date)) throw new Error("里程碑日期格式应为 YYYY-MM-DD");
  return `- [${input.done ? "x" : " "}] ${date ? `${date} ` : ""}${title}`;
}

export interface MilestoneSection {
  headingIndex: number;
  endIndex: number;
  lastItemIndex: number;
}

export function findMilestoneSection(source: string): MilestoneSection {
  const lines = sourceLines(source);
  const headingIndex = lines.findIndex((line) => SECTION_HEADING_RE.test(line.text));
  if (headingIndex < 0) return { headingIndex: -1, endIndex: -1, lastItemIndex: -1 };
  let endIndex = lines.length;
  let lastItemIndex = -1;
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    const text = lines[index]!.text;
    if (SHALLOW_HEADING_RE.test(text)) { endIndex = index; break; }
    if (MILESTONE_RE.test(text)) lastItemIndex = index;
  }
  return { headingIndex, endIndex, lastItemIndex };
}

export class MilestoneService {
  private async load(projectId: string) {
    const project = await projectService.get(projectId);
    const file = await vaultService.read(project.path);
    return { project, file };
  }

  private async commit(project: { folder: string; path: string }, source: string, sha256: string) {
    parseProjectDocument(source, project.folder, project.path);
    return vaultService.write(project.path, source, sha256);
  }

  /** Append a milestone to `## 里程碑`, creating the section when absent. */
  async add(projectId: string, input: { title: string; date?: string }) {
    const { project, file } = await this.load(projectId);
    const line = milestoneLine(input);
    const eol = file.text.includes("\r\n") ? "\r\n" : "\n";
    const lines = sourceLines(file.text);
    const section = findMilestoneSection(file.text);
    let next: string;
    if (section.headingIndex < 0) {
      const tail = /[\r\n]$/.test(file.text) ? eol : `${eol}${eol}`;
      next = `${file.text}${tail}## ${HEADING}${eol}${eol}${line}${eol}`;
    } else if (section.lastItemIndex >= 0) {
      const at = lines[section.lastItemIndex]!.end;
      next = `${file.text.slice(0, at)}${line}${eol}${file.text.slice(at)}`;
    } else {
      const heading = lines[section.headingIndex]!;
      const following = lines[section.headingIndex + 1];
      if (following !== undefined && following.text.trim() === "") {
        const at = following.end;
        next = `${file.text.slice(0, at)}${line}${eol}${eol}${file.text.slice(at)}`;
      } else {
        next = `${file.text.slice(0, heading.end)}${eol}${line}${eol}${eol}${file.text.slice(heading.end)}`;
      }
    }
    return this.commit(project, next, file.sha256);
  }

  private locate(source: string, target: Milestone) {
    const parsed = parseProject(source);
    const body = source.slice(parsed.ranges.body.start, parsed.ranges.body.end);
    const items = parseMilestones(body);
    const item = items.find((candidate) => candidate.lineIndex === Number(target.id.replace(/^m_/, "")));
    if (!item || item.title !== target.name || item.date !== target.date) {
      throw new Error("里程碑已被外部修改，请刷新后重试");
    }
    const bodyLine = sourceLines(body)[item.lineIndex];
    if (!bodyLine) throw new Error("无法定位里程碑行");
    return {
      start: parsed.ranges.body.start + bodyLine.start,
      contentEnd: parsed.ranges.body.start + bodyLine.contentEnd,
      end: parsed.ranges.body.start + bodyLine.end,
      text: bodyLine.text,
    };
  }

  async update(projectId: string, target: Milestone, changes: { title?: string; date?: string; done?: boolean }) {
    const { project, file } = await this.load(projectId);
    const located = this.locate(file.text, target);
    const match = MILESTONE_RE.exec(located.text);
    if (!match) throw new Error("无法解析目标里程碑行");
    const nextDone = changes.done ?? target.status === "done";
    const nextDate = (changes.date ?? target.date).trim();
    if (nextDate && !isCalendarDate(nextDate)) throw new Error("里程碑日期格式应为 YYYY-MM-DD");
    const nextTitle = (changes.title ?? target.name).trim().replace(/[\r\n]+/g, " ");
    if (!nextTitle) throw new Error("请填写里程碑标题");
    const rebuilt = `${match[1]}${nextDone ? "x" : " "}${match[3]}${nextDate ? `${nextDate} ` : ""}${nextTitle}`;
    const next = `${file.text.slice(0, located.start)}${rebuilt}${file.text.slice(located.contentEnd)}`;
    return this.commit(project, next, file.sha256);
  }

  async toggle(projectId: string, target: Milestone) {
    return this.update(projectId, target, { done: target.status !== "done" });
  }

  async remove(projectId: string, target: Milestone) {
    const { project, file } = await this.load(projectId);
    const located = this.locate(file.text, target);
    const eol = file.text.includes("\r\n") ? "\r\n" : "\n";
    const before = file.text.slice(0, located.start);
    const after = file.text.slice(located.end);
    let next = `${before}${after}`;
    if (/(\r?\n)[ \t]*\r?\n$/.test(before) && /^[ \t]*\r?\n/.test(after)) {
      next = `${before.replace(/\r?\n[ \t]*\r?\n$/, eol)}${after.replace(/^[ \t]*\r?\n/, "")}`;
    }
    return this.commit(project, next, file.sha256);
  }
}

export const milestoneService = new MilestoneService();
