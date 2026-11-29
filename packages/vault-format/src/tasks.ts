import { applySourceEdits, documentRanges, parseFrontmatter } from './source';
import type { FrontmatterDocument, SourceLine } from './source';
import { deepEqual } from './patch';
import {
  TASK_PRIORITIES,
  dateString,
  enumValue,
  validateHeader,
  validateProjectId,
  validateTaskId,
  validateTaskItem,
} from './validation';
import { VaultFormatError } from './types';
import type {
  DocumentRanges,
  ParsedDocument,
  SourceRange,
  TaskInlineRanges,
  TaskItem,
  TaskPatch,
  TaskSourceRanges,
} from './types';

interface ParsedTasks {
  fm: FrontmatterDocument;
  data: TaskItem[];
  ranges: DocumentRanges;
}

interface SourceEdit extends SourceRange {
  replacement: string;
}

const TASK_LINE_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\]([ \t]+)(.*)$/;
const BLOCK_RE = /[ \t]+\^([A-Za-z0-9_]+)[ \t]*$/;
const INLINE_RE = /\[([A-Za-z_][A-Za-z0-9_-]*)::([^\]]*)\]/g;
const UNKNOWN_INLINE_RE = /^\[([A-Za-z_][A-Za-z0-9_-]*)::([^\]]*)\]$/;

function taskError(message: string): never {
  throw new VaultFormatError('INVALID_FIELD', message);
}

function trimmedValueRange(raw: string, tokenStart: number, valueOffset: number): { start: number; end: number } {
  const leading = raw.match(/^[ \t]*/)?.[0].length ?? 0;
  let end = raw.length;
  while (end > leading && /[ \t]/.test(raw[end - 1] ?? '')) end -= 1;
  return { start: tokenStart + valueOffset + leading, end: tokenStart + valueOffset + end };
}

function parseTaskLine(
  fm: FrontmatterDocument,
  line: SourceLine,
  lineIndex: number,
): { task: TaskItem; ranges: TaskSourceRanges } | undefined {
  const match = TASK_LINE_RE.exec(line.text);
  if (!match) return undefined;
  const block = BLOCK_RE.exec(match[6] ?? '');
  if (!block?.[1]) taskError(`tasks.md 第 ${lineIndex + 1} 行任务缺少稳定 ^t_ block id。`);
  const id = validateTaskId(block[1], `tasks.md 第 ${lineIndex + 1} 行 block id`);
  const rest = match[6] ?? '';
  const restStart = line.start + match[1].length + match[2].length + match[3].length
    + 3 + match[5].length;
  const blockStartInRest = block.index;
  const idStart = restStart + blockStartInRest + block[0].indexOf('^') + 1;
  const markerOffset = match[1].length + match[2].length + match[3].length + 1;
  const marker = { start: line.start + markerOffset, end: line.start + markerOffset + 1 };
  const metadataSource = rest.slice(0, blockStartInRest);
  const inline: TaskInlineRanges[] = [];
  let dueRange: TaskInlineRanges | undefined;
  let priorityRange: TaskInlineRanges | undefined;
  let due = '';
  let priority: TaskItem['priority'] = 'normal';
  const titleRanges: SourceRange[] = [];
  let cursor = 0;
  INLINE_RE.lastIndex = 0;
  let inlineMatch: RegExpExecArray | null;
  while ((inlineMatch = INLINE_RE.exec(metadataSource)) !== null) {
    const gap = metadataSource.slice(cursor, inlineMatch.index);
    const leading = gap.match(/^[ \t]*/)?.[0].length ?? 0;
    let trailing = gap.length;
    while (trailing > leading && /[ \t]/.test(gap[trailing - 1] ?? '')) trailing -= 1;
    if (trailing > leading) {
      titleRanges.push({
        start: restStart + cursor + leading,
        end: restStart + cursor + trailing,
      });
    }
    const key = inlineMatch[1] ?? '';
    const rawValue = inlineMatch[2] ?? '';
    const tokenStart = restStart + inlineMatch.index;
    const value = trimmedValueRange(rawValue, tokenStart, key.length + 3);
    const range: TaskInlineRanges = {
      key,
      raw: inlineMatch[0],
      start: tokenStart,
      end: tokenStart + inlineMatch[0].length,
      valueStart: value.start,
      valueEnd: value.end,
    };
    inline.push(range);
    if (key === 'due') {
      if (dueRange) taskError(`tasks.md 第 ${lineIndex + 1} 行重复 [due:: ...]。`);
      dueRange = range;
      due = dateString(rawValue.trim(), `tasks.md 第 ${lineIndex + 1} 行 due`);
    } else if (key === 'pri') {
      if (priorityRange) taskError(`tasks.md 第 ${lineIndex + 1} 行重复 [pri:: ...]。`);
      priorityRange = range;
      priority = enumValue(rawValue.trim(), TASK_PRIORITIES, `tasks.md 第 ${lineIndex + 1} 行 pri`);
    }
    cursor = inlineMatch.index + inlineMatch[0].length;
  }
  const finalGap = metadataSource.slice(cursor);
  const finalLeading = finalGap.match(/^[ \t]*/)?.[0].length ?? 0;
  let finalTrailing = finalGap.length;
  while (finalTrailing > finalLeading && /[ \t]/.test(finalGap[finalTrailing - 1] ?? '')) finalTrailing -= 1;
  if (finalTrailing > finalLeading) {
    titleRanges.push({ start: restStart + cursor + finalLeading, end: restStart + cursor + finalTrailing });
  }
  const title = titleRanges.map(range => fm.source.slice(range.start, range.end)).join(' ').trim();
  if (!title) taskError(`tasks.md 第 ${lineIndex + 1} 行任务标题不能为空。`);
  const extraFields = inline.filter(range => range.key !== 'due' && range.key !== 'pri').map(range => range.raw);
  return {
    task: {
      id,
      title,
      done: (match[4] ?? '').toLowerCase() === 'x',
      priority,
      due,
      ...(extraFields.length > 0 ? { extraFields } : {}),
    },
    ranges: {
      start: line.start,
      end: line.contentEnd,
      contentEnd: line.contentEnd,
      marker,
      id: { start: idStart, end: idStart + id.length },
      title: titleRanges,
      ...(dueRange ? { due: dueRange } : {}),
      ...(priorityRange ? { priority: priorityRange } : {}),
      inlineFields: inline,
    },
  };
}

