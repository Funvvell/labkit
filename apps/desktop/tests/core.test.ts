import { describe, expect, it, vi } from "vitest";
import { SerialSaveQueue } from "../src/markdown/autosave";
import { ModuleRegistry } from "../src/host/ModuleRegistry";
import { useUIStore } from "../src/host/store";

describe("SerialSaveQueue", () => {
  it("serializes writes in FIFO order", async () => {
    const queue = new SerialSaveQueue();
    const events: string[] = [];
    let active = 0, maxActive = 0;
    const write = (id: string) => queue.enqueue(async () => { active++; maxActive = Math.max(maxActive, active); await new Promise((resolve) => setTimeout(resolve, 5)); events.push(id); active--; });
    await Promise.all([write("a"), write("b"), write("c")]);
    expect(events).toEqual(["a", "b", "c"]);
    expect(maxActive).toBe(1);
  });
  it("continues after a failed write", async () => {
    const queue = new SerialSaveQueue();
    const failed = queue.enqueue(async () => { throw new Error("conflict"); });
    const next = queue.enqueue(async () => "ok");
    await expect(failed).rejects.toThrow("conflict");
    await expect(next).resolves.toBe("ok");
  });
});

describe("save flush registry", () => {
  it("flushes every registered document and unregisters the exact callback", async () => {
    const first = vi.fn(async () => undefined), second = vi.fn(async () => undefined);
    useUIStore.setState({ dirtyPaths: new Set(), saveFlushes: new Map() });
    useUIStore.getState().registerSaveFlush("a.md", first);
    useUIStore.getState().registerSaveFlush("b.md", second);
    await useUIStore.getState().flushAllSaves();
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    useUIStore.getState().unregisterSaveFlush("a.md", vi.fn());
    expect(useUIStore.getState().saveFlushes.has("a.md")).toBe(true);
    useUIStore.getState().unregisterSaveFlush("a.md", first);
    expect(useUIStore.getState().saveFlushes.has("a.md")).toBe(false);
    expect(JSON.parse(localStorage.getItem("labkit.ui") ?? "{}")).not.toHaveProperty("saveFlushes");
  });

  it("rejects when any save fails or dirty paths remain", async () => {
    useUIStore.setState({ dirtyPaths: new Set(["a.md"]), saveFlushes: new Map() });
    useUIStore.getState().registerSaveFlush("a.md", async () => { throw new Error("disk full"); });
    await expect(useUIStore.getState().flushAllSaves()).rejects.toThrow(/部分文档保存失败/);
    useUIStore.setState({ saveFlushes: new Map() });
    await expect(useUIStore.getState().flushAllSaves()).rejects.toThrow(/仍有文档未能保存/);
  });
});

describe("ModuleRegistry", () => {
  it("statically registers only the four approved modules", () => {
    const registry = new ModuleRegistry();
    expect(registry.list().map((module) => module.id)).toEqual(["labkit.projects", "labkit.records", "labkit.files", "labkit.settings"]);
    expect(registry.match("/project/p_TEST")?.id).toBe("labkit.projects");
    expect(registry.match("/tools")).toBeUndefined();
  });
});
