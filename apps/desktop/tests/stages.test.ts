import { beforeEach, describe, expect, it } from "vitest";
import { projectService } from "../src/host/services/project";
import { vaultService } from "../src/host/services/vault";
import { stageChildren, stageDescendants, projectTrail } from "../src/lib/stages";

beforeEach(() => localStorage.clear());

async function openVault() {
  await vaultService.create("D:/LabKit", "Stages");
  return (await vaultService.info())!;
}

describe("stages as nested sub-projects", () => {
  it("creates nested stage folders with kind and parent frontmatter", async () => {
    await openVault();
    const project = await projectService.create({ title: "阶段测试课题", scaffold: true });
    expect(project.kind).toBe("project");
    expect(project.parent).toBe("");

    const stage = await projectService.createStage(project.id, { title: "基线建模", scaffold: true });
    expect(stage.kind).toBe("stage");
    expect(stage.parent).toBe(project.id);
    expect(stage.folder).toBe(`${project.folder}/stages/${stage.folder.split("/").at(-1)}`);
    expect(stage.path).toContain("/stages/");

    const child = await projectService.createStage(stage.id, { title: "数据清洗", scaffold: true });
    expect(child.kind).toBe("stage");
    expect(child.parent).toBe(stage.id);
    expect(child.folder.startsWith(`${stage.folder}/stages/`)).toBe(true);

    const all = await projectService.list();
    expect(all.map((item) => item.id)).toEqual(expect.arrayContaining([project.id, stage.id, child.id]));
    expect(stageChildren(all, project.id).map((item) => item.id)).toEqual([stage.id]);
    expect(stageDescendants(all, project.id).map((item) => item.id)).toEqual([stage.id, child.id]);
    expect(projectTrail(all, child).map((item) => item.id)).toEqual([project.id, stage.id]);
  });

  it("keeps stages out of the top-level list and rolls progress up", async () => {
    await openVault();
    const project = await projectService.create({ title: "卷叠测试", scaffold: true });
    const stageA = await projectService.createStage(project.id, { title: "阶段 A" });
    const stageB = await projectService.createStage(project.id, { title: "阶段 B" });
    await projectService.update(stageA.id, { progress: 80 });
    await projectService.update(stageB.id, { progress: 40 });
    await projectService.update(stageB.id, { status: "done" });

    const refreshed = await projectService.get(project.id);
    expect(refreshed.stageCount).toBe(2);
    expect(refreshed.stageDone).toBe(1);
    expect(refreshed.stageProgress).toBe(60);
    expect(refreshed.progressValue).toBe(60);
    expect(refreshed.progressAuto).toBe(true);

    const top = await projectService.listTopLevel();
    expect(top.map((item) => item.id)).toContain(project.id);
    expect(top.map((item) => item.id)).not.toContain(stageA.id);
  });

  it("archives a stage without touching its parent", async () => {
    await openVault();
    const project = await projectService.create({ title: "归档测试", scaffold: true });
    const stage = await projectService.createStage(project.id, { title: "待归档阶段" });
    await projectService.archive(stage.id, true);
    expect((await projectService.get(stage.id)).status).toBe("archived");
    expect((await projectService.get(project.id)).status).not.toBe("archived");
  });
});