function parseTasksInternal(source: string): ParsedTasks {
  const fm = parseFrontmatter(source);
  validateHeader(fm.values, 'tasks');
  validateProjectId(fm.values.project, 'project');
  const ranges = documentRanges(fm);
  const taskRanges: Record<string, TaskSourceRanges> = {};
  const tasks: TaskItem[] = [];
  const seen = new Set<string>();
  let fence: { marker: '`' | '~'; length: number } | undefined;
  const bodyLines = fm.lines.filter(line => line.start >= fm.bodyStart);
  bodyLines.forEach((line, lineIndex) => {
    const fenceMatch = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line.text);
    if (fence) {
      const closing = /^[ \t]{0,3}(`+|~+)[ \t]*$/.exec(line.text);
      if (closing?.[1]?.[0] === fence.marker && (closing[1]?.length ?? 0) >= fence.length) fence = undefined;
      return;
    }
    if (fenceMatch?.[1]) {
      fence = { marker: fenceMatch[1][0] as '`' | '~', length: fenceMatch[1].length };
      return;
    }
    const parsed = parseTaskLine(fm, line, lineIndex);
    if (!parsed) return;
    if (seen.has(parsed.task.id)) {
      throw new VaultFormatError('DUPLICATE_TASK_ID', `tasks.md 任务 block id 重复：${parsed.task.id}。`);
    }
    seen.add(parsed.task.id);
    tasks.push(parsed.task);
    taskRanges[parsed.task.id] = parsed.ranges;
  });
  ranges.tasks = taskRanges;
  return { fm, data: tasks, ranges };
}

export function parseTasks(source: string): ParsedDocument<TaskItem[]> {
  const parsed = parseTasksInternal(source);
  return { data: parsed.data, source, ranges: parsed.ranges };
}

function renderTask(task: TaskItem, indent: string): string {
  const due = task.due ? ` [due:: ${task.due}]` : '';
  const priority = task.priority === 'normal' ? '' : ` [pri:: ${task.priority}]`;
  const extras = (task.extraFields ?? []).map(field => ` ${field}`).join('');
  return `${indent}- [${task.done ? 'x' : ' '}] ${task.title}${due}${priority}${extras} ^${task.id}`;
}

