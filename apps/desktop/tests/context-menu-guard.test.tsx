import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { ContextMenuGuard } from "../src/components/ContextMenuGuard";

function fire(target: Element) {
  const event = createEvent.contextMenu(target);
  fireEvent(target, event);
  return event;
}

describe("ContextMenuGuard", () => {
  beforeEach(() => cleanup());

  it("suppresses the WebView menu on blank surfaces", () => {
    render(<><ContextMenuGuard /><div data-testid="blank">空白</div></>);
    expect(fire(screen.getByTestId("blank")).defaultPrevented).toBe(true);
  });

  it("keeps native menus in editable fields and selections", () => {
    render(<><ContextMenuGuard /><input aria-label="名称" /><div data-testid="text">可选文本</div></>);
    expect(fire(screen.getByLabelText("名称")).defaultPrevented).toBe(false);
    const range = document.createRange();
    range.selectNodeContents(screen.getByTestId("text"));
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    expect(fire(screen.getByTestId("text")).defaultPrevented).toBe(false);
  });

  it("does not interfere with a custom menu that already handled the event", () => {
    render(<><ContextMenuGuard /><button onContextMenu={(event) => event.preventDefault()}>触发器</button></>);
    expect(fire(screen.getByRole("button", { name: "触发器" })).defaultPrevented).toBe(true);
  });
});
