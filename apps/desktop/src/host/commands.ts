import type { CommandItem } from "./ModuleRegistry";

export function pageCommands(t: (title: string, meta: string, route: string) => CommandItem): CommandItem[] {
  return [
    t("课题总览", "默认落点", "/projects"), t("今日视图", "跨课题行动", "/projects?view=today"),
    t("全部记录", "任务、实验、会议、决定与结果", "/records/tasks"), t("文件", "索引、预览与数据根", "/files"),
    t("设置", "库、外观、快捷键与关于", "/settings/general"), t("组件样本", "设计验收", "/specimen"),
  ];
}
