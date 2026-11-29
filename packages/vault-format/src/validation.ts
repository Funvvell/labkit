import { VaultFormatError } from './types';
import type { FileRef, ProjectData, ProjectStatus, RecordData, RecordType, RootLink, TaskItem, TaskPriority } from './types';

export const PROJECT_STATUSES: readonly ProjectStatus[] = ['planning', 'active', 'paused', 'done', 'archived'];
export const PROJECT_KINDS = ['project', 'stage'] as const;
export const RECORD_TYPES: readonly RecordType[] = ['experiment', 'meeting', 'decision', 'result', 'note'];
export const TASK_PRIORITIES: readonly TaskPriority[] = ['low', 'normal', 'high'];

export const PROJECT_KEYS = [
  'id', 'title', 'slug', 'status', 'kind', 'parent', 'stage', 'owner', 'created', 'updated',
  'start', 'end', 'progress', 'tags', 'roots',
] as const;
export const RECORD_KEYS = ['id', 'project', 'type', 'date', 'title', 'tags', 'files'] as const;

function invalid(path: string, message: string): never {
  throw new VaultFormatError('INVALID_FIELD', `${path}: ${message}`);
}

function objectValue(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(path, '必须是映射。');
  return value as Record<string, unknown>;
}

function requiredString(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(path, '必须是非空字符串。');
  if (/[\u0000\r\n]/.test(value)) invalid(path, '不能包含 NUL 或换行。');
  return value;
}

function optionalString(value: unknown, path: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') invalid(path, '必须是字符串。');
  if (/[\u0000\r\n]/.test(value)) invalid(path, '不能包含 NUL 或换行。');
  return value;
}

export function enumValue<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    invalid(path, `必须是 ${allowed.join(' | ')}。`);
  }
  return value as T;
}

function stringArray(value: unknown, path: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid(path, '必须是字符串数组。');
  return value.map((entry, index) => {
    if (typeof entry !== 'string') invalid(`${path}[${index}]`, '必须是字符串。');
    if (/[\u0000\r\n]/.test(entry)) invalid(`${path}[${index}]`, '不能包含 NUL 或换行。');
    return entry;
  });
}

export function validCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function dateString(value: unknown, path: string, allowEmpty = true): string {
  const text = optionalString(value, path);
  if (!text && allowEmpty) return '';
  if (!validCalendarDate(text)) invalid(path, '必须是有效的 YYYY-MM-DD 日期。');
  return text;
}

export function validateProjectId(value: unknown, path = 'id'): string {
  const id = requiredString(value, path);
  if (!/^p_[A-Za-z0-9]+$/.test(id)) invalid(path, '必须以 p_ 开头且只包含字母或数字。');
  return id;
}

export function validateRecordId(value: unknown, path = 'id'): string {
  const id = requiredString(value, path);
  if (!/^r_[A-Za-z0-9]+$/.test(id)) invalid(path, '必须以 r_ 开头且只包含字母或数字。');
  return id;
}

export function validateTaskId(value: unknown, path = 'id'): string {
  const id = requiredString(value, path);
  if (!/^t_[A-Za-z0-9]+$/.test(id)) invalid(path, '必须以 t_ 开头且只包含字母或数字。');
  return id;
}

function parseRoots(value: unknown): RootLink[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid('roots', '必须是数组。');
  const seen = new Set<string>();
  return value.map((entry, index) => {
    const path = `roots[${index}]`;
    const row = objectValue(entry, path);
    const id = requiredString(row.id, `${path}.id`);
    if (!/^root_[A-Za-z0-9]+$/.test(id)) invalid(`${path}.id`, '必须以 root_ 开头且只包含字母或数字。');
    if (seen.has(id)) invalid(`${path}.id`, `根 ID 重复：${id}。`);
    seen.add(id);
    const rootPath = requiredString(row.path, `${path}.path`);
    const result: RootLink = { ...row, id, path: rootPath };
    if (row.label === undefined || row.label === null) delete result.label;
    else result.label = optionalString(row.label, `${path}.label`);
    return result;
  });
}

