import { parseDocument } from 'yaml';
import type { Document, Node } from 'yaml';
import { isAlias, isMap, isScalar, isSeq } from 'yaml';
import type { Pair } from 'yaml';
import { VaultFormatError } from './types';
import type { DocumentRanges, FieldRanges, HeadingRanges, SourceRange } from './types';

export interface SourceEdit extends SourceRange {
  replacement: string;
}

export interface SourceLine {
  start: number;
  contentEnd: number;
  end: number;
  text: string;
  eol: string;
}

export interface FrontmatterDocument {
  source: string;
  bomLength: number;
  eol: string;
  yamlStart: number;
  yamlEnd: number;
  bodyStart: number;
  lines: SourceLine[];
  doc: Document;
  map: import('yaml').YAMLMap<Node, Node>;
  values: Record<string, unknown>;
  nodes: Map<string, Node>;
}

export function sourceLines(source: string, start = 0, end = source.length): SourceLine[] {
  const lines: SourceLine[] = [];
  let cursor = start;
  while (cursor < end) {
    let contentEnd = cursor;
    let lineEnd = end;
    let eol = '';
    while (contentEnd < end) {
      if (source[contentEnd] === '\n') {
        eol = '\n';
        lineEnd = contentEnd + 1;
        break;
      }
      if (source[contentEnd] === '\r' && source[contentEnd + 1] === '\n') {
        eol = '\r\n';
        lineEnd = contentEnd + 2;
        break;
      }
      if (source[contentEnd] === '\r') {
        eol = '\r';
        lineEnd = contentEnd + 1;
        break;
      }
      contentEnd += 1;
    }
    lines.push({ start: cursor, contentEnd, end: lineEnd, text: source.slice(cursor, contentEnd), eol });
    cursor = lineEnd;
  }
  return lines;
}

export function lineAt(lines: readonly SourceLine[], offset: number): SourceLine | undefined {
  return lines.find(line => offset >= line.start && offset <= line.end);
}

export function blockEndOffset(lines: readonly SourceLine[], offset: number): number {
  const line = lineAt(lines, offset);
  if (!line) return offset;
  if (line.start === offset && offset > 0) {
    const previous = lines.find(candidate => candidate.end === offset);
    if (previous) return previous.end;
  }
  return line.end;
}

function yamlError(message: string, cause?: unknown): VaultFormatError {
  return new VaultFormatError('INVALID_YAML', message, { cause });
}

function offsetNodeRanges(node: Node | null | undefined, offset: number, seen = new Set<Node>()): void {
  if (!node || seen.has(node)) return;
  seen.add(node);
  if (node.range) {
    node.range = [node.range[0] + offset, node.range[1] + offset, node.range[2] + offset];
  }
  if (isMap(node)) {
    for (const pair of node.items) offsetNodeRanges(pair.key as Node, offset, seen);
    for (const pair of node.items) offsetNodeRanges(pair.value as Node | null, offset, seen);
  } else if (isSeq(node)) {
    for (const item of node.items) offsetNodeRanges(item as Node, offset, seen);
  }
}

export function parseFrontmatter(source: string): FrontmatterDocument {
  if (typeof source !== 'string') {
    throw new VaultFormatError('INVALID_FIELD', 'Markdown source must be a string.');
  }
  const bomLength = source.startsWith('\uFEFF') ? 1 : 0;
  const eol = source.slice(bomLength).includes('\r\n') ? '\r\n' : '\n';
  const lines = sourceLines(source, bomLength);
  const opening = lines[0];
  if (!opening || !/^---[ \t]*$/.test(opening.text)) {
    throw new VaultFormatError('INVALID_SCHEMA', 'Markdown 缺少 YAML frontmatter（必须以 --- 开头）。');
  }
  const closingIndex = lines.findIndex((line, index) => index > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line.text));
  if (closingIndex < 0) {
    throw yamlError('YAML frontmatter 未闭合。');
  }
  const closing = lines[closingIndex];
  if (!closing) throw yamlError('YAML frontmatter 未闭合。');
  const yamlStart = opening.end;
  const yamlEnd = closing.start;
  const raw = source.slice(yamlStart, yamlEnd);
  let doc: Document;
  try {
    doc = parseDocument(raw, { keepSourceTokens: true, uniqueKeys: true, prettyErrors: true });
  } catch (error) {
    throw yamlError(`YAML frontmatter 解析失败：${error instanceof Error ? error.message : String(error)}`, error);
  }
  if (doc.errors.length > 0) {
    const detail = doc.errors.map(error => error.message).join('; ');
    throw yamlError(`YAML frontmatter 解析失败：${detail}`, doc.errors[0]);
  }
  if (!doc.contents || !isMap(doc.contents)) {
    throw new VaultFormatError('INVALID_SCHEMA', 'YAML frontmatter 顶层必须是映射。');
  }
  offsetNodeRanges(doc.contents, yamlStart);
  let values: unknown;
  try {
    values = doc.toJS({ maxAliasCount: 1000 });
  } catch (error) {
    throw yamlError(`YAML frontmatter 无法解析别名或标签：${error instanceof Error ? error.message : String(error)}`, error);
  }
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new VaultFormatError('INVALID_SCHEMA', 'YAML frontmatter 顶层必须是映射。');
  }
  const nodes = new Map<string, Node>();
  for (const pair of doc.contents.items) {
    if (isScalar(pair.key) && typeof pair.key.value === 'string' && pair.value) {
      nodes.set(pair.key.value, pair.value as Node);
    }
  }
  // Line ending detection never rewrites source.
  return {
    source,
    bomLength,
    eol,
    yamlStart,
    yamlEnd,
    bodyStart: closing.end,
    lines,
    doc,
    map: doc.contents as import('yaml').YAMLMap<Node, Node>,
    values: values as Record<string, unknown>,
    nodes,
  };
}

