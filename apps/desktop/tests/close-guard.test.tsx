import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CloseGuardDialog } from "../src/components/overlays";
import { useWindowCloseGuard } from "../src/host/useWindowCloseGuard";
import { resetCloseAllowance } from "../src/host/windowClose";
import { useUIStore } from "../src/host/store";

const windowApi = vi.hoisted(() => ({
  close: vi.fn(),
  onCloseRequested: vi.fn()
}));

vi.mock("../src/host/services/ipc", () => ({ isDesktop: true }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => windowApi }));

type CloseEvent = { preventDefault: () => void };
type CloseHandler = (event: CloseEvent) => void;

function GuardHarness() {
  useWindowCloseGuard();
  return <CloseGuardDialog />;
}

async function renderGuard() {
  render(<GuardHarness />);
  await waitFor(() => expect(windowApi.onCloseRequested).toHaveBeenCalledOnce());
  return windowApi.onCloseRequested.mock.calls[0][0] as CloseHandler;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetCloseAllowance();
  windowApi.close.mockResolvedValue(undefined);
  windowApi.onCloseRequested.mockResolvedValue(vi.fn());
  useUIStore.setState({ dirtyPaths: new Set(), saveFlushes: new Map(), closeRequested: false, confirm: null, toasts: [] });
  Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return this.parentElement; } });
});

afterEach(() => {
  cleanup();
  resetCloseAllowance();
  useUIStore.setState({ dirtyPaths: new Set(), saveFlushes: new Map(), closeRequested: false, confirm: null, toasts: [] });
});

describe("native close guard", () => {
  it("prevents native close and asks when a document is dirty", async () => {
    useUIStore.getState().markDirty("doc.md", true);
    const handler = await renderGuard();
    const event = { preventDefault: vi.fn() };
    act(() => handler(event));
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(windowApi.close).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "关闭前保存修改？" })).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(useUIStore.getState().closeRequested).toBe(false);
  });

  it("flushes every save before allowing the window to close", async () => {
    const flush = vi.fn(async () => { useUIStore.getState().markDirty("doc.md", false); });
    useUIStore.getState().registerSaveFlush("doc.md", flush);
    useUIStore.getState().markDirty("doc.md", true);
    const handler = await renderGuard();
    act(() => handler({ preventDefault: vi.fn() }));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "保存并关闭" }));
    await waitFor(() => expect(windowApi.close).toHaveBeenCalledOnce());
    expect(flush).toHaveBeenCalledOnce();
    expect(useUIStore.getState().closeRequested).toBe(false);
  });

  it("keeps the dialog open when saving fails and resets close allowance after a close failure", async () => {
    useUIStore.getState().registerSaveFlush("doc.md", async () => { throw new Error("disk full"); });
    useUIStore.getState().markDirty("doc.md", true);
    windowApi.close.mockRejectedValueOnce(new Error("close failed"));
    const handler = await renderGuard();
    act(() => handler({ preventDefault: vi.fn() }));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "放弃并关闭" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("close failed"));
    expect(useUIStore.getState().closeRequested).toBe(true);
    const event = { preventDefault: vi.fn() };
    act(() => handler(event));
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it("does not close when any registered save rejects", async () => {
    useUIStore.getState().registerSaveFlush("doc.md", async () => { throw new Error("disk full"); });
    useUIStore.getState().markDirty("doc.md", true);
    const handler = await renderGuard();
    act(() => handler({ preventDefault: vi.fn() }));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "保存并关闭" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("disk full"));
    expect(windowApi.close).not.toHaveBeenCalled();
  });

  it("discards only after an explicit choice", async () => {
    const flush = vi.fn();
    useUIStore.getState().registerSaveFlush("doc.md", flush);
    useUIStore.getState().markDirty("doc.md", true);
    const handler = await renderGuard();
    act(() => handler({ preventDefault: vi.fn() }));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "放弃并关闭" }));
    await waitFor(() => expect(windowApi.close).toHaveBeenCalledOnce());
    expect(flush).not.toHaveBeenCalled();
  });

  it("lets a clean native close proceed naturally", async () => {
    const handler = await renderGuard();
    const event = { preventDefault: vi.fn() };
    act(() => handler(event));
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(windowApi.close).not.toHaveBeenCalled();
    expect(useUIStore.getState().closeRequested).toBe(false);
  });
});
