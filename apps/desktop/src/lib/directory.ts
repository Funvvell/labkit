import { open } from "@tauri-apps/plugin-dialog";
import { isDesktop } from "../host/services/ipc";

export async function pickDirectory(title: string, currentPath?: string): Promise<string | null> {
  if (!isDesktop) return null;
  const selected = await open({
    directory: true,
    multiple: false,
    title,
    defaultPath: currentPath || undefined
  });
  return typeof selected === "string" ? selected : null;
}
