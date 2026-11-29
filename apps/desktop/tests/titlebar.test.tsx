import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUIStore } from "../src/host/store";
import { resetCloseAllowance } from "../src/host/windowClose";

const windowApi = vi.hoisted(() => ({
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  isMaximized: vi.fn(),
  onResized: vi.fn(),
  close: vi.fn(),
  label: "main"
}));

vi.mock("../src/host/services/ipc", () => ({ isDesktop: true }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => windowApi }));

import { TitleBar } from "../src/host/shell/TitleBar";

beforeEach(() => {
  vi.clearAllMocks();
  resetCloseAllowance();
  windowApi.close.mockResolvedValue(undefined);
  windowApi.isMaximized.mockResolvedValue(false);
  windowApi.onResized.mockResolvedValue(() => undefined);
  useUIStore.setState({ toasts: [], dirtyPaths: new Set(), closeRequested: false });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  });
});

afterEach(cleanup);

describe("TitleBar window controls", () => {
  it("calls minimize, toggle maximize, and close", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><TitleBar /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "最小化" }));
    await user.click(screen.getByRole("button", { name: "最大化" }));
    await user.click(screen.getByRole("button", { name: "关闭" }));
    expect(windowApi.minimize).toHaveBeenCalledOnce();
    expect(windowApi.toggleMaximize).toHaveBeenCalledOnce();
    expect(windowApi.close).toHaveBeenCalledOnce();
  });

  it("checks dirty paths before closing and uses a deep drag region", async () => {
    const user = userEvent.setup();
    useUIStore.getState().markDirty("doc.md", true);
    render(<MemoryRouter><TitleBar /></MemoryRouter>);
    expect(document.querySelector(".titlebar")?.getAttribute("data-tauri-drag-region")).toBe("deep");
    await user.click(screen.getByRole("button", { name: "关闭" }));
    expect(windowApi.close).not.toHaveBeenCalled();
    expect(useUIStore.getState().closeRequested).toBe(true);
  });

  it("toggles maximize when the title bar background is double-clicked", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><TitleBar /></MemoryRouter>);
    await user.dblClick(document.querySelector(".tb-crumb") as HTMLElement);
    expect(windowApi.toggleMaximize).toHaveBeenCalledOnce();
  });

  it("shows a toast when the native window API rejects", async () => {
    const error = new Error("permission denied");
    windowApi.close.mockRejectedValueOnce(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<MemoryRouter><TitleBar /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(useUIStore.getState().toasts.some((toast) => toast.message.includes("permission denied"))).toBe(true));
    consoleError.mockRestore();
  });
});
