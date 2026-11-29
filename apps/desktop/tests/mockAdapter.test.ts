import { beforeEach, describe, expect, it } from "vitest";
import { createMockAdapter } from "../src/host/services/mockAdapter";

describe("browser mock adapter", () => {
  beforeEach(() => localStorage.clear());
  it("creates a persistent sample vault and reads Markdown", async () => {
    const ipc = createMockAdapter();
    const info = await ipc.invoke<{ projectCount: number }>("vault_create", { parentPath: "D:/LabKit", name: "Test", sample: true });
    expect(info.projectCount).toBe(3);
    const files = await ipc.invoke<Array<{ text: string; sha256: string }>>("vault_read_batch", { paths: ["D:/LabKit/Test/projects/liver/project.md"] });
    expect(files[0].text).toContain("p_liver");
    expect(files[0].sha256).toHaveLength(64);
    const reopened = createMockAdapter();
    expect((await reopened.invoke<{ projectCount: number }>("vault_info")).projectCount).toBe(3);
  });

  it("enforces expectedSha256 and reports the actual disk hash", async () => {
    const ipc = createMockAdapter();
    await ipc.invoke("vault_create", { parentPath: "D:/LabKit", name: "Test", sample: true });
    const path = "D:/LabKit/Test/projects/liver/project.md";
    const first = await ipc.invoke<{ text: string; sha256: string }>("vault_read_text", { path });
    await ipc.invoke("vault_write_text", { path, text: `${first.text}\n<!-- external -->\n`, expectedSha256: first.sha256 });
    await expect(ipc.invoke("vault_write_text", { path, text: first.text, expectedSha256: first.sha256 })).rejects.toMatchObject({ code: "CONFLICT", actualSha256: expect.any(String) });
    const disk = await ipc.invoke<{ text: string }>("vault_read_text", { path });
    expect(disk.text).toContain("<!-- external -->");
  });

  it("persists config through the same adapter interface", async () => {
    const ipc = createMockAdapter();
    await ipc.invoke("config_write", { config: { theme: "dark", density: "compact", sidebar: "collapsed" } });
    expect(await ipc.invoke("config_read")).toMatchObject({ theme: "dark", density: "compact", sidebar: "collapsed" });
  });
});
