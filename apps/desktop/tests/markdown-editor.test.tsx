import { EditorView } from "@codemirror/view";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownEditor } from "../src/markdown/MarkdownEditor";
import { recordService } from "../src/host/services/record";
import { useUIStore } from "../src/host/store";

function renderEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: "/", element: <MarkdownEditor path="/doc.md" folder="one" kind="record" baseSha256="oldhash" initialText="# Original" /> }], { initialEntries: ["/"] });
  return render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
}

beforeEach(() => {
  useUIStore.setState({ dirtyPaths: new Set(), saveFlushes: new Map(), confirm: null, closeRequested: false });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MarkdownEditor save flushing", () => {
  it("registers the current save function and unregisters it on unmount", async () => {
    const saveRaw = vi.spyOn(recordService, "saveRaw").mockResolvedValue({ path: "/doc.md", text: "# Changed", sha256: "newhash", mtimeMs: 0, size: 9 });
    const rendered = renderEditor();
    await waitFor(() => expect(useUIStore.getState().saveFlushes.has("/doc.md")).toBe(true));
    const view = EditorView.findFromDOM(document.querySelector(".cm-editor")!);
    expect(view).not.toBeNull();
    view!.dispatch({ changes: { from: 0, to: view!.state.doc.length, insert: "# Changed" } });
    await waitFor(() => expect(useUIStore.getState().dirtyPaths.has("/doc.md")).toBe(true));
    await useUIStore.getState().saveFlushes.get("/doc.md")!();
    expect(saveRaw).toHaveBeenCalledWith("/doc.md", "one", "# Changed", "oldhash");
    expect(useUIStore.getState().dirtyPaths.has("/doc.md")).toBe(false);
    rendered.unmount();
    expect(useUIStore.getState().saveFlushes.has("/doc.md")).toBe(false);
  });
});