function patchTaskContent(
  fm: FrontmatterDocument,
  ranges: TaskSourceRanges,
  current: TaskItem,
  next: TaskItem,
): string {
  const edits: SourceEdit[] = [];
  const insertions = new Map<number, string[]>();
  const replace = (start: number, end: number, replacement: string): void => {
    edits.push({ start, end, replacement });
  };
  const insert = (offset: number, replacement: string): void => {
    const values = insertions.get(offset) ?? [];
    values.push(replacement);
    insertions.set(offset, values);
  };
  if (current.done !== next.done) replace(ranges.marker.start, ranges.marker.end, next.done ? 'x' : ' ');
  if (current.title !== next.title) {
    const first = ranges.title[0];
    if (!first) throw new VaultFormatError('INVALID_PATCH', '任务缺少标题源区间。');
    replace(first.start, first.end, next.title);
    ranges.title.slice(1).forEach(range => replace(range.start, range.end, ''));
  }
  if (current.due !== next.due) {
    if (ranges.due && next.due) replace(ranges.due.valueStart, ranges.due.valueEnd, next.due);
    else if (ranges.due) replace(ranges.due.start, ranges.due.end, '');
    else insert(ranges.id.start, `[due:: ${next.due}] `);
  }
  if (current.priority !== next.priority) {
    if (ranges.priority && next.priority !== 'normal') {
      replace(ranges.priority.valueStart, ranges.priority.valueEnd, next.priority);
    } else if (ranges.priority) replace(ranges.priority.start, ranges.priority.end, '');
    else insert(ranges.id.start, `[pri:: ${next.priority}] `);
  }
  for (const [offset, values] of insertions) edits.push({ start: offset, end: offset, replacement: values.join('') });
  const lineStart = ranges.start;
  const relative = edits.map(edit => ({ ...edit, start: edit.start - lineStart, end: edit.end - lineStart }));
  return applySourceEdits(fm.source.slice(lineStart, ranges.contentEnd), relative);
}

function validateExtraFields(task: TaskItem, path: string): void {
  for (const field of task.extraFields ?? []) {
    const match = UNKNOWN_INLINE_RE.exec(field);
    if (!match || match[1] === 'due' || match[1] === 'pri') {
      throw new VaultFormatError('INVALID_PATCH', `${path}.extraFields 只能包含未知内联字段原文。`);
    }
  }
}

function assertPatchShape(patch: TaskPatch): void {
  const allowed = new Set(['tasks', 'upsert', 'add', 'update', 'remove', 'afterId', 'beforeId']);
  for (const key of Object.keys(patch)) {
    if (!allowed.has(key)) throw new VaultFormatError('INVALID_PATCH', `task patch 不支持字段：${key}。`);
  }
  if (patch.afterId !== undefined && patch.beforeId !== undefined) {
    throw new VaultFormatError('INVALID_PATCH', 'afterId 与 beforeId 不能同时使用。');
  }
}

function normalizePatch(patch: TaskPatch | TaskItem[]): TaskPatch {
  if (Array.isArray(patch)) return { tasks: patch };
  if (!patch || typeof patch !== 'object') throw new VaultFormatError('INVALID_PATCH', 'task patch 必须是对象。');
  assertPatchShape(patch);
  return patch;
}

