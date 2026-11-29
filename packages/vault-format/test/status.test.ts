import { describe, expect, it } from 'vitest';
import { appendStatusUpdate, parseStatusHeading, parseStatusUpdates, sectionMarkdown } from '../src/index';

const BODY = [
  '# 小鼠肝损伤模型',
  '',
  '## 状态更新',
  '',
  '### 2026-11-29 · 有风险',
  '',
  '**本周进展**：完成 8 周取样。',
  '',
  '**下周计划**：切片扫描与定量。',
  '',
  '**风险与求助**：抗体批次待验证。',
  '',
  '### 2026-11-15 · on_track',
  '',
  '伦理批件已下达。',
  '',
  '## 备注',
  '',
  '不在状态更新内的内容。',
  '',
].join('\n');

describe('parseStatusUpdates', () => {
  it('parses newest-first blocks with Chinese and English health labels', () => {
    const updates = parseStatusUpdates(BODY);
    expect(updates).toHaveLength(2);
    expect(updates[0]).toMatchObject({
      date: '2026-11-29',
      health: 'at_risk',
      label: '有风险',
    });
    expect(updates[0]?.body).toContain('本周进展');
    expect(updates[0]?.body).toContain('风险与求助');
    expect(updates[1]).toMatchObject({ date: '2026-11-15', health: 'on_track' });
  });

  it('stops at the next level-2 heading and ignores blocks without a valid date', () => {
    const body = [
      '## 状态更新',
      '### 草稿',
      '无日期，跳过。',
      '### 2026-02-30 · 正常',
      '非法日期，跳过。',
      '### 2026-11-20 受阻',
      '被阻塞。',
      '## 其他',
      '### 2026-11-21 · 正常',
      '章节外，不解析。',
    ].join('\n');
    expect(parseStatusUpdates(body)).toEqual([
      {
        date: '2026-11-20',
        health: 'off_track',
        label: '受阻',
        body: '被阻塞。',
        lineIndex: 5,
      },
    ]);
  });

  it('keeps unknown labels with a null health instead of dropping the block', () => {
    const updates = parseStatusUpdates('## 状态更新\n### 2026-11-20 · 待观察\n内容\n');
    expect(updates[0]).toMatchObject({ date: '2026-11-20', health: null, label: '待观察' });
  });

  it('returns an empty list when the section is missing or the heading is not level 2', () => {
    expect(parseStatusUpdates('# 标题\n正文')).toEqual([]);
    expect(parseStatusUpdates('### 状态更新\n### 2026-11-20 · 正常\n内容')).toEqual([]);
  });

  it('supports CRLF input', () => {
    const updates = parseStatusUpdates('## 状态更新\r\n### 2026-11-20 · 正常\r\n第一行\r\n第二行\r\n');
    expect(updates[0]?.body).toBe('第一行\n第二行');
  });
});

describe('parseStatusHeading', () => {
  it('accepts several separators and spaced dates', () => {
    expect(parseStatusHeading('2026-11-29 · 正常')).toMatchObject({ date: '2026-11-29', health: 'on_track' });
    expect(parseStatusHeading('2026-11-29 - At Risk')).toMatchObject({ health: 'at_risk' });
    expect(parseStatusHeading('2026-11-29 正常')).toMatchObject({ health: 'on_track' });
    expect(parseStatusHeading('2026-11-29')).toMatchObject({ date: '2026-11-29', health: null, label: '' });
  });

  it('rejects invalid calendar dates', () => {
    expect(parseStatusHeading('2026-13-01 · 正常')).toBeNull();
    expect(parseStatusHeading('下周 · 正常')).toBeNull();
  });
});

describe('appendStatusUpdate', () => {
  it('inserts the newest block directly below the section heading and keeps other content byte-identical', () => {
    const source = BODY;
    const next = appendStatusUpdate(source, {
      date: '2026-12-06',
      health: 'on_track',
      body: '**本周进展**：完成定量。',
    });
    expect(next.indexOf('### 2026-12-06 · 正常')).toBeGreaterThan(next.indexOf('## 状态更新'));
    expect(next.indexOf('### 2026-12-06 · 正常')).toBeLessThan(next.indexOf('### 2026-11-29 · 有风险'));
    expect(next).toContain('### 2026-11-29 · 有风险');
    expect(next).toContain('## 备注\n\n不在状态更新内的内容。\n');
    expect(parseStatusUpdates(next)).toHaveLength(3);
    expect(parseStatusUpdates(next)[0]?.date).toBe('2026-12-06');
  });

  it('creates the section when missing, preserving the original text', () => {
    const source = '# 课题\n\n## 目标\n\n做点研究。\n';
    const next = appendStatusUpdate(source, { date: '2026-11-29', health: 'at_risk', body: '进度落后。' });
    expect(next.startsWith(source)).toBe(true);
    expect(next).toContain('\n## 状态更新\n\n### 2026-11-29 · 有风险\n\n进度落后。\n');
    expect(parseStatusUpdates(next)).toHaveLength(1);
  });

  it('appends a section even when the document has no trailing newline', () => {
    const next = appendStatusUpdate('# 课题', { date: '2026-11-29', health: 'on_track', body: '正常推进。' });
    expect(next).toContain('# 课题\n\n## 状态更新');
  });

  it('preserves CRLF line endings', () => {
    const source = '# 课题\r\n\r\n## 状态更新\r\n\r\n### 2026-11-01 · 正常\r\n旧内容\r\n';
    const next = appendStatusUpdate(source, { date: '2026-11-29', health: 'on_track', body: '新内容' });
    expect(next.includes('\n') && !next.includes('\r\n')).toBe(false);
    expect(next.includes('### 2026-11-29 · 正常\r\n\r\n新内容\r\n')).toBe(true);
    expect(parseStatusUpdates(next)).toHaveLength(2);
  });

  it('rejects invalid dates and empty bodies', () => {
    expect(() => appendStatusUpdate('# 课题\n', { date: '2026-02-30', health: 'on_track', body: 'x' })).toThrow(/日期/);
    expect(() => appendStatusUpdate('# 课题\n', { date: '2026-11-29', health: 'on_track', body: '  ' })).toThrow(/正文/);
  });
});

describe('sectionMarkdown', () => {
  it('returns raw section Markdown including sub-headings and blank lines', () => {
    const body = [
      '## 结题复盘',
      '',
      '### 结论',
      '达到预期。',
      '',
      '### 主要产出',
      '- 论文一篇',
      '',
      '## 其他',
      '忽略',
    ].join('\n');
    expect(sectionMarkdown(body, '结题复盘')).toBe('### 结论\n达到预期。\n\n### 主要产出\n- 论文一篇');
    expect(sectionMarkdown(body, '不存在')).toBe('');
  });
});
