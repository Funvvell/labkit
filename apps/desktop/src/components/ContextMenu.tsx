import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { FileHit, TrashItem, VaultInfo } from "../lib/types";
import type { Project, RecordItem, RootLink, Task } from "../lib/domain";
import { errorMessage } from "../lib/utils";
import { useUIStore } from "../host/store";

export type ContextMenuTarget =
  | { kind: "project"; project: Project }
  | { kind: "record"; record: RecordItem }
  | { kind: "task"; project: Project; task: Task }
  | { kind: "file"; file: FileHit; isDir: boolean }
  | { kind: "root"; project: Project; root: RootLink }
  | { kind: "vault"; vault: VaultInfo }
  | { kind: "trash"; item: TrashItem };

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  separatorBefore?: boolean;
  shortcut?: string;
  run: () => void | Promise<void>;
}

export interface ContextMenuState {
  id: string;
  target: ContextMenuTarget;
  items: ContextMenuItem[];
  clientX: number;
  clientY: number;
  trigger: HTMLElement | null;
  triggerRect: { left: number; top: number; width: number; height: number };
  keyboard: boolean;
}

export type ContextMenuTriggerEvent = ReactMouseEvent<Element> | ReactKeyboardEvent<Element> | MouseEvent | KeyboardEvent;

export function useContextMenuTrigger() {
  const openContextMenu = useUIStore((state) => state.openContextMenu);
  return useCallback((event: ContextMenuTriggerEvent, target: ContextMenuTarget, items: ContextMenuItem[]) => {
    const keyboard = "key" in event;
    if (keyboard) {
      if (!((event.shiftKey && event.key === "F10") || event.key === "ContextMenu")) return;
    } else if (event.type !== "contextmenu") return;
    const trigger = event.currentTarget as HTMLElement | null;
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = trigger.getBoundingClientRect();
    const clientX = keyboard ? rect.left + 8 : event.clientX;
    const clientY = keyboard ? rect.bottom : event.clientY;
    openContextMenu({
      id: crypto.randomUUID(),
      target,
      items,
      clientX,
      clientY,
      trigger,
      triggerRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      keyboard,
    });
  }, [openContextMenu]);
}

const VIEWPORT_MARGIN = 8;
const firstEnabled = (items: ContextMenuItem[]) => items.findIndex((item) => !item.disabled);

