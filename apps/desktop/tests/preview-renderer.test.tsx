import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PreviewRenderer } from "../src/modules/files/preview/PreviewRenderer";
import type { FilePreview } from "../src/lib/types";

const base: FilePreview = { rootId: "self", path: "notes.md", name: "notes.md", kind: "text", size: 12, mtimeMs: 0 };

describe("PreviewRenderer", () => {
  beforeEach(() => cleanup());

  it("renders markdown through the sanitized markdown view", () => {
    render(<PreviewRenderer preview={{ ...base, text: "# 标题\n\n正文" }} />);
    expect(screen.getByRole("heading", { name: "标题" })).toBeTruthy();
    expect(screen.getByText("正文")).toBeTruthy();
  });

  it("renders CSV columns and rows without Papa", () => {
    render(<PreviewRenderer preview={{ ...base, kind: "csv", columns: ["sample", "value"], rows: [["A", "1"], ["B", "2"]] }} />);
    expect(screen.getByRole("columnheader", { name: "sample" })).toBeTruthy();
    expect(screen.getByText("B")).toBeTruthy();
  });

  it("falls back with an external-open action when no renderer can read the file", () => {
    render(<PreviewRenderer preview={{ ...base, kind: "image" }} actions={{ openExternal: () => undefined }} />);
    expect(screen.getByText("notes.md")).toBeTruthy();
    expect(screen.getByRole("button", { name: /用默认程序打开/ })).toBeTruthy();
  });
});
