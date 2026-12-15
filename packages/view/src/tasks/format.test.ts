import type { TaskLast } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { createT } from '../i18n';
import { agentInfo, agentRun } from '../test/records';
import {
  formatCost,
  formatDateTime,
  formatDuration,
  formatFinishedAt,
  formatRelative,
  isSameDay,
  lastText,
  modelLabel,
  progressOf,
} from './format';

const ko = createT('ko');
const en = createT('en');

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * All times are displayed in UTC and converted to UTC, ensuring independence from the time zone of the machine
 * running the tests
 */
const NOW = Date.parse('2026-12-13T09:00:00.000Z');
const before = (ms: number) => new Date(NOW - ms).toISOString();

describe('formatDateTime', () => {
  it('writes date and time in app language', () => {
    const at = '2026-12-11T09:05:00.000Z';

    const koText = formatDateTime(at, 'ko', 'UTC');
    const enText = formatDateTime(at, 'en', 'UTC');

    expect(koText).toContain('2026');
    expect(koText).toContain('9:05');
    expect(koText).toContain('오전');
    expect(enText).toContain('Dec');
    expect(enText).toContain('9:05');
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '0초'],
    [45 * SECOND, '45초'],
    [59 * SECOND + 999, '59초'],
    [MINUTE, '1분'],
    [12 * MINUTE + 30 * SECOND, '12분'],
    [HOUR, '1시간'],
    [HOUR + 5 * MINUTE, '1시간 5분'],
    [23 * HOUR + 59 * MINUTE, '23시간 59분'],
    [DAY, '1일'],
    [2 * DAY + 3 * HOUR + 40 * MINUTE, '2일 3시간'],
  ])('%d milliseconds is %s', (ms, text) => {
    expect(formatDuration(ms, ko)).toBe(text);
  });

  it('writes up to two large units in English, and if clock is out of sync, shows zero', () => {
    expect(formatDuration(HOUR + 5 * MINUTE, en)).toBe('1h 5m');
    expect(formatDuration(2 * DAY + 3 * HOUR, en)).toBe('2d 3h');
    expect(formatDuration(-5 * SECOND, ko)).toBe('0초');
  });
});

describe('formatRelative', () => {
  it.each([
    [0, '방금'],
    [59 * SECOND, '방금'],
    [MINUTE, '1분 전'],
    [59 * MINUTE, '59분 전'],
    [HOUR, '1시간 전'],
    [23 * HOUR + 59 * MINUTE, '23시간 전'],
    [DAY, '12월 12일'],
  ])('%d milliseconds before is %s', (ms, text) => {
    expect(formatRelative(before(ms), NOW, ko, 'ko', 'UTC')).toBe(text);
  });

  it('future time (out of sync clock) is just now, and if not same year, appends the year', () => {
    expect(formatRelative(before(-5 * MINUTE), NOW, ko, 'ko', 'UTC')).toBe(
      '방금',
    );
    expect(
      formatRelative('2025-12-30T00:00:00.000Z', NOW, ko, 'ko', 'UTC'),
    ).toBe('2025년 12월 30일');
    expect(formatRelative(before(3 * HOUR), NOW, en, 'en', 'UTC')).toBe(
      '3h ago',
    );
    expect(formatRelative(before(2 * DAY), NOW, en, 'en', 'UTC')).toBe(
      'Dec 11',
    );
  });
});

describe('isSameDay', () => {
  it('checks if today based on date in that time zone', () => {
    // Seoul's 12:00 on December 13 corresponds to 15:00 on December 12 in UTC
    const now = Date.parse('2026-12-13T03:00:00.000Z');

    expect(isSameDay('2026-12-12T15:00:00.000Z', now, 'Asia/Seoul')).toBe(true);
    expect(isSameDay('2026-12-12T14:59:59.999Z', now, 'Asia/Seoul')).toBe(
      false,
    );
    expect(isSameDay('2026-12-12T15:00:00.000Z', now, 'UTC')).toBe(false);
  });
});

