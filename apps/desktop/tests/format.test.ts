import { describe, expect, it } from "vitest";
import { parseProjectDocument, patchProjectSource, parseTasksDocument, applyTasksPatch } from "../src/host/services/format";
import { renderMarkdown } from "../src/markdown/MarkdownPreview";

const project = `---\r\nlabkit: project\r\nschema: 1\r\nid: p_TEST123\r\ntitle: "原始课题"\r\nslug: original\r\nstatus: active\r\nstage: ""\r\nowner: "王研"\r\ncreated: 2026-01-01\r\nupdated: 2026-01-01\r\nstart: 2026-01-01\r\nend: ""\r\nprogress: null\r\ntags: []\r\nroots: []\r\n# unknown comment\r\ncustomNested:\r\n  keep: true\r\n---\r\n\r\n# 原始课题\r\n\r\n## 目标\r\n原始目标\r\n\r\n## 未知章节\r\n保留正文\r\n`;
const tasks = `---\nlabkit: tasks\nschema: 1\nproject: p_TEST123\ncustom: keep\n---\n\n# 任务\n\n> 非任务说明，必须逐字保留\n\n- [ ] 第一项 [due:: 2026-12-01] [pri:: high] [area:: bench] ^t_FIRST\n\n普通段落\n- [x] 第二项 ^t_SECOND\n`;

describe("vault-format integration", () => {
  it("parses project and patches known fields without dropping unknown source", () => {
    const parsed = parseProjectDocument(project, "folder", "projects/folder/project.md");
    expect(parsed.project.id).toBe("p_TEST123");
    expect(parsed.project.aim).toBe("原始目标");
    const next = patchProjectSource(project, "folder", "projects/folder/project.md", { title: "新课题", aim: "新目标" });
    expect(next).toContain("# unknown comment");
    expect(next).toContain("customNested:\r\n  keep: true");
    expect(next).toContain("## 未知章节\r\n保留正文");
    expect(next).toContain("# 新课题");
    expect(next).toContain("新目标");
  });

  it("patches tasks by stable id and preserves every non-task line", () => {
    const parsed = parseTasksDocument(tasks, "projects/folder/tasks.md", "p_TEST123");
    expect(parsed.tasks).toHaveLength(2);
    const task = parsed.tasks[0];
    const next = applyTasksPatch(tasks, parsed.path, parsed.projectId, "update", { ...task, done: true });
    expect(next).toContain("> 非任务说明，必须逐字保留");
    expect(next).toContain("普通段落");
    expect(next).toContain("[area:: bench]");
    expect(next).toContain("- [x] 第一项");
    expect(next).toContain("- [x] 第二项 ^t_SECOND");
  });
});

describe("Markdown preview allow-list", () => {
  it("removes scripts, event handlers and javascript links", () => {
    const html = renderMarkdown('# 安全\n\n<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n[危险](javascript:alert(1))');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("<h1>安全</h1>");
  });
});
