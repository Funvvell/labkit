import { useEffect } from "react";

const NATIVE_MENU_SELECTOR = [
  "input",
  "textarea",
  "select",
  "[contenteditable='true']",
  "[contenteditable='']",
  "[contenteditable='plaintext-only']",
  ".cm-content",
  "[data-native-context-menu]",
].join(",");

function allowsNativeMenu(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(NATIVE_MENU_SELECTOR)) return true;
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim());
}

/**
 * Suppress the WebView's default context menu everywhere except editable
 * fields and active text selections. Custom menus call preventDefault()
 * before this document-level listener runs, so they are left untouched.
 */
export function ContextMenuGuard() {
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      if (allowsNativeMenu(event.target)) return;
      event.preventDefault();
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, []);
  return null;
}
