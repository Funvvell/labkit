import { beforeEach, describe, expect, it, vi } from "vitest";
import { projectService } from "../src/host/services/project";
import { recordService } from "../src/host/services/record";
import { vaultService } from "../src/host/services/vault";

async function createVault() {
  await vaultService.create("D:/LabKit", "Safety");
}

beforeEach(() => localStorage.clear());

describe("duplicate object identities", () => {
  it("rejects globally duplicate project IDs during list", async () => {
    await createVault();
    const info = (await vaultService.info())!;
    const path = `${info.root}/projects/cohort/project.md`;
    const file = await vaultService.read(path);
    await vaultService.write(path, file.text.replace(/^id: p_cohort$/m, "id: p_liver"), file.sha256);
    await expect(projectService.list()).rejects.toThrow(/课题 ID 重复.*p_liver/);
  });

  it("rejects globally duplicate record IDs during list", async () => {
    await createVault();
    const info = (await vaultService.info())!;
    const source = await vaultService.read(`${info.root}/projects/liver/records/${new Date().toISOString().slice(0, 10)}-note.md`);
    const decoy = source.text.replace(/^project: p_liver$/m, "project: p_cohort").replace(/^title: .+$/m, 'title: "DECOY"');
    await vaultService.write(`${info.root}/projects/cohort/records/decoy.md`, decoy, "new");
    await expect(recordService.list()).rejects.toThrow(/记录 ID 重复.*r_liver/);
  });

  it("does not trash a DECOY when the path now contains a different identity", async () => {
    await createVault();
    const stale = (await recordService.list()).find((record) => record.id === "r_liver")!;
    const file = await vaultService.read(stale.path);
    const decoy = file.text.replace(/^id: r_liver$/m, "id: r_DECOY").replace(/^project: p_liver$/m, "project: p_cohort").replace(/^title: .+$/m, 'title: "DECOY"');
    await vaultService.write(stale.path, decoy, file.sha256);
    const trash = vi.spyOn(vaultService, "trash");
    await expect(recordService.trashRecord(stale)).rejects.toThrow(/身份已变化/);
    expect(trash).not.toHaveBeenCalled();
    expect((await vaultService.read(stale.path)).text).toContain("DECOY");
    trash.mockRestore();
  });
});
