import { validCalendarDate } from './validation';
import { VaultFormatError } from './types';
import type { MilestoneItem } from './types';

const MILESTONE_RE = /^[ \t]*[-*+][ \t]+\[([ xX])\][ \t]+(?:(\d{4}-\d{2}-\d{2})[ \t]+)?(.+?)[ \t]*$/;

/** Parse checkbox milestones, with an optional leading calendar date. */
export function parseMilestones(body: string): MilestoneItem[] {
  const milestones: MilestoneItem[] = [];
  body.split(/\r\n|\n/).forEach((line, lineIndex) => {
    const match = MILESTONE_RE.exec(line);
    if (!match) return;
    const title = (match[3] ?? '').trim();
    if (!title) return;
    const date = match[2] ?? '';
    if (date && !validCalendarDate(date)) {
      throw new VaultFormatError('INVALID_FIELD', `里程碑第 ${lineIndex + 1} 行日期无效：${date}。`);
    }
    milestones.push({
      title,
      date,
      done: (match[1] ?? '').toLowerCase() === 'x',
      lineIndex,
    });
  });
  return milestones;
}
