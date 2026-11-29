import { beforeEach, describe, expect, it } from "vitest";
import { projectService } from "../src/host/services/project";
import { taskService } from "../src/host/services/task";
import { templateService } from "../src/host/services/template";
import { vaultService } from "../src/host/services/vault";

beforeEach(() => localStorage.clear());

async function openVault() {
  await vaultService.create("D:/LabKit", "Templates");
  return (await vaultService.info())!;
}

const customTemplate = `---
labkit: project
schema: 1
id: p_TEMPLATE
title: 模板：交叉验证课题
slug: template
status: planning
stage: 分析
owner: ""
created: 2026-01-01
updated: 2026-01-01
start: ""
end: ""
progress: null
tags: [模板]
roots: []
---

# 模板：交叉验证课题

## 模板说明
带内部验证与外部验证的分析型课题。

## 目标
模板目标占位。

## 分析方案
1. 训练集建模
2. 验证集评估

## 里程碑
- [x] 数据锁定
- [ ] 模型定稿
`;

const customTasks = `---
labkit: tasks
schema: 1
project: p_TEMPLATE
---

# 任务

- [x] 清理变量 [pri:: high] [area:: bench] ^t_OLD
- [ ] 冻结分析计划 ^t_OLD2
`;

describe("project templates", () => {
  it("lists builtin templates with the vault template directory", async () => {
    const info = await openVault();
    await vaultService.createBundle(`${info.root}/templates/projects/validation`, [
      { path: "project.md", text: customTemplate },
      { path: "tasks.md", text: customTasks },
    ]);
    const list = await templateService.list();
    expect(list.filter((item) => item.source === "builtin").map((item) => item.id)).toContain("builtin:experiment");
    const custom = list.find((item) => item.id === "vault:validation");
    expect(custom).toMatchObject({ name: "模板：交叉验证课题", description: "带内部验证与外部验证的分析型课题。" });
  });

  it("creates a project from a builtin template with sections, milestones and tasks", async () => {
    await openVault();
    const project = await projectService.create({ title: "新的实验课题", owner: "王研", aim: "验证 CCl4 模型", templateId: "builtin:experiment" });
    expect(project.title).toBe("新的实验课题");
    expect(project.aim).toBe("验证 CCl4 模型");
    expect(project.stage).toBe("实验");
    expect(project.milestones).toHaveLength(4);
    expect(project.milestones.every((item) => item.status !== "done")).toBe(true);
    const tasks = await taskService.list(project.id);
    expect(tasks.tasks).toHaveLength(2);
    expect(tasks.tasks.every((item) => /^t_/.test(item.id))).toBe(true);
    const raw = (await vaultService.read(project.path)).text;
    expect(raw).toContain("## 实验设计");
    expect(raw).toContain("## 风险与备选");
  });

  it("instantiates a custom template with a new identity and reset progress", async () => {
    const info = await openVault();
    await vaultService.createBundle(`${info.root}/templates/projects/validation`, [
      { path: "project.md", text: customTemplate },
      { path: "tasks.md", text: customTasks },
    ]);
    const project = await projectService.create({ title: "队列外部验证", templateId: "vault:validation", aim: "验证模型泛化" });
    expect(project.title).toBe("队列外部验证");
    expect(project.id).not.toBe("p_TEMPLATE");
    expect(project.stage).toBe("分析");
    expect(project.milestones.map((item) => item.name)).toEqual(["数据锁定", "模型定稿"]);
    expect(project.milestones.every((item) => item.status !== "done")).toBe(true);
    expect(project.progressValue).toBe(0);
    const raw = (await vaultService.read(project.path)).text;
    expect(raw).toContain("## 分析方案");
    expect(raw).toContain("## 目标\n验证模型泛化");
    expect(raw).not.toContain("p_TEMPLATE");
    const tasks = await taskService.list(project.id);
    expect(tasks.tasks.map((item) => item.title)).toEqual(["清理变量", "冻结分析计划"]);
    expect(tasks.tasks[0]?.priority).toBe("high");
    expect(tasks.tasks[0]?.extraFields).toEqual(["[area:: bench]"]);
  });

  it("rejects a missing template instead of silently creating a blank project", async () => {
    await openVault();
    await expect(projectService.create({ title: "空", templateId: "vault:missing" })).rejects.toThrow(/模板不存在/);
  });

  it("creates a blank project without a template and keeps progress empty", async () => {
    await openVault();
    const project = await projectService.create({ title: "自由课题", aim: "先写目标" });
    expect(project.status).toBe("planning");
    expect(project.progress).toBeNull();
    expect(project.progressValue).toBe(0);
    expect(project.aim).toBe("先写目标");
    expect(project.milestones).toHaveLength(0);
    expect((await taskService.list(project.id)).tasks).toHaveLength(0);
  });
});

describe("duplicate project", () => {
  it("copies structure, resets state, re-ids tasks and skips records/data", async () => {
    const info = await openVault();
    const original = await projectService.get("p_liver");
    const originalTasks = (await taskService.list("p_liver")).tasks;
    await projectService.addStatusUpdate("p_liver", { health: "at_risk", date: "2026-11-29", body: "风险" });
    const copy = await projectService.duplicate("p_liver");
    expect(copy.id).not.toBe(original.id);
    expect(copy.title).toBe("小鼠肝损伤模型 副本");
    expect(copy.status).toBe("planning");
    expect(copy.statusUpdates).toHaveLength(0);
    expect(copy.retrospective).toBe("");
    expect(copy.milestones).toHaveLength(original.milestones.length);
    expect(copy.milestones.every((item) => item.status !== "done")).toBe(true);
    const tasks = await taskService.list(copy.id);
    expect(tasks.tasks).toHaveLength(originalTasks.length);
    expect(tasks.tasks.every((item) => !item.done)).toBe(true);
    expect(tasks.tasks.map((item) => item.id)).not.toEqual(originalTasks.map((item) => item.id));
    expect(tasks.tasks[0]?.extraFields).toEqual(originalTasks[0]?.extraFields);
    const records = await vaultService.listDir(`${info.root}/projects/${copy.folder}/records`).catch(() => []);
    expect(records).toHaveLength(0);
  });
});
