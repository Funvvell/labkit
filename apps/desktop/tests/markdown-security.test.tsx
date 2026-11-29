import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MarkdownView, renderMarkdown } from "../src/markdown/MarkdownPreview";

describe("Markdown preview security", () => {
  it("strips scripts, event handlers, and javascript URLs", () => {
    const html = renderMarkdown("<script>window.__pwned=1</script><img src=x onerror=\"window.__pwned=1\"><a href=\"javascript:alert(1)\" onclick=\"alert(1)\">bad</a>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("javascript:");
  });

  it("requires confirmation before opening an external link", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const user = userEvent.setup();
    render(<MarkdownView source="[外部文档](https://example.com)" />);
    await user.click(screen.getByRole("link", { name: "外部文档" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("link", { name: "外部文档" }));
    expect(open).toHaveBeenCalledWith("https://example.com", "_blank", "noopener,noreferrer");
  });
});
