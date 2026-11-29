import { describe, expect, it } from 'vitest';
import {
  newProjectId,
  newRecordId,
  newRootId,
  newTaskId,
  parseMilestones,
} from '../src/index';

describe('ID factories', () => {
  it('uses the contracted prefixes and random base32 tokens', () => {
    expect(newProjectId(() => 0)).toMatch(/^p_[A-Z2-7]+$/);
    expect(newRecordId(() => 0.5)).toMatch(/^r_[A-Z2-7]+$/);
    expect(newTaskId(() => 0.999999)).toMatch(/^t_[A-Z2-7]+$/);
    expect(newRootId(() => 0.25)).toMatch(/^root_[A-Z2-7]+$/);
  });

  it('is deterministic with an injected RNG and rejects invalid RNG values', () => {
    expect(newProjectId(() => 0.125)).toBe(newProjectId(() => 0.125));
    expect(newTaskId({ rng: () => 0.5 })).toBe(newTaskId({ random: () => 0.5 }));
    expect(() => newProjectId(() => Number.NaN)).toThrow(/RNG/);
    expect(() => newProjectId(() => 1)).toThrow(/RNG/);
  });

  it('generates unique IDs across factories', () => {
    const ids = [
      ...Array.from({ length: 500 }, () => newProjectId()),
      ...Array.from({ length: 500 }, () => newRecordId()),
      ...Array.from({ length: 500 }, () => newTaskId()),
      ...Array.from({ length: 500 }, () => newRootId()),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('parseMilestones', () => {
  it('parses dated and undated checkbox milestones without treating plain list items as milestones', () => {
    const body = [
      '## 里程碑',
      '- [ ] 2026-12-01 Finish assay',
      '* [x] Review results',
      '- plain item',
      '- [ ] ',
      '',
    ].join('\n');
    expect(parseMilestones(body)).toEqual([
      { title: 'Finish assay', date: '2026-12-01', done: false, lineIndex: 1 },
      { title: 'Review results', date: '', done: true, lineIndex: 2 },
    ]);
  });

  it('rejects impossible calendar dates', () => {
    expect(() => parseMilestones('- [ ] 2026-02-30 Impossible')).toThrow(/日期/);
  });

  it('supports CRLF input', () => {
    expect(parseMilestones('- [x] 2026-11-29 Done\r\n- [ ] Next')).toEqual([
      { title: 'Done', date: '2026-11-29', done: true, lineIndex: 0 },
      { title: 'Next', date: '', done: false, lineIndex: 1 },
    ]);
  });
});