function parseFiles(value: unknown): FileRef[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid('files', '必须是数组。');
  return value.map((entry, index) => {
    const path = `files[${index}]`;
    const row = objectValue(entry, path);
    const root = requiredString(row.root, `${path}.root`);
    if (root !== 'self' && !/^root_[A-Za-z0-9]+$/.test(root)) {
      invalid(`${path}.root`, '必须是 self 或 root_ 开头的根 ID。');
    }
    const filePath = requiredString(row.path, `${path}.path`);
    const result: FileRef = { ...row, root, path: filePath };
    if (row.label === undefined || row.label === null) delete result.label;
    else result.label = optionalString(row.label, `${path}.label`);
    return result;
  });
}

export function validateProjectData(value: unknown): ProjectData {
  const row = objectValue(value, 'project');
  const title = requiredString(row.title, 'title');
  const slug = requiredString(row.slug, 'slug');
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(slug)) invalid('slug', '包含非法文件名字符。');
  const progress = row.progress === undefined || row.progress === null
    ? null
    : typeof row.progress === 'number' && Number.isFinite(row.progress) && row.progress >= 0 && row.progress <= 100
      ? row.progress
      : invalid('progress', '必须是 0 到 100 的数字或 null。');
  const id = validateProjectId(row.id);
  const parent = optionalString(row.parent, 'parent');
  if (parent) {
    if (!/^p_[A-Za-z0-9]+$/.test(parent)) invalid('parent', '必须以 p_ 开头且只包含字母或数字。');
    if (parent === id) invalid('parent', '不能指向自己。');
  }
  return {
    id,
    title,
    slug,
    status: enumValue(row.status, PROJECT_STATUSES, 'status'),
    kind: enumValue(row.kind ?? 'project', PROJECT_KINDS, 'kind'),
    parent,
    stage: optionalString(row.stage, 'stage'),
    owner: optionalString(row.owner, 'owner'),
    created: optionalString(row.created, 'created'),
    updated: optionalString(row.updated, 'updated'),
    start: optionalString(row.start, 'start'),
    end: optionalString(row.end, 'end'),
    progress,
    tags: stringArray(row.tags, 'tags'),
    roots: parseRoots(row.roots),
  };
}

export function validateRecordData(value: unknown): RecordData {
  const row = objectValue(value, 'record');
  return {
    id: validateRecordId(row.id),
    project: validateProjectId(row.project, 'project'),
    type: enumValue(row.type, RECORD_TYPES, 'type'),
    date: dateString(row.date, 'date', false),
    title: requiredString(row.title, 'title'),
    tags: stringArray(row.tags, 'tags'),
    files: parseFiles(row.files),
  };
}

export function validateTaskItem(value: unknown, path = 'task'): TaskItem {
  const row = objectValue(value, path);
  const priority = row.priority === undefined
    ? 'normal'
    : enumValue(row.priority, TASK_PRIORITIES, `${path}.priority`);
  const extraFields = row.extraFields === undefined
    ? undefined
    : Array.isArray(row.extraFields)
      ? row.extraFields.map((field, index) => {
        if (typeof field !== 'string') invalid(`${path}.extraFields[${index}]`, '必须是原始内联字段文本。');
        if (/[\u0000\r\n]/.test(field)) invalid(`${path}.extraFields[${index}]`, '不能包含 NUL 或换行。');
        return field;
      })
      : invalid(`${path}.extraFields`, '必须是原始内联字段文本数组。');
  return {
    id: validateTaskId(row.id, `${path}.id`),
    title: requiredString(row.title, `${path}.title`),
    done: typeof row.done === 'boolean' ? row.done : invalid(`${path}.done`, '必须是布尔值。'),
    priority,
    due: dateString(row.due, `${path}.due`),
    ...(extraFields && extraFields.length > 0 ? { extraFields } : {}),
  };
}

export function validateHeader(values: Record<string, unknown>, kind: 'project' | 'record' | 'tasks'): void {
  if (values.labkit !== kind) {
    throw new VaultFormatError('INVALID_SCHEMA', `frontmatter.labkit 必须是 ${kind}。`);
  }
  if (values.schema !== 1) {
    throw new VaultFormatError('INVALID_SCHEMA', 'frontmatter.schema 必须是数字 1。');
  }
}
