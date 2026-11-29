import { useUIStore } from "../host/store";
import { errorMessage } from "./utils";

export async function copyText(text: string, label = "内容"): Promise<void> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) throw new Error("当前环境不支持剪贴板");
    await navigator.clipboard.writeText(text);
    useUIStore.getState().toast(`${label}已复制`);
  } catch (error) {
    useUIStore.getState().toast(`${label}复制失败：${errorMessage(error)}`);
  }
}
