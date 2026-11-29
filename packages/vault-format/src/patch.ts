import { stringify, Scalar } from 'yaml';
import type { Node } from 'yaml';
import { isScalar } from 'yaml';
import {
  applySourceEdits,
  blockEndOffset,
  isAliasNode,
  isMapNode,
  isPlainObject,
  isSequenceNode,
  lineAt,
  pairKey,
  rangeOf,
} from './source';
import type { FrontmatterDocument, SourceEdit } from './source';
import { VaultFormatError } from './types';

export type { SourceEdit } from './source';

class EditCollector {
  readonly edits: SourceEdit[] = [];
  readonly insertions = new Map<number, string[]>();

  replace(start: number, end: number, replacement: string): void {
    this.edits.push({ start, end, replacement });
  }

  insert(offset: number, replacement: string): void {
    const entries = this.insertions.get(offset) ?? [];
    entries.push(replacement);
    this.insertions.set(offset, entries);
  }

  apply(source: string): string {
    const edits: SourceEdit[] = [...this.edits];
    for (const [offset, replacements] of this.insertions) {
      edits.push({ start: offset, end: offset, replacement: replacements.join('') });
    }
    return applySourceEdits(source, edits);
  }
}

export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => deepEqual(value, right[index]));
  }
  if (isPlainObject(left) || isPlainObject(right)) {
    if (!isPlainObject(left) || !isPlainObject(right)) return false;
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return leftKeys.length === rightKeys.length
      && leftKeys.every(key => Object.prototype.hasOwnProperty.call(right, key) && deepEqual(left[key], right[key]));
  }
  return false;
}

function stripFinalNewline(value: string): string {
  return value.endsWith('\n') ? value.slice(0, -1) : value;
}

function serializeScalar(node: Node | undefined, value: unknown): string {
  if (isScalar(node) && typeof value === 'string') {
    const type = node.type;
    if (type === Scalar.QUOTE_SINGLE || type === Scalar.QUOTE_DOUBLE) {
      return stripFinalNewline(stringify(value, { lineWidth: 0, defaultStringType: type }));
    }
  }
  return stripFinalNewline(stringify(value, { lineWidth: 0, collectionStyle: 'flow' }));
}

function serializeBlock(value: unknown): string {
  return stripFinalNewline(stringify(value, { lineWidth: 0 }));
}

function identityOf(value: unknown): string | undefined {
  if (!isPlainObject(value)) return undefined;
  if (typeof value.id === 'string') return `id:${value.id}`;
  if (typeof value.root === 'string' && typeof value.path === 'string') return `file:${value.root}\u0000${value.path}`;
  return undefined;
}

function leadingIndent(fm: FrontmatterDocument, offset: number): string {
  const line = lineAt(fm.lines, offset);
  return line?.text.match(/^[ \t]*/)?.[0] ?? '';
}

function keyIndent(fm: FrontmatterDocument, offset: number): string {
  const line = lineAt(fm.lines, offset);
  if (!line) return '';
  const column = Math.max(0, offset - line.start);
  return line.text.slice(0, column).match(/[ \t]*$/)?.[0] ?? '';
}

function renderSequenceItem(value: unknown, indent: string, eol: string): string {
  const rendered = serializeBlock(value);
  const lines = rendered.split('\n');
  const first = lines.shift() ?? '';
  return [`${indent}- ${first}`, ...lines.map(line => `${indent}  ${line}`)].join(eol) + eol;
}

function renderMapField(key: string, value: unknown, indent: string, eol: string): string {
  const rendered = serializeBlock({ [key]: value });
  return rendered.split('\n').map(line => `${indent}${line}`).join(eol) + eol;
}

function patchMap(
  fm: FrontmatterDocument,
  node: import('yaml').YAMLMap<Node, Node>,
  current: Record<string, unknown>,
  next: Record<string, unknown>,
  collector: EditCollector,
  deletable: ReadonlySet<string>,
): void {
  const pairs = new Map<string, { pair: import('yaml').Pair<Node, Node>; index: number }>();
  node.items.forEach((pair, index) => {
    const key = pairKey(pair);
    if (key !== undefined) pairs.set(key, { pair, index });
  });

  for (const [key, value] of Object.entries(next)) {
    const found = pairs.get(key);
    if (!found) {
      if (!Object.prototype.hasOwnProperty.call(current, key)) {
        const first = node.items.find(pair => pair.key && isScalar(pair.key) && pair.key.range);
        const offset = first?.key && isScalar(first.key) && first.key.range
          ? keyIndent(fm, first.key.range[0])
          : leadingIndent(fm, rangeOf(node)[0]);
        collector.insert(blockEndOffset(fm.lines, rangeOf(node)[1]), renderMapField(key, value, offset, fm.eol));
      }
      continue;
    }
    if (!found.pair.value) continue;
    const oldValue = current[key];
    if (!deepEqual(oldValue, value)) {
      patchNode(fm, found.pair.value, oldValue, value, collector, deletable);
    }
  }

  for (const key of Object.keys(current)) {
    if (Object.prototype.hasOwnProperty.call(next, key) || !deletable.has(key)) continue;
    const found = pairs.get(key);
    if (!found?.pair.key?.range) continue;
    const start = lineAt(fm.lines, found.pair.key.range[0])?.start ?? found.pair.key.range[0];
    const nextPair = node.items[found.index + 1];
    const nextKey = nextPair?.key;
    const end = nextKey && isScalar(nextKey) && nextKey.range
      ? lineAt(fm.lines, nextKey.range[0])?.start ?? nextKey.range[0]
      : blockEndOffset(fm.lines, rangeOf(node)[1]);
    collector.replace(start, end, '');
  }
}