describe('formatFinishedAt', () => {
  it('if today, writes only hour and minute, otherwise writes date, and if not same year, appends year', () => {
    expect(formatFinishedAt('2026-12-13T05:02:00.000Z', NOW, 'ko', 'UTC')).toBe(
      '05:02',
    );
    expect(formatFinishedAt('2026-12-13T14:02:00.000Z', NOW, 'ko', 'UTC')).toBe(
      '14:02',
    );
    expect(formatFinishedAt('2026-12-12T23:59:00.000Z', NOW, 'ko', 'UTC')).toBe(
      '12. 12. 23:59',
    );
    expect(formatFinishedAt('2025-12-31T08:00:00.000Z', NOW, 'ko', 'UTC')).toBe(
      '2025. 12. 31. 08:00',
    );
    expect(formatFinishedAt('2026-12-11T14:02:00.000Z', NOW, 'en', 'UTC')).toBe(
      '12/11, 14:02',
    );
  });
});

describe('formatCost', () => {
  it.each([
    [0.42, '$0.42'],
    [1.1, '$1.10'],
    [0.01, '$0.01'],
    [0.009, '<$0.01'],
    [0.0001, '<$0.01'],
    [0, '$0.00'],
    [1234.5, '$1,234.50'],
  ])('%d dollars is %s', (usd, text) => {
    expect(formatCost(usd)).toBe(text);
  });
});

describe('progressOf', () => {
  it("if current node hasn't finished, current position is next after finished nodes", () => {
    expect(
      progressOf({
        progress: { done: 2, total: 4 },
        current: agentRun(),
      }),
    ).toEqual({ done: 2, position: 3, total: 4 });
  });

  it('if current node finished and paused, current position is number of finished nodes', () => {
    expect(
      progressOf({
        progress: { done: 3, total: 4 },
        current: agentRun({ done: true }),
      }),
    ).toEqual({ done: 3, position: 3, total: 4 });
  });

  it('position does not exceed the whole', () => {
    expect(
      progressOf({ progress: { done: 4, total: 4 }, current: agentRun() }),
    ).toEqual({ done: 4, position: 4, total: 4 });
  });

  it('returns nothing if progress is absent or total is zero', () => {
    expect(progressOf({ current: agentRun() })).toBeNull();
    expect(
      progressOf({ progress: { done: 0, total: 0 }, current: null }),
    ).toBeNull();
  });
});

describe('modelLabel', () => {
  const agents = [
    agentInfo(),
    agentInfo({
      id: 'codex',
      models: [{ id: 'gpt', label: 'GPT' }],
    }),
  ];

  it("keeps the agent's model name if present, otherwise finds it in another agent's list", () => {
    expect(modelLabel(agents, 'claude', 'opus')).toBe('Opus');
    expect(modelLabel(agents, 'claude', 'gpt')).toBe('GPT');
    expect(modelLabel(agents, undefined, 'opus')).toBe('Opus');
  });

  it('keeps the ID unchanged if not in list or list not yet received', () => {
    expect(modelLabel(agents, 'claude', 'claude-sonnet-9')).toBe(
      'claude-sonnet-9',
    );
    expect(modelLabel(undefined, 'claude', 'opus')).toBe('opus');
  });
});

describe('lastText', () => {
  const last = (patch: Partial<TaskLast>): TaskLast => ({
    kind: 'tool',
    text: '',
    at: '2026-12-13T00:00:00.000Z',
    ...patch,
  });

  it('collapses newlines and adjacent whitespaces into a single line', () => {
    expect(lastText(last({ text: '  Edit\n  src/a.ts  ' }), ko)).toBe(
      'Edit src/a.ts',
    );
  });

  it('shows screen if agent text is empty, otherwise keeps the type name', () => {
    expect(lastText(last({ kind: 'text', text: ' ' }), ko)).toBe(
      'A2UI 화면 표시',
    );
    expect(lastText(last({ kind: 'approval' }), ko)).toBe('도구 사용 승인');
  });
});