export function applyTaskPatch(source: string, parsed: ParsedDocument<TaskItem[]>, patch: TaskPatch | TaskItem[]): string;
export function applyTaskPatch(source: string, patch: TaskPatch | TaskItem[]): string;
export function applyTaskPatch(parsed: ParsedDocument<TaskItem[]>, patch: TaskPatch | TaskItem[]): string;
export function applyTaskPatch(
  sourceOrParsed: string | ParsedDocument<TaskItem[]>,
  parsedOrPatch: ParsedDocument<TaskItem[]> | TaskPatch | TaskItem[],
  maybePatch?: TaskPatch | TaskItem[],
): string {
  const usingParsedSource = typeof sourceOrParsed !== 'string';
  const source = usingParsedSource ? sourceOrParsed.source : sourceOrParsed;
  const candidate = usingParsedSource ? sourceOrParsed : parsedOrPatch;
  const isParsed = !usingParsedSource && !Array.isArray(parsedOrPatch) && typeof parsedOrPatch === 'object'
    && parsedOrPatch !== null && 'data' in parsedOrPatch && 'ranges' in parsedOrPatch && 'source' in parsedOrPatch;
  const parsed = (usingParsedSource ? candidate : isParsed ? parsedOrPatch : undefined) as ParsedDocument<TaskItem[]> | undefined;
  const patchValue = (usingParsedSource ? parsedOrPatch : isParsed ? maybePatch : parsedOrPatch) as TaskPatch | TaskItem[] | undefined;
  if (parsed && parsed.source !== source) {
    throw new VaultFormatError('SOURCE_MISMATCH', 'parsed tasks 与原始文本不一致，拒绝生成 patch。');
  }
  if (!patchValue) throw new VaultFormatError('INVALID_PATCH', '缺少 task patch。');

  const original = parseTasksInternal(source);
  const patch = normalizePatch(patchValue);
  if (patch.tasks !== undefined && (patch.upsert !== undefined || patch.add !== undefined || patch.update !== undefined)) {
    throw new VaultFormatError('INVALID_PATCH', '完整 tasks 列表不能与 upsert/add/update 同时使用。');
  }
  const originalById = new Map(original.data.map(task => [task.id, task]));
  for (const anchor of [patch.afterId, patch.beforeId]) {
    if (anchor !== undefined && !originalById.has(anchor)) {
      throw new VaultFormatError('INVALID_PATCH', `插入锚点任务不存在：${anchor}。`);
    }
  }
  const remove = new Set(patch.remove ?? []);
  for (const id of remove) {
    if (!/^t_[A-Za-z0-9]+$/.test(id)) throw new VaultFormatError('INVALID_PATCH', `无效任务 ID：${id}。`);
    if (!originalById.has(id)) throw new VaultFormatError('INVALID_PATCH', `要删除的任务不存在：${id}。`);
  }

  const desired: TaskItem[] = [];
  if (patch.tasks !== undefined) {
    if (!Array.isArray(patch.tasks)) throw new VaultFormatError('INVALID_PATCH', 'tasks 必须是数组。');
    patch.tasks.forEach((value, index) => desired.push(validateTaskItem(value, `tasks[${index}]`)));
  } else {
    original.data.filter(task => !remove.has(task.id)).forEach(task => desired.push({ ...task }));
  }

  const upserts = [...(patch.upsert ?? []), ...(patch.add ?? []), ...(patch.update ?? [])];
  const upsertIds = new Set<string>();
  upserts.forEach((value, index) => {
    const task = validateTaskItem(value, `upsert[${index}]`);
    if (upsertIds.has(task.id)) {
      throw new VaultFormatError('DUPLICATE_TASK_ID', `task patch 任务 ID 重复：${task.id}。`);
    }
    upsertIds.add(task.id);
    validateExtraFields(task, `upsert[${index}]`);
    if (patch.tasks === undefined) {
      const existingIndex = desired.findIndex(item => item.id === task.id);
      if (existingIndex >= 0) desired[existingIndex] = task;
      else desired.push(task);
    }
  });

  const seen = new Set<string>();
  for (const task of desired) {
    if (seen.has(task.id)) throw new VaultFormatError('DUPLICATE_TASK_ID', `task patch 任务 ID 重复：${task.id}。`);
    seen.add(task.id);
    if (remove.has(task.id)) throw new VaultFormatError('INVALID_PATCH', `任务不能同时删除和更新：${task.id}。`);
    validateExtraFields(task, `task ${task.id}`);
    const current = originalById.get(task.id);
    if (current && task.extraFields === undefined && current.extraFields !== undefined) {
      task.extraFields = [...current.extraFields];
    } else if (current && !deepEqual(current.extraFields, task.extraFields)) {
      throw new VaultFormatError('INVALID_PATCH', `任务 ${task.id} 的未知内联字段为只读，不能生成有损 patch。`);
    }
  }

  const existingDesiredOrder = desired.filter(task => originalById.has(task.id)).map(task => task.id);
  const originalRetainedOrder = original.data.filter(task => seen.has(task.id)).map(task => task.id);
  if (!deepEqual(existingDesiredOrder, originalRetainedOrder)) {
    throw new VaultFormatError('INVALID_PATCH', '无损 task patch 不支持重排现有任务。');
  }

  const fm = original.fm;
  const taskRanges = original.ranges.tasks ?? {};
  const targetById = new Map(desired.map(task => [task.id, task]));
  const lineOps = new Map<number, SourceEdit>();
  for (const current of original.data) {
    const next = targetById.get(current.id);
    const ranges = taskRanges[current.id];
    if (!ranges) throw new VaultFormatError('INVALID_PATCH', `任务 ${current.id} 缺少源区间。`);
    if (!next) {
      lineOps.set(ranges.start, { start: ranges.start, end: fm.lines.find(line => line.start === ranges.start)?.end ?? ranges.contentEnd, replacement: '' });
    } else if (!deepEqual(current, next)) {
      lineOps.set(ranges.start, {
        start: ranges.start,
        end: ranges.contentEnd,
        replacement: patchTaskContent(fm, ranges, current, next),
      });
    }
  }

  const newTasks = desired.filter(task => !originalById.has(task.id));
  const firstTaskLine = fm.lines.find(line => line.start >= fm.bodyStart && TASK_LINE_RE.test(line.text));
  const indent = firstTaskLine?.text.match(/^[ \t]*/)?.[0] ?? '';
  const renderInsertion = (tasks: TaskItem[], finalEol: string): string =>
    tasks.map(task => renderTask(task, indent)).join(fm.eol) + finalEol;
  const insertAt = (offset: number, replacement: string): void => {
    const existing = lineOps.get(offset);
    if (!existing) {
      lineOps.set(offset, { start: offset, end: offset, replacement });
    } else if (existing.start === existing.end) {
      existing.replacement += replacement;
    } else {
      existing.replacement = replacement + existing.replacement;
    }
  };
  const insertBefore = (id: string, tasks: TaskItem[]): void => {
    const ranges = taskRanges[id];
    const line = fm.lines.find(candidate => candidate.start === ranges?.start);
    if (!ranges || !line) throw new VaultFormatError('INVALID_PATCH', `插入锚点任务不存在：${id}。`);
    const existing = lineOps.get(ranges.start);
    const rendered = renderInsertion(tasks, existing ? line.eol : fm.eol);
    if (existing) existing.replacement = rendered + existing.replacement;
    else insertAt(ranges.start, rendered);
  };
  const insertAfter = (id: string, tasks: TaskItem[]): void => {
    const ranges = taskRanges[id];
    const line = fm.lines.find(candidate => candidate.start === ranges?.start);
    if (!ranges || !line) throw new VaultFormatError('INVALID_PATCH', `插入锚点任务不存在：${id}。`);
    const anchorEdit = lineOps.get(ranges.start);
    if (anchorEdit && anchorEdit.end > anchorEdit.start && anchorEdit.replacement === '') {
      insertBefore(id, tasks);
      return;
    }
    const rendered = line.eol ? renderInsertion(tasks, fm.eol) : `${fm.eol}${renderInsertion(tasks, '')}`;
    insertAt(line.end, rendered);
  };

  const beforeGroups = new Map<string, TaskItem[]>();
  const afterGroups = new Map<string, TaskItem[]>();
  const append: TaskItem[] = [];
  for (const task of newTasks) {
    if (patch.afterId !== undefined) {
      const group = afterGroups.get(patch.afterId) ?? [];
      group.push(task);
      afterGroups.set(patch.afterId, group);
    } else if (patch.beforeId !== undefined) {
      const group = beforeGroups.get(patch.beforeId) ?? [];
      group.push(task);
      beforeGroups.set(patch.beforeId, group);
    } else {
      const desiredIndex = desired.findIndex(item => item.id === task.id);
      const nextExisting = desired.slice(desiredIndex + 1).find(item => originalById.has(item.id));
      if (nextExisting) {
        const group = beforeGroups.get(nextExisting.id) ?? [];
        group.push(task);
        beforeGroups.set(nextExisting.id, group);
      } else {
        const previousExisting = desired.slice(0, desiredIndex).reverse().find(item => originalById.has(item.id));
        if (previousExisting) {
          const group = afterGroups.get(previousExisting.id) ?? [];
          group.push(task);
          afterGroups.set(previousExisting.id, group);
        } else append.push(task);
      }
    }
  }
  for (const [id, tasks] of beforeGroups) insertBefore(id, tasks);
  for (const [id, tasks] of afterGroups) insertAfter(id, tasks);
  if (append.length > 0) {
    const finalEol = source.endsWith('\n') ? fm.eol : '';
    const prefix = source.endsWith('\n') ? '' : fm.eol;
    insertAt(source.length, prefix + renderInsertion(append, finalEol));
  }

  const edits = [...lineOps.values()];
  const deletions = edits
    .filter(edit => edit.start < edit.end && edit.replacement === '')
    .sort((a, b) => a.start - b.start);
  const mergedDeletions: SourceEdit[] = [];
  const originalDeletionStarts = new Set(deletions.map(edit => edit.start));
  for (const deletion of deletions) {
    const previous = mergedDeletions[mergedDeletions.length - 1];
    if (previous && deletion.start <= previous.end) previous.end = Math.max(previous.end, deletion.end);
    else mergedDeletions.push({ ...deletion });
  }
  const remaining = edits.filter(edit => !(edit.start < edit.end && edit.replacement === '' && originalDeletionStarts.has(edit.start)));
  let result = applySourceEdits(source, [...remaining, ...mergedDeletions]);
  if (source.endsWith('\n') && !result.endsWith('\n')) result += fm.eol;
  else if (!source.endsWith('\n')) result = result.replace(/(?:\r\n|\n)+$/, '');
  const verified = parseTasks(result);
  if (!deepEqual(verified.data, desired)) {
    throw new VaultFormatError('INVALID_PATCH', 'task patch 后的任务列表与目标不一致，拒绝返回。');
  }
  return result;
}
