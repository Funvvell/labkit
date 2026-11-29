import type { Task } from "./domain";

export type TaskFilter = "open" | "all" | "today" | "week" | "overdue" | "high";

export const taskFilterLabels: Record<TaskFilter, string> = {
  open: "未完成",
  today: "今天",
  week: "本周",
  overdue: "逾期",
  high: "高优先级",
  all: "全部",
};

function isoDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `today` is YYYY-MM-DD; `weekEnd` defaults to seven days after today. */
export function taskMatchesFilter(task: Task, filter: TaskFilter, today: string, weekEnd?: string): boolean {
  const end = weekEnd ?? isoDate(new Date(new Date(`${today}T00:00:00`).getTime() + 7 * 86400000));
  if (filter === "all") return true;
  if (filter === "open") return !task.done;
  if (filter === "high") return !task.done && task.priority === "high";
  if (!task.due) return false;
  if (filter === "today") return !task.done && task.due === today;
  if (filter === "overdue") return !task.done && task.due < today;
  return !task.done && task.due >= today && task.due <= end;
}

export function filterTasks(tasks: readonly Task[], filter: TaskFilter, today: string): Task[] {
  return tasks.filter((task) => taskMatchesFilter(task, filter, today));
}

/** Unfinished first, then earliest due date, then high priority, then stable source order. */
export function sortTasks(tasks: readonly Task[]): Task[] {
  const priority = { high: 0, normal: 1, low: 2 } as const;
  return [...tasks].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.due !== b.due) {
      if (!a.due) return 1;
      if (!b.due) return -1;
      return a.due.localeCompare(b.due);
    }
    if (a.priority !== b.priority) return priority[a.priority] - priority[b.priority];
    return a.lineIndex - b.lineIndex;
  });
}
