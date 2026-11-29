import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  VaultFormatError,
  parseProject,
  patchProject,
  sectionText,
} from '../src/index';
import type { ProjectData } from '../src/index';

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

function bodyOf(source: string): string {
  const clean = source.replace(/^\uFEFF/, '');
  const match = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(clean);
  return match ? clean.slice(match[0].length) : clean;
}

const minimalProject = [
  '---',
  'labkit: project',
  'schema: 1',
  'id: p_MIN1234',
  'title: Minimal',
  'slug: minimal',
  'status: planning',
  '---',
  '# Minimal',
  '',
].join('\n');

describe('project markdown lossless parsing and patching', () => {
  it('parses known fields and retains unknown nested root data', () => {
    const parsed = parseProject(fixture('project.md'));
    expect(parsed.data).toMatchObject({
      id: 'p_ABC234',
      title: 'Quoted title',
      status: 'active',
      progress: null,
      tags: ['alpha', 'beta:gamma'],
    });
    expect(parsed.data.roots[0]).toMatchObject({
      id: 'root_ABC234',
      path: 'data/raw',
      label: 'Data root',
      metadata: { owner: 'lab', flags: ['a', 'b'] },
    });
    expect(parsed.data.roots[1]).toMatchObject({ future: { nested: true } });
    expect(parsed.ranges.heading?.textStart).toBeGreaterThan(parsed.ranges.heading?.start ?? 0);
  });

  it('patches fields without round-tripping comments, quotes, anchors, order, or unknown sections', () => {
    const source = fixture('project.md');
    const parsed = parseProject(source);
    const roots = parsed.data.roots.map((root, index) => index === 0 ? { ...root, label: 'Renamed root' } : root);
    const patched = patchProject(source, parsed, { data: { status: 'paused', title: 'New title', roots } });

    expect(patched).toContain('# frontmatter comment stays');
    expect(patched).toContain('status: paused # status comment');
    expect(patched).toContain("stage: 'phase: one'");
    expect(patched).toContain('owner: null');
    expect(patched).toContain('start:\nend: null');
    expect(patched).toContain('tags: &project-tags');
    expect(patched).toContain('  - alpha # tag comment');
    expect(patched).toContain('tagAlias: *project-tags');
    expect(patched).toContain('    metadata:\n      owner: lab\n      flags: [a, b]');
    expect(patched).toContain('    future: { nested: true }');
    expect(patched).toContain('future:\n  nested:\n    keep: yes');
    expect(patched.indexOf('id: p_ABC234')).toBeLessThan(patched.indexOf('title: "New title"'));
    expect(bodyOf(patched)).toBe(bodyOf(source).replace('#    H1 title', '#    New title'));
    expect(parseProject(patched).data).toMatchObject({ status: 'paused', title: 'New title' });
  });

  it('does not rewrite H1 whitespace when title is unchanged', () => {
    const source = fixture('project.md');
    const patched = patchProject(source, { status: 'done' });
    expect(bodyOf(patched).split(/\r?\n/)[0]).toBe('#    H1 title   ');
  });

  it('changes only the H1 text range, including an empty H1', () => {
    const source = minimalProject.replace('# Minimal', '#   ');
    const parsed = parseProject(source);
    const patched = patchProject(source, parsed, { title: 'Filled' });
    expect(bodyOf(patched).split('\n')[0]).toBe('#   Filled');
  });

  it('preserves BOM, CRLF, and a missing final newline', () => {
    const source = fixture('project-crlf-bom.md');
    expect(source.startsWith('\uFEFF')).toBe(true);
    expect(source).toContain('\r\n');
    expect(source.endsWith('\n')).toBe(false);
    const patched = patchProject(source, { status: 'active' });
    expect(patched.startsWith('\uFEFF')).toBe(true);
    expect(patched).not.toMatch(/(?<!\r)\n/);
    expect(patched.endsWith('\n')).toBe(false);
    expect(bodyOf(patched)).toBe(bodyOf(source));
  });

  it('uses CRLF for newly inserted multiline frontmatter fields', () => {
    const source = fixture('project-crlf-bom.md');
    const patched = patchProject(source, {
      tags: ['one', 'two'],
      roots: [{ id: 'root_CRLF999', path: 'data', label: 'CRLF root' }],
    });
    expect(patched).not.toMatch(/(?<!\r)\n/);
    expect(patched.startsWith('\uFEFF')).toBe(true);
    expect(patched.endsWith('\n')).toBe(false);
    expect(parseProject(patched).data.tags).toEqual(['one', 'two']);
    expect(parseProject(patched).data.roots[0]?.label).toBe('CRLF root');
  });

  it('adds and removes roots while keeping unrelated root fields and comments', () => {
    const source = fixture('project.md');
    const parsed = parseProject(source);
    const roots = [
      { ...parsed.data.roots[0], path: 'data/renamed' },
      { id: 'root_NEW1234', path: 'data/new', label: 'New', extra: { keep: 1 } },
    ];
    const patched = patchProject(source, { data: { roots } });
    expect(parseProject(patched).data.roots).toEqual(roots);
    expect(patched).toContain('      owner: lab');
    expect(patched).toContain('tagAlias: *project-tags');
    expect(patched).not.toContain('id: root_DEF567');
  });

  it('deletes an optional nested label without deleting unknown sibling fields', () => {
    const source = fixture('project.md');
    const parsed = parseProject(source);
    const roots = parsed.data.roots.map((root, index) => {
      if (index !== 0) return root;
      const rest = { ...root };
      delete rest.label;
      return rest;
    });
    const patched = patchProject(source, { roots });
    expect(parseProject(patched).data.roots[0]).not.toHaveProperty('label');
    expect(patched).toContain('    metadata:\n      owner: lab');
  });

  it('inserts missing known fields after existing YAML without touching the body', () => {
    const body = bodyOf(minimalProject);
    const patched = patchProject(minimalProject, {
      tags: ['new'],
      roots: [{ id: 'root_NEW1234', path: 'data' }],
    });
    expect(parseProject(patched).data.tags).toEqual(['new']);
    expect(parseProject(patched).data.roots).toEqual([{ id: 'root_NEW1234', path: 'data' }]);
    expect(bodyOf(patched)).toBe(body);
  });

  it('adds and removes tag items without losing the anchor, comments, or alias', () => {
    const source = fixture('project.md');
    const parsed = parseProject(source);
    const expanded = patchProject(source, { tags: [...parsed.data.tags, 'new-tag'] });
    expect(parseProject(expanded).data.tags).toEqual(['alpha', 'beta:gamma', 'new-tag']);
    expect(expanded).toContain('tags: &project-tags');
    expect(expanded).toContain('  - alpha # tag comment');
    expect(expanded).toContain('tagAlias: *project-tags');

    const reduced = patchProject(source, { tags: ['alpha'] });
    expect(parseProject(reduced).data.tags).toEqual(['alpha']);
    expect(reduced).toContain('  - alpha # tag comment');
    expect(reduced).toContain('tagAlias: *project-tags');
  });

  it('keeps parsed values stable through parse → patch → parse', () => {
    const source = fixture('project.md');
    const parsed = parseProject(source);
    const target: ProjectData = { ...parsed.data, status: 'archived', progress: 42 };
    const patched = patchProject(source, parsed, { data: target });
    expect(parseProject(patched).data).toEqual(target);
  });

  it('rejects malformed YAML, duplicate keys, wrong schema, and invalid known fields', () => {
    const badYaml = minimalProject.replace('status: planning', 'status: [unterminated');
    expect(() => parseProject(badYaml)).toThrow(VaultFormatError);
    expect(() => patchProject(badYaml, { status: 'active' })).toThrow(VaultFormatError);

    const duplicate = minimalProject.replace('status: planning', 'status: planning\nstatus: active');
    expect(() => parseProject(duplicate)).toThrow(/重复|already defined|unique/i);

    expect(() => parseProject(minimalProject.replace('schema: 1', 'schema: 2'))).toThrow(/schema/);
    expect(() => parseProject(minimalProject.replace('status: planning', 'status: unknown'))).toThrow(/status/);
    expect(() => parseProject(minimalProject.replace('status: planning', 'status: planning\nprogress: 101'))).toThrow(/progress/);
    expect(() => parseProject(minimalProject.replace('status: planning', "status: planning\nroots:\n  - id: bad\n    path: x"))).toThrow(/root_/);
  });

  it('defaults old project notes to a top-level project', () => {
    const parsed = parseProject(minimalProject);
    expect(parsed.data.kind).toBe('project');
    expect(parsed.data.parent).toBe('');
  });

  it('writes and validates nested stage frontmatter', () => {
    const stage = patchProject(minimalProject, { kind: 'stage', parent: 'p_ABC234' });
    const parsed = parseProject(stage);
    expect(parsed.data.kind).toBe('stage');
    expect(parsed.data.parent).toBe('p_ABC234');
    expect(() => parseProject(minimalProject.replace('status: planning', 'status: planning\nkind: folder'))).toThrow(/kind/);
    expect(() => parseProject(minimalProject.replace('status: planning', 'status: planning\nparent: self'))).toThrow(/parent/);
    expect(() => parseProject(minimalProject.replace('status: planning', 'status: planning\nparent: p_MIN1234'))).toThrow(/自己/);
  });

  it('rejects stale parsed input and invalid patch field names', () => {
    const source = fixture('project.md');
    const parsed = parseProject(source);
    expect(() => patchProject(`${source}\n`, parsed, { status: 'active' })).toThrow(/不一致/);
    expect(() => patchProject(source, { unknown: true } as never)).toThrow(/不支持字段/);
  });
});

describe('sectionText', () => {
  it('finds exact level-2 sections and stops at the next heading', () => {
    const body = '## 下一步\nFirst line\n\nSecond line\n### Child\nstill included\n## Other\nno';
    expect(sectionText(body, '下一步')).toBe('First line Second line ### Child still included');
    expect(sectionText(body, 'Next')).toBe('');
  });
});
