import { beforeEach, describe, expect, it } from "vitest";
import { projectService } from "../src/host/services/project";
import { milestoneService } from "../src/host/services/milestone";
import { vaultService } from "../src/host/services/vault";

beforeEach(() => localStorage.clear());

async function openVault() {
  await vaultService.create("D:/LabKit", "Workflow");
  return (await vaultService.info())!;
}

describe("derived project progress", () => {
  it("uses the milestone completion ratio when progress is empty", async () => {
    await openVault();
    const project = await projectService.get("p_liver");
    expect(project.milestones.length).toBeGreaterThan(1);
    expect(project.progressAuto).toBe(true);
    expect(project.autoProgress).toBe(Math.round(project.milestones.filter((item) => item.status === "done").length / project.milestones.length * 100));
    expect(project.progressValue).toBe(project.autoProgress);
  });

  it("prefers a manual progress value", async () => {
    await openVault();
    await projectService.update("p_liver", { progress: 72 });
    const project = await projectService.get("p_liver");
    expect(project.progressAuto).toBe(false);
    expect(project.progressValue).toBe(72);
    // The derived value stays available for comparison.
    expect(project.autoProgress).not.toBe(72);
  });
});

describe("milestone editing", () => {
  it("adds, edits, toggles and removes a milestone without touching other sections", async () => {
    const info = await openVault();
    await milestoneService.add("p_liver", { title: "补做标准曲线", date: "2026-12-20" });
    let project = await projectService.get("p_liver");
    expect(project.milestones.map((item) => item.name)).toContain("补做标准曲线");
    const added = project.milestones.find((item) => item.name === "补做标准曲线")!;
    expect(added.date).toBe("2026-12-20");
    expect(added.status).toBe("todo");

    await milestoneService.update("p_liver", added, { title: "补做 Ccl2 标准曲线", date: "2026-12-21" });
    project = await projectService.get("p_liver");
    const edited = project.milestones.find((item) => item.name === "补做 Ccl2 标准曲线")!;
    expect(edited.date).toBe("2026-12-21");

    await milestoneService.toggle("p_liver", edited);
    project = await projectService.get("p_liver");
    expect(project.milestones.find((item) => item.name === "补做 Ccl2 标准曲线")?.status).toBe("done");

    await milestoneService.remove("p_liver", project.milestones.find((item) => item.name === "补做 Ccl2 标准曲线")!);
    project = await projectService.get("p_liver");
    expect(project.milestones.map((item) => item.name)).not.toContain("补做 Ccl2 标准曲线");
    const raw = (await vaultService.read(`${info.root}/projects/liver/project.md`)).text;
    expect(raw).toContain("## 下一步");
    expect(raw).toContain("customNested:");
    expect(raw).toContain("## 里程碑");
  });

  it("rejects stale milestone identity instead of editing the wrong line", async () => {
    await openVault();
    const project = await projectService.get("p_liver");
    const stale = { ...project.milestones[0]!, name: "不存在的里程碑" };
    await expect(milestoneService.update("p_liver", stale, { title: "x" })).rejects.toThrow(/外部修改/);
  });

  it("creates the section when project.md has no milestones yet", async () => {
    const info = await openVault();
    const path = `${info.root}/projects/cohort/project.md`;
    const file = await vaultService.read(path);
    await vaultService.write(path, file.text.replace(/## 里程碑[\s\S]*$/, "## 备注\n保留这段。\n"), file.sha256);
    await milestoneService.add("p_cohort", { title: "首个里程碑" });
    const project = await projectService.get("p_cohort");
    expect(project.milestones.map((item) => item.name)).toEqual(["首个里程碑"]);
    expect((await vaultService.read(path)).text).toContain("## 备注\n保留这段。");
  });
});

describe("status updates", () => {
  it("writes a status block and surfaces health on the project", async () => {
    const info = await openVault();
    await projectService.addStatusUpdate("p_liver", {
      health: "at_risk",
      date: "2026-11-29",
      body: "**本周进展**：完成取样。\n\n**风险与求助**：抗体待验证。",
    });
    const project = await projectService.get("p_liver");
    expect(project.statusUpdates).toHaveLength(1);
    expect(project.health).toBe("at_risk");
    expect(project.healthUpdated).toBe("2026-11-29");
    const raw = (await vaultService.read(`${info.root}/projects/liver/project.md`)).text;
    expect(raw).toContain("## 状态更新");
    expect(raw).toContain("### 2026-11-29 · 有风险");
    expect(raw).toContain("## 下一步");
    expect(raw).toContain("customNested:");
  });

  it("keeps newest first across multiple updates", async () => {
    await openVault();
    await projectService.addStatusUpdate("p_liver", { health: "on_track", date: "2026-11-15", body: "第一条" });
    await projectService.addStatusUpdate("p_liver", { health: "off_track", date: "2026-11-29", body: "第二条" });
    const project = await projectService.get("p_liver");
    expect(project.statusUpdates.map((item) => item.date)).toEqual(["2026-11-29", "2026-11-15"]);
    expect(project.health).toBe("off_track");
  });
});

describe("close out", () => {
  it("writes a retrospective and marks the project done", async () => {
    const info = await openVault();
    await projectService.closeOut("p_liver", {
      conclusion: "模型建立成功。",
      outputs: "- 一份数据集",
      remaining: "补做 12 周取样。",
      lessons: "提前锁定抗体批次。",
    });
    const project = await projectService.get("p_liver");
    expect(project.status).toBe("done");
    expect(project.retrospective).toContain("### 结论");
    expect(project.retrospective).toContain("模型建立成功。");
    expect(project.retrospective).toContain("### 未完成与遗留");
    const raw = (await vaultService.read(`${info.root}/projects/liver/project.md`)).text;
    expect(raw).toContain("## 结题复盘");
    expect(raw).toContain("## 下一步");
    expect(raw).toContain("customNested:");
  });

  it("can archive in the same step and requires at least one section", async () => {
    await openVault();
    await expect(projectService.closeOut("p_liver", { conclusion: "", outputs: "", remaining: "", lessons: "" })).rejects.toThrow(/至少填写一项/);
    await projectService.closeOut("p_liver", { conclusion: "完成。", outputs: "", remaining: "", lessons: "" }, true);
    expect((await projectService.get("p_liver")).status).toBe("archived");
  });
});
