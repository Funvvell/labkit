import { describe, expect, it } from "vitest";
import { formatBytes, previewFileName } from "../src/lib/preview";

describe("preview helpers", () => {
  it("formats byte sizes for the preview footer", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(10 * 1024 * 1024)).toBe("10 MB");
  });

  it("takes the last path segment on either separator", () => {
    expect(previewFileName("projects\\liver\\README.md")).toBe("README.md");
    expect(previewFileName("projects/liver/data/")).toBe("data");
  });
});
