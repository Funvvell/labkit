import { sourceLines } from './source';
import { validCalendarDate } from './validation';
import { VaultFormatError } from './types';
import type { StatusHealth, StatusUpdate } from './types';

/** Canonical Chinese labels written by the app. Parsing accepts more aliases. */
export const STATUS_HEALTH_LABELS: Record<StatusHealth, string> = {
  on_track: '正常',
  at_risk: '有风险',
  off_track: '受阻',
};

const HEALTH_ALIASES: Record<string, StatusHealth> = {
  '正常': 'on_track',
  '顺利': 'on_track',
  '按计划': 'on_track',
  'on track': 'on_track',
  'on-track': 'on_track',
  'on_track': 'on_track',
  'ontrack': 'on_track',
  '有风险': 'at_risk',
  '风险': 'at_risk',
  '需关注': 'at_risk',
  'at risk': 'at_risk',
  'at-risk': 'at_risk',
  'at_risk': 'at_risk',
  'atrisk': 'at_risk',
  '受阻': 'off_track',
  '阻塞': 'off_track',
  '延期': 'off_track',
  'off track': 'off_track',
  'off-track': 'off_track',
  'off_track': 'off_track',
  'offtrack': 'off_track',
  'blocked': 'off_track',
};

const SECTION_HEADING = '状态更新';
const L2_RE = /^[ \t]{0,3}##[ \t]+(.*?)[ \t]*$/;
const L3_RE = /^[ \t]{0,3}###[ \t]+(.*?)[ \t]*$/;
const SHALLOW_HEADING_RE = /^[ \t]{0,3}#{1,2}[ \t]+/;
const DATE_RE = /^(\d{4}-\d{2}-\d{2})(?:(?:[ \t]*[·・\-—|｜][ \t]*)|(?:[ \t]+))?(.*)$/;

function splitLines(source: string): string[] {
  return source.split(/\r\n|\n|\r/);
}

function healthOf(label: string): StatusHealth | null {
  const key = label.trim().toLowerCase().replace(/[\s_-]+/g, ' ').trim();
  if (!key) return null;
  return HEALTH_ALIASES[key] ?? HEALTH_ALIASES[label.trim()] ?? null;
}

interface StatusHeading {
  date: string;
  health: StatusHealth | null;
  label: string;
}

/** Parse `### 2026-11-29 · 正常`. Unknown labels are kept but yield a null health. */
export function parseStatusHeading(text: string): StatusHeading | null {
  const match = DATE_RE.exec(text.trim());
  if (!match?.[1] || !validCalendarDate(match[1])) return null;
  const rawLabel = (match[2] ?? '').trim();
  const health = healthOf(rawLabel);
  return {
    date: match[1],
    health,
    label: rawLabel || (health ? STATUS_HEALTH_LABELS[health] : ''),
  };
}

/** Parse the `## 状态更新` section. Returns updates newest first. */
export function parseStatusUpdates(body: string): StatusUpdate[] {
  const lines = splitLines(body);
  const start = lines.findIndex(line => L2_RE.exec(line)?.[1]?.trim() === SECTION_HEADING);
  if (start < 0) return [];
  const updates: StatusUpdate[] = [];
  let cursor: { heading: StatusHeading; lineIndex: number; content: string[] } | null = null;
  const flush = (): void => {
    if (!cursor) return;
    const content = cursor.content.join('\n').trim();
    updates.push({
      date: cursor.heading.date,
      health: cursor.heading.health,
      label: cursor.heading.label,
      body: content,
      lineIndex: cursor.lineIndex,
    });
    cursor = null;
  };
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (SHALLOW_HEADING_RE.test(line)) break;
    const h3 = L3_RE.exec(line);
    if (h3) {
      flush();
      const heading = parseStatusHeading(h3[1] ?? '');
      // A block without a valid calendar date is not a status update; keep scanning.
      if (heading) cursor = { heading, lineIndex: index, content: [] };
      continue;
    }
    if (cursor) cursor.content.push(line);
  }
  flush();
  return updates.sort((a, b) => b.date.localeCompare(a.date) || a.lineIndex - b.lineIndex);
}

export interface StatusUpdateInput {
  date: string;
  health: StatusHealth;
  body: string;
}

function statusBlock(input: StatusUpdateInput, eol: string): string {
  const bodyLines = splitLines(input.body.trim());
  return [`### ${input.date} · ${STATUS_HEALTH_LABELS[input.health]}`, '', ...bodyLines].join(eol);
}

/**
 * Insert a status update block at the top of `## 状态更新`, keeping every other
 * byte of the document untouched. Creates the section when it is absent.
 */
export function appendStatusUpdate(source: string, input: StatusUpdateInput): string {
  const date = input.date.trim();
  if (!validCalendarDate(date)) {
    throw new VaultFormatError('INVALID_FIELD', `状态更新日期无效：${date || '(空)'}。`);
  }
  const body = input.body.trim();
  if (!body) throw new VaultFormatError('INVALID_FIELD', '状态更新正文不能为空。');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const block = statusBlock({ ...input, date, body }, eol);
  const lines = sourceLines(source);
  const headingIndex = lines.findIndex(line => L2_RE.exec(line.text)?.[1]?.trim() === SECTION_HEADING);
  if (headingIndex < 0) {
    const tail = /[\r\n]$/.test(source) ? eol : `${eol}${eol}`;
    return `${source}${tail}## ${SECTION_HEADING}${eol}${eol}${block}${eol}`;
  }
  const heading = lines[headingIndex]!;
  const next = lines[headingIndex + 1];
  const nextIsBlank = next !== undefined && next.text.trim() === '';
  const insertAt = nextIsBlank ? next.end : heading.end;
  const lead = nextIsBlank ? '' : eol;
  return `${source.slice(0, insertAt)}${lead}${block}${eol}${eol}${source.slice(insertAt)}`;
}
