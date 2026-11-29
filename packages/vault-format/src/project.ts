import { applySourceEdits, documentRanges, findH1, isPlainObject, parseFrontmatter } from './source';
import { deepEqual, patchFrontmatterFields } from './patch';
import { PROJECT_KEYS, validateHeader, validateProjectData } from './validation';
import { VaultFormatError } from './types';
import type { MarkdownPatch, ParsedDocument, ProjectData, SourceText } from './types';

export type ProjectPatch = MarkdownPatch<ProjectData> | Partial<ProjectData>;

export function parseProject(source: SourceText): ParsedDocument<ProjectData> {
  const fm = parseFrontmatter(source);
  validateHeader(fm.values, 'project');
  const data = validateProjectData(fm.values);
  const ranges = documentRanges(fm);
  const heading = findH1(fm);
  if (heading) ranges.heading = heading;
  return { data, source, ranges };
}

function patchEnvelope(value: unknown): value is MarkdownPatch<ProjectData> {
  return isPlainObject(value) && ('data' in value || 'set' in value || 'frontmatter' in value);
}

function assertKnownPatch(value: unknown): asserts value is Partial<ProjectData> {
  if (!isPlainObject(value)) throw new VaultFormatError('INVALID_PATCH', 'project patch 必须是对象。');
  for (const key of Object.keys(value)) {
    if (!(PROJECT_KEYS as readonly string[]).includes(key)) {
      throw new VaultFormatError('INVALID_PATCH', `project patch 不支持字段：${key}。`);
    }
    if (value[key] === undefined) {
      throw new VaultFormatError('INVALID_PATCH', `project patch 字段 ${key} 不能是 undefined。`);
    }
  }
}

function targetData(original: ProjectData, patch: ProjectPatch): ProjectData {
  const envelope = patchEnvelope(patch) ? patch : { data: patch as Partial<ProjectData> };
  if (patchEnvelope(patch)) {
    for (const key of Object.keys(patch)) {
      if (key !== 'data' && key !== 'set' && key !== 'frontmatter') {
        throw new VaultFormatError('INVALID_PATCH', `project patch 不支持字段：${key}。`);
      }
    }
  }
  assertKnownPatch(envelope.data ?? {});
  assertKnownPatch(envelope.set ?? {});
  if (envelope.frontmatter !== undefined) assertKnownPatch(envelope.frontmatter);
  return validateProjectData({
    ...original,
    ...envelope.data,
    ...envelope.set,
    ...envelope.frontmatter,
  });
}

export function patchProject(source: SourceText, parsed: ParsedDocument<ProjectData>, patch?: ProjectPatch): string;
export function patchProject(source: SourceText, patch: ProjectPatch): string;
export function patchProject(parsed: ParsedDocument<ProjectData>, patch: ProjectPatch): string;
export function patchProject(
  sourceOrParsed: SourceText | ParsedDocument<ProjectData>,
  parsedOrPatch: ParsedDocument<ProjectData> | ProjectPatch,
  maybePatch?: ProjectPatch,
): string {
  const usingParsedSource = typeof sourceOrParsed !== 'string';
  const source = usingParsedSource ? sourceOrParsed.source : sourceOrParsed;
  const suppliedParsed = usingParsedSource ? sourceOrParsed : parsedOrPatch as ParsedDocument<ProjectData>;
  const isParsed = !usingParsedSource && typeof parsedOrPatch === 'object'
    && parsedOrPatch !== null && 'data' in parsedOrPatch && 'ranges' in parsedOrPatch && 'source' in parsedOrPatch;
  const parsed = isParsed ? suppliedParsed : undefined;
  const patch = (usingParsedSource ? parsedOrPatch : isParsed ? maybePatch : parsedOrPatch) as ProjectPatch | undefined
    ?? (parsed ? { data: parsed.data } : undefined);
  if (parsed && parsed.source !== source) {
    throw new VaultFormatError('SOURCE_MISMATCH', 'parsed ProjectDocument 与原始文本不一致，拒绝生成 patch。');
  }
  if (!patch) throw new VaultFormatError('INVALID_PATCH', '缺少 project patch。');

  const original = parseProject(source);
  const target = targetData(original.data, patch);
  let result = patchFrontmatterFields(
    parseFrontmatter(source),
    PROJECT_KEYS.filter(key => !deepEqual(original.data[key], target[key]))
      .map(key => ({ key, value: target[key] })),
  );

  if (target.title !== original.data.title) {
    const heading = findH1(parseFrontmatter(result));
    if (heading) {
      result = applySourceEdits(result, [{
        start: heading.textStart,
        end: heading.textEnd,
        replacement: target.title,
      }]);
    }
  }

  const verified = parseProject(result);
  if (!deepEqual(verified.data, target)) {
    throw new VaultFormatError('INVALID_PATCH', 'project patch 后的值与目标不一致，拒绝返回。');
  }
  return result;
}

/** Return the trimmed, space-joined text of an exact level-2 section. */
export function sectionText(body: string, heading: string): string {
  const wanted = heading.trim();
  if (!wanted) return '';
  const lines = body.split(/\r\n|\n/);
  const start = lines.findIndex(line => {
    const match = /^[ \t]{0,3}##[ \t]+(.*?)[ \t]*$/.exec(line);
    return match?.[1]?.trim() === wanted;
  });
  if (start < 0) return '';
  const output: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (/^[ \t]{0,3}#{1,2}[ \t]+/.test(line)) break;
    if (line.trim()) output.push(line.trim());
  }
  return output.join(' ').trim();
}

/** Return the raw Markdown of an exact level-2 section, retaining sub-headings and blank lines. */
export function sectionMarkdown(body: string, heading: string): string {
  const wanted = heading.trim();
  if (!wanted) return '';
  const lines = body.split(/\r\n|\n|\r/);
  const start = lines.findIndex(line => {
    const match = /^[ \t]{0,3}##[ \t]+(.*?)[ \t]*$/.exec(line);
    return match?.[1]?.trim() === wanted;
  });
  if (start < 0) return '';
  const output: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (/^[ \t]{0,3}#{1,2}[ \t]+/.test(line)) break;
    output.push(line);
  }
  return output.join('\n').trim();
}