function patchSequence(
  fm: FrontmatterDocument,
  node: import('yaml').YAMLSeq<Node>,
  current: unknown[],
  next: unknown[],
  collector: EditCollector,
  deletable: ReadonlySet<string>,
): void {
  const identified = current.every(value => identityOf(value) !== undefined)
    && next.every(value => identityOf(value) !== undefined);
  if (identified) {
    const currentIds = current.map(identityOf);
    const nextIds = next.map(identityOf);
    const retainedOrder = nextIds.filter(id => currentIds.includes(id ?? ''));
    const currentRetainedOrder = currentIds.filter(id => nextIds.includes(id ?? ''));
    if (!deepEqual(retainedOrder, currentRetainedOrder)) {
      throw new VaultFormatError('INVALID_PATCH', 'roots/files 的无损 patch 不支持重排；请保持现有顺序。');
    }
  }

  if (node.flow && current.length !== next.length) {
    const source = fm.source.slice(rangeOf(node)[0], rangeOf(node)[1]);
    if (/[#&*]/.test(source)) {
      throw new VaultFormatError('INVALID_PATCH', '带注释或锚点的 flow 集合不支持增删，拒绝生成有损 patch。');
    }
    collector.replace(rangeOf(node)[0], rangeOf(node)[1], serializeScalar(node, next));
    return;
  }

  const targetByIdentity = new Map<string, number>();
  next.forEach((value, index) => {
    const id = identityOf(value);
    if (id !== undefined) targetByIdentity.set(id, index);
  });
  const matched = new Set<number>();
  node.items.forEach((item, index) => {
    const oldValue = current[index];
    const id = identityOf(oldValue);
    const targetIndex = id === undefined ? index : targetByIdentity.get(id);
    if (targetIndex === undefined || targetIndex >= next.length || oldValue === undefined) {
      const start = lineAt(fm.lines, rangeOf(item)[0])?.start ?? rangeOf(item)[0];
      const following = node.items[index + 1];
      const end = following
        ? lineAt(fm.lines, rangeOf(following)[0])?.start ?? rangeOf(following)[0]
        : blockEndOffset(fm.lines, rangeOf(node)[1]);
      collector.replace(start, end, '');
      return;
    }
    matched.add(targetIndex);
    const value = next[targetIndex];
    if (!deepEqual(oldValue, value)) patchNode(fm, item, oldValue, value, collector, deletable);
  });

  if (matched.size === next.length) return;
  if (node.flow) {
    const source = fm.source.slice(rangeOf(node)[0], rangeOf(node)[1]);
    if (/[#&*]/.test(source)) {
      throw new VaultFormatError('INVALID_PATCH', '带注释或锚点的 flow 集合不支持增删，拒绝生成有损 patch。');
    }
    collector.replace(rangeOf(node)[0], rangeOf(node)[1], serializeScalar(node, next));
    return;
  }
  const firstItem = node.items[0];
  const indent = firstItem ? leadingIndent(fm, rangeOf(firstItem)[0]) : '';
  const offset = blockEndOffset(fm.lines, rangeOf(node)[1]);
  next.forEach((value, index) => {
    if (!matched.has(index)) collector.insert(offset, renderSequenceItem(value, indent, fm.eol));
  });
}

function patchNode(
  fm: FrontmatterDocument,
  node: Node,
  current: unknown,
  next: unknown,
  collector: EditCollector,
  deletable: ReadonlySet<string>,
): void {
  if (deepEqual(current, next)) return;
  if (isAliasNode(node)) {
    throw new VaultFormatError('INVALID_PATCH', '已知字段使用 YAML alias；拒绝修改别名本身。');
  }
  const [start, valueEnd] = rangeOf(node);
  if (isMapNode(node) && isPlainObject(current) && isPlainObject(next)) {
    patchMap(fm, node, current, next, collector, deletable);
    return;
  }
  if (isSequenceNode(node) && Array.isArray(current) && Array.isArray(next)) {
    patchSequence(fm, node, current, next, collector, deletable);
    return;
  }
  let replacement = serializeScalar(node, next);
  if (start === valueEnd && fm.source[start - 1] === ':') replacement = ` ${replacement}`;
  collector.replace(start, valueEnd, replacement);
}

/** Patch only changed known frontmatter values; the original document is never stringified. */
export function patchFrontmatterFields(
  fm: FrontmatterDocument,
  updates: readonly { key: string; value: unknown }[],
): string {
  const collector = new EditCollector();
  const inserted: string[] = [];
  for (const update of updates) {
    const current = fm.values[update.key];
    if (deepEqual(current, update.value)) continue;
    const node = fm.nodes.get(update.key);
    if (node) {
      patchNode(fm, node, current, update.value, collector, new Set(['label']));
    } else {
      inserted.push(serializeBlock({ [update.key]: update.value }).replace(/\n/g, fm.eol));
    }
  }
  if (inserted.length > 0) {
    const needsSeparator = fm.yamlEnd > fm.yamlStart && !fm.source.slice(fm.yamlStart, fm.yamlEnd).endsWith('\n');
    collector.insert(fm.yamlEnd, `${needsSeparator ? fm.eol : ''}${inserted.join(fm.eol)}${fm.eol}`);
  }
  return collector.apply(fm.source);
}
