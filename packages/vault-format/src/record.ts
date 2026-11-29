import { documentRanges, findH1, isPlainObject, parseFrontmatter } from './source';
import { applySourceEdits } from './source';
import { deepEqual, patchFrontmatterFields } from './patch';
import { RECORD_KEYS, validateHeader, validateRecordData } from './validation';
import { VaultFormatError } from './types';
import type { MarkdownPatch, ParsedDocument, RecordData, SourceText } from './types';

export type RecordPatch = MarkdownPatch<RecordData> | Partial<RecordData>;

export function parseRecord(source: SourceText): ParsedDocument<RecordData> {
  const fm = parseFrontmatter(source);
  validateHeader(fm.values, 'record');
  const data = validateRecordData(fm.values);
  const ranges = documentRanges(fm);
  const heading = findH1(fm);
  if (heading) ranges.heading = heading;
  return { data, source, ranges };
}

function patchEnvelope(value: unknown): value is MarkdownPatch<RecordData> {
  return isPlainObject(value) && ('data' in value || 'set' in value || 'frontmatter' in value);
}

function assertKnownPatch(value: unknown): asserts value is Partial<RecordData> {
  if (!isPlainObject(value)) throw new VaultFormatError('INVALID_PATCH', 'record patch 必须是对象。');
  for (const key of Object.keys(value)) {
    if (!(RECORD_KEYS as readonly string[]).includes(key)) {
      throw new VaultFormatError('INVALID_PATCH', `record patch 不支持字段：${key}。`);
    }
    if (value[key] === undefined) {
      throw new VaultFormatError('INVALID_PATCH', `record patch 字段 ${key} 不能是 undefined。`);
    }
  }
}

function targetData(original: RecordData, patch: RecordPatch): RecordData {
  const envelope = patchEnvelope(patch) ? patch : { data: patch as Partial<RecordData> };
  if (patchEnvelope(patch)) {
    for (const key of Object.keys(patch)) {
      if (key !== 'data' && key !== 'set' && key !== 'frontmatter') {
        throw new VaultFormatError('INVALID_PATCH', `record patch 不支持字段：${key}。`);
      }
    }
  }
  assertKnownPatch(envelope.data ?? {});
  assertKnownPatch(envelope.set ?? {});
  if (envelope.frontmatter !== undefined) assertKnownPatch(envelope.frontmatter);
  return validateRecordData({
    ...original,
    ...envelope.data,
    ...envelope.set,
    ...envelope.frontmatter,
  });
}

export function patchRecord(source: SourceText, parsed: ParsedDocument<RecordData>, patch?: RecordPatch): string;
export function patchRecord(source: SourceText, patch: RecordPatch): string;
export function patchRecord(parsed: ParsedDocument<RecordData>, patch: RecordPatch): string;
export function patchRecord(
  sourceOrParsed: SourceText | ParsedDocument<RecordData>,
  parsedOrPatch: ParsedDocument<RecordData> | RecordPatch,
  maybePatch?: RecordPatch,
): string {
  const usingParsedSource = typeof sourceOrParsed !== 'string';
  const source = usingParsedSource ? sourceOrParsed.source : sourceOrParsed;
  const suppliedParsed = usingParsedSource ? sourceOrParsed : parsedOrPatch as ParsedDocument<RecordData>;
  const isParsed = !usingParsedSource && typeof parsedOrPatch === 'object'
    && parsedOrPatch !== null && 'data' in parsedOrPatch && 'ranges' in parsedOrPatch && 'source' in parsedOrPatch;
  const parsed = isParsed ? suppliedParsed : undefined;
  const patch = (usingParsedSource ? parsedOrPatch : isParsed ? maybePatch : parsedOrPatch) as RecordPatch | undefined
    ?? (parsed ? { data: parsed.data } : undefined);
  if (parsed && parsed.source !== source) {
    throw new VaultFormatError('SOURCE_MISMATCH', 'parsed RecordDocument 与原始文本不一致，拒绝生成 patch。');
  }
  if (!patch) throw new VaultFormatError('INVALID_PATCH', '缺少 record patch。');

  const original = parseRecord(source);
  const target = targetData(original.data, patch);
  let result = patchFrontmatterFields(
    parseFrontmatter(source),
    RECORD_KEYS.filter(key => !deepEqual(original.data[key], target[key]))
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

  const verified = parseRecord(result);
  if (!deepEqual(verified.data, target)) {
    throw new VaultFormatError('INVALID_PATCH', 'record patch 后的值与目标不一致，拒绝返回。');
  }
  return result;
}
