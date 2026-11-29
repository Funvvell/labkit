import type { ProjectData, RecordData, StatusHealth, StatusUpdate, TaskItem } from "@labkit/vault-format";
export type { FileRef, RootLink, StatusHealth, StatusUpdate } from "@labkit/vault-format";
export type ProjectStatus = ProjectData["status"];
export type ProjectKind = ProjectData["kind"];
export type RecordKind = RecordData["type"];
export type MilestoneStatus = "todo" | "now" | "done" | "overdue";
export interface Milestone { id: string; name: string; description: string; date: string; status: MilestoneStatus; }
export interface Project extends ProjectData {
  folder: string;
  path: string;
  aim: string;
  milestones: Milestone[];
  /** Derived completion ratio from milestones, 0–100. */
  autoProgress: number;
  /** `progress` when set by hand, otherwise `autoProgress`. */
  progressValue: number;
  progressAuto: boolean;
  statusUpdates: StatusUpdate[];
  /** Health of the newest status update, if any. */
  health: StatusHealth | null;
  /** Date of the newest status update, if any. */
  healthUpdated: string | null;
  /** Raw `## 结题复盘` Markdown, empty when absent. */
  retrospective: string;
  recordCount: number;
  openTaskCount: number;
  /** Direct child stages. */
  childIds: string[];
  stageCount: number;
  stageDone: number;
  /** Average progress of direct child stages, null when there are none. */
  stageProgress: number | null;
  /** Set when an orphan or cyclic stage was lifted to the top level. */
  hierarchyWarning?: string;
  color: string;
  sha256: string;
}
export interface RecordItem extends Omit<RecordData, "project"> { projectId: string; folder: string; path: string; sha256: string; excerpt: string; body: string; }
export interface Task extends TaskItem { lineIndex: number; }
export interface TasksData { path: string; projectId: string; tasks: Task[]; sha256: string; raw: string; }
export interface OutputItem { id: string; projectId: string; title: string; type: "figure" | "table" | "report"; source: string; status: "draft" | "review" | "final"; path: string; root?: string; }
export interface DatasetItem { id: string; projectId: string; title: string; path: string; source: "import" | "run"; status: "raw" | "processing" | "ready"; size: number; updated: string; }
