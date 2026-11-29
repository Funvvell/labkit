import { describe, expect, it } from "vitest";
import { inferRange, positionPercent, spanPercent, timelineWindow } from "../src/modules/projects/ProjectViews";
import type { Milestone, Project } from "../src/lib/domain";

function project(patch: Partial<Project> = {}, milestones: Partial<Milestone>[] = []): Project {
  return {
    title: "测试课题",
    status: "active",
    owner: "我",
    start: "",
    end: "",
    created: "2026-01-01",
    updated: "2026-01-01",
    milestones: milestones.map((item, index) => ({ id: `m_${index}`, name: "节点", description: "", date: "", status: "todo", ...item })),
    ...patch,
  } as unknown as Project;
}

describe("timeline window", () => {
  it("starts at the first day of the previous month and spans whole months", () => {
    const window = timelineWindow(new Date(2026, 10, 15), 6);
    expect(window.start.getFullYear()).toBe(2026);
    expect(window.start.getMonth()).toBe(9);
    expect(window.start.getDate()).toBe(1);
    expect(window.end.getMonth()).toBe(3);
    expect(window.end.getFullYear()).toBe(2027);
    expect(window.months).toHaveLength(7);
    expect(window.days).toBe(212);
  });

  it("honours the month count", () => {
    const window = timelineWindow(new Date(2026, 10, 15), 12);
    expect(window.months).toHaveLength(13);
    expect(window.end.getFullYear()).toBe(2027);
    expect(window.end.getMonth()).toBe(9);
  });
});

describe("roadmap positions", () => {
  const window = timelineWindow(new Date(2026, 10, 15), 6);

  it("maps the window edges to 0 and 100 and clamps outside dates", () => {
    expect(positionPercent("2026-10-01", window)).toBe(0);
    expect(positionPercent("2026-09-01", window)).toBe(0);
    expect(positionPercent("2027-06-01", window)).toBe(100);
    expect(positionPercent("2026-11-01", window)).toBeCloseTo(31 / 212 * 100, 5);
  });

  it("returns a usable minimum width for a one-day span", () => {
    const span = spanPercent("2026-11-01", "2026-11-01", window);
    expect(span.left).toBeCloseTo(31 / 212 * 100, 5);
    expect(span.width).toBeGreaterThanOrEqual(1.2);
  });

  it("covers the whole window for a matching range", () => {
    const span = spanPercent("2026-10-01", "2027-04-30", window);
    expect(span.left).toBe(0);
    expect(span.width).toBeCloseTo(100, 5);
  });
});

describe("inferred project range", () => {
  it("prefers explicit start and end dates", () => {
    const range = inferRange(project({ start: "2026-02-01", end: "2026-08-01" }), "2026-01-10");
    expect(range).toEqual({ start: "2026-02-01", end: "2026-08-01" });
  });

  it("falls back to the next open milestone", () => {
    const range = inferRange(project({ created: "2026-01-01" }, [
      { name: "已过", date: "2026-01-05", status: "done" },
      { name: "下一步", date: "2026-02-15" },
      { name: "更远", date: "2026-05-01" },
    ]), "2026-01-10");
    expect(range).toEqual({ start: "2026-01-01", end: "2026-02-15" });
  });

  it("gives a 30 day runway when no end or milestone exists", () => {
    const range = inferRange(project({ created: "2026-01-01" }), "2026-01-10");
    expect(range.start).toBe("2026-01-01");
    expect(range.end).toBe("2026-01-31");
  });

  it("repairs an end date earlier than the start", () => {
    const range = inferRange(project({ start: "2026-03-01", end: "2026-02-01" }), "2026-01-10");
    expect(range.end).toBe("2026-03-31");
  });
});
