export type VaultFormatErrorCode =
  | 'INVALID_YAML'
  | 'INVALID_SCHEMA'
  | 'INVALID_FIELD'
  | 'DUPLICATE_TASK_ID'
  | 'SOURCE_MISMATCH'
  | 'INVALID_PATCH';

/** A Markdown source string. Offsets in parsed ranges are UTF-16 string offsets. */
export type SourceText = string;

export class VaultFormatError extends Error {
  readonly code: VaultFormatErrorCode;
  readonly path?: string;

  constructor(code: VaultFormatErrorCode, message: string, options?: { path?: string; cause?: unknown }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'VaultFormatError';
    this.code = code;
    this.path = options?.path;
  }
}

export type ProjectStatus = 'planning' | 'active' | 'paused' | 'done' | 'archived';
export type ProjectKind = 'project' | 'stage';
export type RecordType = 'experiment' | 'meeting' | 'decision' | 'result' | 'note';
export type TaskPriority = 'low' | 'normal' | 'high';

export interface RootLink {
  id: string;
  path: string;
  label?: string;
  /** Unknown nested YAML fields are retained when present. */
  [key: string]: unknown;
}

export interface FileRef {
  root: 'self' | string;
  path: string;
  label?: string;
  /** Unknown nested YAML fields are retained when present. */
  [key: string]: unknown;
}

export interface ProjectData {
  id: string;
  title: string;
  slug: string;
  status: ProjectStatus;
  /** Top-level project or a nested stage. Defaults to `project` for old notes. */
  kind: ProjectKind;
  /** Parent project/stage id; empty for top-level projects. */
  parent: string;
  stage: string;
  owner: string;
  created: string;
  updated: string;
  start: string;
  end: string;
  progress: number | null;
  tags: string[];
  roots: RootLink[];
}

export interface RecordData {
  id: string;
  project: string;
  type: RecordType;
  date: string;
  title: string;
  tags: string[];
  files: FileRef[];
}

export interface TaskItem {
  id: string;
  title: string;
  done: boolean;
  priority: TaskPriority;
  due: string;
  /** Raw unknown inline fields, in source order (for example `[area:: bench]`). */
  extraFields?: string[];
}

export interface SourceRange {
  start: number;
  end: number;
}

export interface HeadingRanges extends SourceRange {
  /** The title text only; indentation, `#`, and trailing whitespace are excluded. */
  textStart: number;
  textEnd: number;
}

export interface FieldRanges {
  key: SourceRange;
  value: SourceRange;
}

export interface TaskInlineRanges extends SourceRange {
  key: string;
  raw: string;
  valueStart: number;
  valueEnd: number;
}

export interface TaskSourceRanges extends SourceRange {
  /** Absolute content range, excluding the line ending. */
  contentEnd: number;
  marker: SourceRange;
  id: SourceRange;
  title: SourceRange[];
  due?: TaskInlineRanges;
  priority?: TaskInlineRanges;
  inlineFields: TaskInlineRanges[];
}

export interface DocumentRanges {
  frontmatter: SourceRange & {
    yamlStart: number;
    yamlEnd: number;
  };
  body: SourceRange;
  heading?: HeadingRanges;
  fields: Record<string, FieldRanges>;
  tasks?: Record<string, TaskSourceRanges>;
}

export interface ParsedDocument<T> {
  data: T;
  source: SourceText;
  ranges: DocumentRanges;
}

/** Field-level edits for project.md and record.md. Direct Partial<T> is also accepted. */
export interface MarkdownPatch<T> {
  data?: Partial<T>;
  /** Alias for data, useful when building form edit plans. */
  set?: Partial<T>;
  /** Raw frontmatter-key edits; only known keys are accepted. */
  frontmatter?: Record<string, unknown>;
}

/** Explicit task edit plan. IDs are immutable; new tasks must supply a stable t_ ID. */
export interface TaskPatch {
  /** Desired complete task list, reconciled by stable ID. */
  tasks?: TaskItem[];
  /** Insert new tasks or update existing tasks by ID. */
  upsert?: TaskItem[];
  /** Alias for upsert. */
  add?: TaskItem[];
  /** Alias for upsert, convenient for form edit plans. */
  update?: TaskItem[];
  /** Stable task IDs to delete. */
  remove?: string[];
  /** Insert new tasks immediately after this existing task. */
  afterId?: string;
  /** Insert new tasks immediately before this existing task. */
  beforeId?: string;
}

export interface MilestoneItem {
  title: string;
  date: string;
  done: boolean;
  lineIndex: number;
}

export type StatusHealth = 'on_track' | 'at_risk' | 'off_track';

/** One `### YYYY-MM-DD · 正常` block inside `## 状态更新`. */
export interface StatusUpdate {
  date: string;
  health: StatusHealth | null;
  /** Verbatim label from the heading; unknown labels keep their text. */
  label: string;
  body: string;
  /** Line index within the parsed body string. */
  lineIndex: number;
}
