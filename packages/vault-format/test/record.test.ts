import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VaultFormatError, parseRecord, patchRecord } from '../src/index';
import type { RecordData } from '../src/index';

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

function bodyOf(source: string): string {
  const clean = source.replace(/^\uFEFF/, '');
  const match = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(clean);
  return match ? clean.slice(match[0].length) : clean;
}

describe('record markdown lossless parsing and patching', () => {
  it('parses file refs and retains unknown nested fields', () => {
    const parsed = parseRecord(fixture('record.md'));
    expect(parsed.data).toMatchObject({
      id: 'r_REC1234',
      project: 'p_ABC234',
      type: 'experiment',
      date: '2026-11-29',
      title: 'Record: title',
      tags: ['one', 'two'],
    });
    expect(parsed.data.files[0]).toMatchObject({
      root: 'self',
      path: 'notes/input.md',
      provenance: { source: 'bench', flags: ['raw', 'reviewed'] },
    });
    expect(parsed.data.files[1]).toMatchObject({ future: { keep: true } });
  });

  it('patches title and file labels without losing comments, quotes, or body text', () => {
    const source = fixture('record.md');
    const parsed = parseRecord(source);
    const files = parsed.data.files.map((file, index) => index === 0 ? { ...file, label: 'Renamed input' } : file);
    const patched = patchRecord(source, parsed, { data: { title: 'New record', type: 'decision', files } });

    expect(patched).toContain('# record frontmatter comment');
    expect(patched).toContain("title: 'New record'");
    expect(patched).toContain('tags: ["one", \'two\'] # tags comment');
    expect(patched).toContain('      source: bench');
    expect(patched).toContain('    future: { keep: true }');
    expect(patched).toContain('futureTop:\n  nested: retained');
    expect(bodyOf(patched)).toBe(bodyOf(source).replace('#   Record H1', '#   New record'));
    expect(parseRecord(patched).data).toMatchObject({ title: 'New record', type: 'decision' });
  });

  it('does not rewrite H1 when only non-title fields change', () => {
    const source = fixture('record.md');
    const patched = patchRecord(source, { type: 'note' });
    expect(bodyOf(patched).split(/\r?\n/)[0]).toBe('#   Record H1   ');
  });

  it('adds and removes file refs while preserving unrelated nested fields', () => {
    const source = fixture('record.md');
    const parsed = parseRecord(source);
    const files = [
      parsed.data.files[0],
      { root: 'root_NEW1234', path: 'new/file.txt', label: 'New', extra: { retained: true } },
    ];
    const patched = patchRecord(source, { files });
    expect(parseRecord(patched).data.files).toEqual(files);
    expect(patched).toContain('      flags: [raw, reviewed]');
    expect(patched).not.toContain('path: raw/result.csv');
  });

  it('preserves BOM, CRLF, and missing final newline', () => {
    const source = `\uFEFF${fixture('record.md').replace(/\n/g, '\r\n').replace(/\r\n$/, '')}`;
    const patched = patchRecord(source, { type: 'note' });
    expect(patched.startsWith('\uFEFF')).toBe(true);
    expect(patched).not.toMatch(/(?<!\r)\n/);
    expect(patched.endsWith('\n')).toBe(false);
    expect(bodyOf(patched)).toBe(bodyOf(source));
  });

  it('keeps values stable through parse → patch → parse', () => {
    const source = fixture('record.md');
    const parsed = parseRecord(source);
    const target: RecordData = { ...parsed.data, date: '2026-12-01', tags: ['one', 'three'] };
    const patched = patchRecord(source, parsed, { data: target });
    expect(parseRecord(patched).data).toEqual(target);
  });

  it('rejects invalid YAML, schema, type, date, project, and file root', () => {
    const source = fixture('record.md');
    expect(() => parseRecord(source.replace('date: 2026-11-29', 'date: [bad'))).toThrow(VaultFormatError);
    expect(() => parseRecord(source.replace('schema: 1', 'schema: 0'))).toThrow(/schema/);
    expect(() => parseRecord(source.replace('type: experiment', 'type: invalid'))).toThrow(/type/);
    expect(() => parseRecord(source.replace('date: 2026-11-29', 'date: 2026-02-30'))).toThrow(/date/);
    expect(() => parseRecord(source.replace('project: p_ABC234', 'project: bad'))).toThrow(/project/);
    expect(() => parseRecord(source.replace('root: self', 'root: bad'))).toThrow(/root/);
    expect(() => patchRecord(source.replace('schema: 1', 'schema: 2'), { title: 'x' })).toThrow(VaultFormatError);
  });

  it('rejects stale parsed input', () => {
    const source = fixture('record.md');
    const parsed = parseRecord(source);
    expect(() => patchRecord(`${source}\n`, parsed, { title: 'x' })).toThrow(/不一致/);
  });
});
