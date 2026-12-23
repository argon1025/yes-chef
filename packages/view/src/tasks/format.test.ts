import type { TaskLast } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { createT } from '../i18n';
import { agentRun } from '../test/records';
import {
  formatDateTime,
  formatDuration,
  formatHistoryTime,
  formatTokens,
  lastText,
  progressOf,
} from './format';

const ko = createT('ko');
const en = createT('en');

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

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

describe('formatHistoryTime', () => {
  it('uses the local calendar date, leading zeroes and the 24-hour clock', () => {
    expect(formatHistoryTime(new Date(2008, 0, 2, 0, 5).toISOString())).toBe(
      '08.01.02 00:05',
    );
    expect(
      formatHistoryTime(new Date(2026, 11, 31, 23, 59).toISOString()),
    ).toBe('26.12.31 23:59');
  });
});

describe('formatTokens', () => {
  it.each([
    [999, '999'],
    [1_000, '1k'],
    [1_050, '1.1k'],
    [12_345, '12.3k'],
    [120_980, '121k'],
    [1_234_567, '1234.6k'],
  ])('shortens %d to %s', (count, label) => {
    expect(formatTokens(count)).toBe(label);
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

describe('progressOf', () => {
  it("if current node hasn't finished, current position is next after finished nodes", () => {
    expect(
      progressOf({
        progress: { done: 2, total: 4 },
        current: agentRun(),
      }),
    ).toEqual({ position: 3, total: 4 });
  });

  it('if current node finished and paused, current position is number of finished nodes', () => {
    expect(
      progressOf({
        progress: { done: 3, total: 4 },
        current: agentRun({ done: true }),
      }),
    ).toEqual({ position: 3, total: 4 });
  });

  it('position does not exceed the whole', () => {
    expect(
      progressOf({ progress: { done: 4, total: 4 }, current: agentRun() }),
    ).toEqual({ position: 4, total: 4 });
  });

  it('returns nothing if progress is absent or total is zero', () => {
    expect(progressOf({ current: agentRun() })).toBeNull();
    expect(
      progressOf({ progress: { done: 0, total: 0 }, current: null }),
    ).toBeNull();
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

  it('uses the event type when the text is empty', () => {
    expect(lastText(last({ kind: 'text', text: ' ' }), ko)).toBe('에이전트');
    expect(lastText(last({ kind: 'approval' }), ko)).toBe('도구 사용 승인');
  });
});