function ContextMenuSurface({ menu }: { menu: ContextMenuState }) {
  const close = useUIStore((state) => state.closeContextMenu);
  const toast = useUIStore((state) => state.toast);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const executingRef = useRef(false);
  const restoreFocusRef = useRef(true);
  const [selectedIndex, setSelectedIndex] = useState(() => firstEnabled(menu.items));
  const [pendingItemId, setPendingItemId] = useState<string | null>(null);
  const [position, setPosition] = useState({ left: menu.clientX, top: menu.clientY, ready: false, maxHeight: Math.max(0, window.innerHeight - VIEWPORT_MARGIN * 2) });
  const busy = pendingItemId !== null;
  const enabledIndexes = menu.items.flatMap((item, index) => item.disabled ? [] : [index]);

  const reposition = useCallback(() => {
    const node = menuRef.current;
    if (!node) return;
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const maxHeight = Math.max(0, viewportHeight - VIEWPORT_MARGIN * 2);
    const measured = node.getBoundingClientRect();
    const width = Math.min(measured.width || 260, Math.max(0, viewportWidth - VIEWPORT_MARGIN * 2));
    const height = Math.min(measured.height || Math.min(menu.items.length * 34 + 10, maxHeight), maxHeight);
    let anchorX = menu.clientX;
    let anchorY = menu.clientY;
    if (menu.trigger?.isConnected) {
      const current = menu.trigger.getBoundingClientRect();
      if (menu.keyboard) {
        anchorX = current.left + 8;
        anchorY = current.bottom;
      } else {
        anchorX += current.left - menu.triggerRect.left;
        anchorY += current.top - menu.triggerRect.top;
      }
    }
    const preferredLeft = anchorX + width <= viewportWidth - VIEWPORT_MARGIN ? anchorX : anchorX - width;
    const preferredTop = anchorY + height <= viewportHeight - VIEWPORT_MARGIN ? anchorY : anchorY - height;
    const left = Math.min(Math.max(VIEWPORT_MARGIN, preferredLeft), Math.max(VIEWPORT_MARGIN, viewportWidth - width - VIEWPORT_MARGIN));
    const top = Math.min(Math.max(VIEWPORT_MARGIN, preferredTop), Math.max(VIEWPORT_MARGIN, viewportHeight - height - VIEWPORT_MARGIN));
    setPosition((previous) => previous.ready && previous.left === left && previous.top === top && previous.maxHeight === maxHeight ? previous : { left, top, maxHeight, ready: true });
  }, [menu]);

  useLayoutEffect(() => {
    reposition();
    const initial = firstEnabled(menu.items);
    if (initial >= 0) itemRefs.current.get(menu.items[initial].id)?.focus({ preventScroll: true });
    else menuRef.current?.focus({ preventScroll: true });
  }, [menu, reposition]);

  useEffect(() => {
    const outside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      restoreFocusRef.current = true;
      close();
    };
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("touchstart", outside, true);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("touchstart", outside, true);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [close, reposition]);

  useEffect(() => {
    const selected = menu.items[selectedIndex];
    if (selected) itemRefs.current.get(selected.id)?.scrollIntoView?.({ block: "nearest" });
  }, [menu.items, selectedIndex]);

  useEffect(() => () => {
    if (restoreFocusRef.current && menu.trigger?.isConnected) menu.trigger.focus({ preventScroll: true });
  }, [menu]);

  const execute = useCallback(async (item: ContextMenuItem) => {
    if (executingRef.current || busy || item.disabled) return;
    const before = useUIStore.getState();
    const initialHash = window.location.hash;
    executingRef.current = true;
    setPendingItemId(item.id);
    try {
      const result = item.run();
      if (result && typeof result.then === "function") await result;
      const openedConfirm = useUIStore.getState().confirm;
      if (openedConfirm && openedConfirm !== before.confirm && !openedConfirm.returnFocus) {
        useUIStore.setState({ confirm: { ...openedConfirm, returnFocus: menu.trigger } });
      }
    } catch (error) {
      toast(`操作失败：${errorMessage(error)}`);
    } finally {
      executingRef.current = false;
      setPendingItemId(null);
      if (useUIStore.getState().contextMenu === menu) {
        const after = useUIStore.getState();
        const active = document.activeElement;
        const actionMovedFocus = active instanceof HTMLElement && active !== document.body && !menuRef.current?.contains(active);
        restoreFocusRef.current = !actionMovedFocus
          && after.overlay === before.overlay
          && after.confirm === before.confirm
          && after.inspectorOpen === before.inspectorOpen
          && window.location.hash === initialHash;
        close();
      }
    }
  }, [busy, close, menu, toast]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      restoreFocusRef.current = true;
      close();
      return;
    }
    if (event.key === "Tab") {
      event.stopPropagation();
      restoreFocusRef.current = false;
      close();
      return;
    }
    if (busy) {
      if (["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)) event.preventDefault();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (!enabledIndexes.length) return;
      const current = enabledIndexes.indexOf(selectedIndex);
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = enabledIndexes[(current + delta + enabledIndexes.length) % enabledIndexes.length];
      setSelectedIndex(next);
      itemRefs.current.get(menu.items[next].id)?.focus({ preventScroll: true });
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      if (!enabledIndexes.length) return;
      const next = event.key === "Home" ? enabledIndexes[0] : enabledIndexes.at(-1)!;
      setSelectedIndex(next);
      itemRefs.current.get(menu.items[next].id)?.focus({ preventScroll: true });
    } else if (event.key === "Enter" || event.key === " ") {
      const item = menu.items[selectedIndex];
      if (!item || item.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      void execute(item);
    }
  };

  return createPortal(<div
    ref={menuRef}
    className="context-menu"
    role="menu"
    aria-label="上下文菜单"
    tabIndex={-1}
    style={{ left: position.left, top: position.top, maxHeight: position.maxHeight, visibility: position.ready ? "visible" : "hidden" }}
    onKeyDown={onKeyDown}
  >
    {menu.items.map((item, index) => <div key={item.id}>
      {item.separatorBefore && <div className="context-menu-separator" role="separator" />}
      <button
        ref={(node) => { if (node) itemRefs.current.set(item.id, node); else itemRefs.current.delete(item.id); }}
        type="button"
        role="menuitem"
        className={`context-menu-item ${selectedIndex === index ? "active" : ""} ${item.danger ? "danger" : ""}`}
        disabled={busy || item.disabled}
        title={item.disabledReason}
        onMouseMove={() => { if (!busy && !item.disabled) setSelectedIndex(index); }}
        onClick={() => void execute(item)}
      >
        {item.icon && <span className="context-menu-icon" aria-hidden="true">{item.icon}</span>}
        <span className="context-menu-label">{item.label}</span>
        {item.disabledReason && <span className="context-menu-reason">{item.disabledReason}</span>}
        {item.shortcut && <span className="context-menu-shortcut">{item.shortcut}</span>}
        {pendingItemId === item.id && <span className="context-menu-pending" aria-label="处理中" />}
      </button>
    </div>)}
  </div>, document.body);
}

export function ContextMenuHost() {
  const menu = useUIStore((state) => state.contextMenu);
  return menu ? createPortal(<ContextMenuSurface key={menu.id} menu={menu} />, document.body) : null;
}
