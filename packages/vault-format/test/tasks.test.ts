import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VaultFormatError, applyTaskPatch, newTaskId, parseTasks } from '../src/index';
import type { TaskItem } from '../src/index';

function fixture(name = 'tasks.md'): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

const TASK_RE = /^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+/;
function nonTaskLines(source: string): string[] {
  return source.split(/\r\n|\n/).filter(line => !TASK_RE.test(line));
}

function lineFor(source: string, id: string): string {
  const line = source.split(/\r\n|\n/).find(candidate => candidate.includes(`^${id}`));
  if (!line) throw new Error(`Missing task ${id}`);
  return line;
}

describe('tasks markdown line patching', () => {
  it('parses checkboxes, known inline fields, unknown raw fields, and stable IDs', () => {
    const parsed = parseTasks(fixture());
    expect(parsed.data).toEqual([
      {
        id: 't_AAA2222',
        title: 'First task',
        done: false,
        priority: 'high',
        due: '2026-12-01',
        extraFields: ['[area:: bench]'],
      },
      {
        id: 't_BBB3333',
        title: 'Second',
        done: true,
        priority: 'low',
        due: '',
        extraFields: ['[custom:: "raw value"]'],
      },
      { id: 't_CCC4444', title: 'Third', done: false, priority: 'normal', due: '' },
    ]);
    expect(parsed.data.some(task => task.id === 't_CODE888')).toBe(false);
  });

  it('changes only task content and preserves every non-task line byte-for-byte', () => {
    const source = fixture();
    const before = nonTaskLines(source);
    const parsed = parseTasks(source);
    const first = parsed.data[0];
    if (!first) throw new Error('missing fixture task');
    const patched = applyTaskPatch(source, parsed, {
      upsert: [{ ...first, title: 'Changed title', done: true, due: '2026-12-02', priority: 'low' }],
    });
    expect(nonTaskLines(patched)).toEqual(before);
    expect(lineFor(patched, first.id)).toContain('[area:: bench]');
    expect(lineFor(patched, first.id)).toContain('^t_AAA2222');
    expect(lineFor(patched, first.id)).toContain('[due:: 2026-12-02]');
    expect(lineFor(patched, first.id)).toContain('[pri:: low]');
    expect(patched).toContain('# tasks frontmatter comment');
    expect(patched).toContain('future:\n  nested: keep');
  });

  it('preserves unknown inline field text and order when known fields are removed', () => {
    const source = fixture();
    const parsed = parseTasks(source);
    const first = parsed.data[0];
    if (!first) throw new Error('missing fixture task');
    const patched = applyTaskPatch(source, {
      upsert: [{ ...first, due: '', priority: 'normal' }],
    });
    expect(lineFor(patched, first.id)).toContain('[area:: bench]');
    expect(lineFor(patched, first.id)).not.toContain('[due::');
    expect(lineFor(patched, first.id)).not.toContain('[pri::');
  });

  it('supports simultaneous update, add, and delete without changing non-task lines', () => {
    const source = fixture();
    const parsed = parseTasks(source);
    const first = parsed.data[0];
    if (!first) throw new Error('missing fixture task');
    const added: TaskItem = {
      id: 't_NEW5555',
      title: 'Added task',
      done: false,
      priority: 'high',
      due: '2026-12-03',
      extraFields: ['[owner:: new]'],
    };
    const patched = applyTaskPatch(source, {
      upsert: [{ ...first, title: 'Updated task' }, added],
      remove: ['t_BBB3333'],
    });
    expect(nonTaskLines(patched)).toEqual(nonTaskLines(source));
    expect(parseTasks(patched).data.map(task => task.id)).toEqual(['t_AAA2222', 't_CCC4444', 't_NEW5555']);
    expect(lineFor(patched, added.id)).toContain('[owner:: new]');
  });

  it('reconciles an explicit desired task list and inserts new tasks in the requested position', () => {
    const source = fixture();
    const parsed = parseTasks(source);
    const first = parsed.data[0];
    const second = parsed.data[1];
    const third = parsed.data[2];
    if (!first || !second || !third) throw new Error('missing fixture tasks');
    const added: TaskItem = { id: 't_MID6666', title: 'Middle', done: false, priority: 'normal', due: '' };
    const patched = applyTaskPatch(source, parsed, { tasks: [first, added, second, third] });
    expect(parseTasks(patched).data.map(task => task.id)).toEqual(['t_AAA2222', 't_MID6666', 't_BBB3333', 't_CCC4444']);
    expect(nonTaskLines(patched)).toEqual(nonTaskLines(source));
  });

  it('keeps IDs stable and does not normalize an unchanged task line', () => {
    const source = fixture();
    const parsed = parseTasks(source);
    const patched = applyTaskPatch(source, parsed, { upsert: [parsed.data[0] as TaskItem] });
    expect(patched).toBe(source);
    expect(parsed.data[0]?.id).toBe('t_AAA2222');
  });

  it('preserves BOM, CRLF, and missing final newline when adding a task', () => {
    const source = `\uFEFF${fixture().replace(/\n/g, '\r\n').replace(/\r\n$/, '')}`;
    const added: TaskItem = { id: 't_CRLF777', title: 'CRLF added', done: false, priority: 'normal', due: '' };
    const patched = applyTaskPatch(source, { upsert: [added] });
    expect(patched.startsWith('\uFEFF')).toBe(true);
    expect(patched).not.toMatch(/(?<!\r)\n/);
    expect(patched.endsWith('\n')).toBe(false);
    expect(nonTaskLines(patched)).toEqual(nonTaskLines(source));
  });

  it('parses mixed LF, CRLF, and bare CR line endings without corrupting block IDs', () => {
    const source = [
      '---', 'labkit: tasks', 'schema: 1', 'project: p_ABC234', '---', '# Tasks', '',
      '- [ ] One ^t_ONE1111\r\n',
      '- [ ] Two ^t_TWO2222\r',
    ].join('\n');
    expect(parseTasks(source).data.map(task => task.id)).toEqual(['t_ONE1111', 't_TWO2222']);
  });

  it('keeps task values stable through parse → patch → parse', () => {
    const source = fixture();
    const parsed = parseTasks(source);
    const target = parsed.data.map(task => task.id === 't_AAA2222'
      ? { ...task, title: 'Stable', done: true, priority: 'normal' as const, due: '' }
      : task);
    const patched = applyTaskPatch(source, parsed, { tasks: target });
    expect(parseTasks(patched).data).toEqual(target);
  });

  it('rejects duplicate task IDs during parse and patch', () => {
    const duplicate = fixture().replace('^t_BBB3333', '^t_AAA2222');
    expect(() => parseTasks(duplicate)).toThrow(VaultFormatError);
    expect(() => parseTasks(duplicate)).toThrow(/重复/);
    expect(() => applyTaskPatch(duplicate, { remove: ['t_AAA2222'] })).toThrow(/重复/);

    const source = fixture();
    const first = parseTasks(source).data[0];
    if (!first) throw new Error('missing fixture task');
    expect(() => applyTaskPatch(source, { upsert: [first, { ...first }] })).toThrow(/重复/);
  });

  it('rejects invalid YAML, schema, priority, date, and missing stable IDs', () => {
    expect(() => parseTasks(fixture().replace('project: p_ABC234', 'project: [bad'))).toThrow(VaultFormatError);
    expect(() => parseTasks(fixture().replace('schema: 1', 'schema: 2'))).toThrow(/schema/);
    expect(() => parseTasks(fixture().replace('[pri:: high]', '[pri:: urgent]'))).toThrow(/pri/);
    expect(() => parseTasks(fixture().replace('[due:: 2026-12-01]', '[due:: 2026-02-30]'))).toThrow(/due/);
    expect(() => parseTasks(fixture().replace(' ^t_CCC4444', ''))).toThrow(/block id/);
    expect(() => applyTaskPatch(fixture().replace('schema: 1', 'schema: 9'), { remove: [] })).toThrow(VaultFormatError);
  });

  it('rejects edits to unknown inline fields and stale parsed input', () => {
    const source = fixture();
    const parsed = parseTasks(source);
    const first = parsed.data[0];
    if (!first) throw new Error('missing fixture task');
    expect(() => applyTaskPatch(source, {
      upsert: [{ ...first, extraFields: ['[area:: changed]'] }],
    })).toThrow(/只读/);
    expect(() => applyTaskPatch(`${source}\n`, parsed, { remove: [] })).toThrow(/不一致/);
  });

  it('adds tasks to an empty task body and preserves final-newline state', () => {
    const withFinal = [
      '---', 'labkit: tasks', 'schema: 1', 'project: p_ABC234', '---', '# Tasks', '',
    ].join('\n');
    const added: TaskItem = { id: 't_EMPTY999', title: 'First', done: false, priority: 'normal', due: '' };
    const result = applyTaskPatch(withFinal, { upsert: [added] });
    expect(result.endsWith('\n')).toBe(true);
    expect(parseTasks(result).data).toEqual([added]);

    const withoutFinal = withFinal.replace(/\n$/, '');
    const noFinalResult = applyTaskPatch(withoutFinal, { upsert: [added] });
    expect(noFinalResult.endsWith('\n')).toBe(false);
    expect(parseTasks(noFinalResult).data).toEqual([added]);
  });

  it('preserves a missing final newline when deleting the last or all trailing tasks', () => {
    const source = [
      '---', 'labkit: tasks', 'schema: 1', 'project: p_ABC234', '---', '# Tasks', '',
      '- [ ] One ^t_ONE1111',
      '- [ ] Two ^t_TWO2222',
    ].join('\n');
    const oneDeleted = applyTaskPatch(source, { remove: ['t_TWO2222'] });
    expect(oneDeleted.endsWith('\n')).toBe(false);
    expect(parseTasks(oneDeleted).data.map(task => task.id)).toEqual(['t_ONE1111']);

    const allDeleted = applyTaskPatch(source, { remove: ['t_ONE1111', 't_TWO2222'] });
    expect(allDeleted.endsWith('\n')).toBe(false);
    expect(parseTasks(allDeleted).data).toEqual([]);

    const replacement: TaskItem = { id: 't_NEW3333', title: 'Replacement', done: false, priority: 'normal', due: '' };
    const replaced = applyTaskPatch(source, {
      remove: ['t_TWO2222'],
      upsert: [replacement],
      afterId: 't_ONE1111',
    });
    expect(replaced.endsWith('\n')).toBe(false);
    expect(parseTasks(replaced).data.map(task => task.id)).toEqual(['t_ONE1111', 't_NEW3333']);
  });

  it('uses injected IDs only through the ID factory, never while patching existing tasks', () => {
    const generated = newTaskId(() => 0);
    expect(generated).toMatch(/^t_[A-Z2-7]+$/);
    const source = fixture();
    const patched = applyTaskPatch(source, { remove: ['t_CCC4444'] });
    expect(parseTasks(patched).data.map(task => task.id)).toEqual(['t_AAA2222', 't_BBB3333']);
  });
});
