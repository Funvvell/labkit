import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialog, FocusTrap } from "../src/components/overlays";
import { useUIStore } from "../src/host/store";

describe("FocusTrap", () => {
  it("traps Tab and restores focus after Escape", async () => {
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return this.parentElement; } });
    const user = userEvent.setup();
    const onClose = vi.fn();
    const trigger = document.createElement("button");
    trigger.textContent = "Trigger";
    document.body.append(trigger);
    trigger.focus();
    const { unmount } = render(<FocusTrap label="测试对话框" onClose={onClose}><button>First</button><button>Last</button></FocusTrap>);
    const first = screen.getByRole("button", { name: "First" });
    const last = screen.getByRole("button", { name: "Last" });
    expect(document.activeElement).toBe(first);
    await user.tab();
    expect(document.activeElement).toBe(last);
    await user.tab();
    expect(document.activeElement).toBe(first);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("blocks cancellation, Escape, and scrim clicks while confirmation is busy", async () => {
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return this.parentElement; } });
    let resolve!: () => void;
    const pending = new Promise<void>((done) => { resolve = done; });
    const action = vi.fn(() => pending);
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    useUIStore.setState({ confirm: null });
    useUIStore.getState().requestConfirm("危险操作", "确认继续？", action, true, trigger);
    const user = userEvent.setup();
    const { unmount } = render(<ConfirmDialog />);
    await user.click(screen.getByRole("button", { name: "确认执行" }));
    expect(action).toHaveBeenCalledOnce();
    expect((screen.getByRole("button", { name: "取消" }) as HTMLButtonElement).disabled).toBe(true);
    const dialog = screen.getByRole("dialog", { name: "危险操作" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.mouseDown(dialog.parentElement!);
    expect(useUIStore.getState().confirm).not.toBeNull();
    await act(async () => { resolve(); await pending; });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
    unmount();
    trigger.remove();
  });
});