export function documentRanges(fm: FrontmatterDocument): DocumentRanges {
  const fields: Record<string, FieldRanges> = {};
  for (const pair of fm.map.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string' || !pair.value?.range || !pair.key.range) continue;
    fields[pair.key.value] = {
      key: { start: pair.key.range[0], end: pair.key.range[1] },
      value: { start: pair.value.range[0], end: pair.value.range[1] },
    };
  }
  const opening = fm.lines[0];
  const closing = fm.lines.find(line => line.start === fm.yamlEnd);
  return {
    frontmatter: {
      start: opening?.start ?? fm.bomLength,
      end: closing?.end ?? fm.bodyStart,
      yamlStart: fm.yamlStart,
      yamlEnd: fm.yamlEnd,
    },
    body: { start: fm.bodyStart, end: fm.source.length },
    fields,
  };
}

export function findH1(fm: FrontmatterDocument): HeadingRanges | undefined {
  for (const line of fm.lines.filter(candidate => candidate.start >= fm.bodyStart)) {
    if (!line.text.trim()) continue;
    const match = /^[ \t]{0,3}(#{1,6})([ \t]+)(.*)$/.exec(line.text);
    if (!match || match[1]?.length !== 1) return undefined;
    const prefixLength = (match[1]?.length ?? 0) + (match[2]?.length ?? 0) + (line.text.match(/^[ \t]{0,3}/)?.[0].length ?? 0);
    let textEnd = line.text.length;
    while (textEnd > prefixLength && /[ \t]/.test(line.text[textEnd - 1] ?? '')) textEnd -= 1;
    const closing = /[ \t]+#+[ \t]*$/.exec(line.text.slice(prefixLength, textEnd));
    if (closing && closing.index !== undefined) textEnd = prefixLength + closing.index;
    return {
      start: line.start,
      end: line.contentEnd,
      textStart: line.start + prefixLength,
      textEnd: line.start + textEnd,
    };
  }
  return undefined;
}

export function pairKey(pair: Pair<unknown, unknown>): string | undefined {
  return isScalar(pair.key) && typeof pair.key.value === 'string' ? pair.key.value : undefined;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isAliasNode(node: Node): node is import('yaml').Alias {
  return isAlias(node);
}

export function isSequenceNode(node: Node): node is import('yaml').YAMLSeq<Node> {
  return isSeq(node);
}

export function isMapNode(node: Node): node is import('yaml').YAMLMap<Node, Node> {
  return isMap(node);
}

export function rangeOf(node: Node): [number, number, number] {
  if (!node.range) throw new VaultFormatError('INVALID_PATCH', 'YAML 节点缺少源区间，无法生成局部 patch。');
  return node.range;
}

export function applySourceEdits(source: string, edits: readonly SourceEdit[]): string {
  const ordered = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    const current = ordered[index];
    if (previous && current && current.end > previous.start && !(current.start === current.end && current.end === previous.start)) {
      throw new VaultFormatError('INVALID_PATCH', '生成的源区间互相重叠，拒绝写入。');
    }
  }
  let result = source;
  for (const edit of ordered) {
    if (edit.start < 0 || edit.end < edit.start || edit.end > source.length) {
      throw new VaultFormatError('INVALID_PATCH', '生成的源区间超出原文范围。');
    }
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
  }
  return result;
}
