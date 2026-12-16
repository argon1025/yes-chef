import { describe, expect, it } from 'vitest';
import { pollingRun, task } from '../../test/records';
import { summarizeDashboard } from './summary';

/**
 * December 13, noon in Seoul. That day in Seoul corresponds to UTC from December 12, 3:00 PM to December 13, 3:00
 * PM.
 */
const NOW = Date.parse('2026-12-13T03:00:00.000Z');
const ZONE = 'Asia/Seoul';
const START_OF_DAY = '2026-12-12T15:00:00.000Z';
const BEFORE_START = '2026-12-12T14:59:59.999Z';
const NOW_ISO = new Date(NOW).toISOString();

describe('summarizeDashboard', () => {
  it('counts polling with the other running tasks regardless of date', () => {
    const summary = summarizeDashboard(
      [
        task({ id: 'a', status: 'running', updatedAt: BEFORE_START }),
        task({ id: 'b', status: 'queued' }),
        task({ id: 'w', status: 'running', current: pollingRun() }),
        task({ id: 'c', status: 'action-required', reason: 'question' }),
        task({
          id: 'd',
          status: 'stopped',
          reason: 'error',
          updatedAt: BEFORE_START,
        }),
        task({ id: 'e', status: 'stopped', reason: 'interrupted' }),
        task({ id: 'f', status: 'finished', reason: 'done' }),
      ],
      NOW,
      ZONE,
    );

    expect(summary.active).toBe(3);
    expect(summary.attention).toBe(3);
  });

  it("returns completed tasks as today's date based on today's completion or user termination", () => {
    const summary = summarizeDashboard(
      [
        task({
          id: 'first',
          status: 'finished',
          reason: 'done',
          updatedAt: START_OF_DAY,
        }),
        task({
          id: 'closed',
          status: 'finished',
          reason: 'closed',
          updatedAt: NOW_ISO,
        }),
        task({
          id: 'yesterday',
          status: 'finished',
          reason: 'done',
          updatedAt: BEFORE_START,
        }),
        task({ id: 'running', status: 'running', updatedAt: NOW_ISO }),
      ],
      NOW,
      ZONE,
    );

    expect(summary.finishedToday).toBe(2);
  });

  it("returns expected cost as sum of today's task costs including ongoing tasks", () => {
    const summary = summarizeDashboard(
      [
        task({
          id: 'a',
          status: 'finished',
          reason: 'done',
          costUsd: 1.1,
          updatedAt: START_OF_DAY,
        }),
        task({ id: 'b', status: 'running', costUsd: 0.4, updatedAt: NOW_ISO }),
        task({
          id: 'c',
          status: 'finished',
          reason: 'done',
          costUsd: 5,
          updatedAt: BEFORE_START,
        }),
        task({
          id: 'd',
          status: 'finished',
          reason: 'done',
          updatedAt: NOW_ISO,
        }),
      ],
      NOW,
      ZONE,
    );

    expect(summary.costToday).toBeCloseTo(1.5);
  });

  it('returns no cost if no task provides cost information', () => {
    const summary = summarizeDashboard(
      [
        task({ status: 'finished', reason: 'done', updatedAt: NOW_ISO }),
        task({ id: 'old', costUsd: 3, updatedAt: BEFORE_START }),
      ],
      NOW,
      ZONE,
    );

    expect(summary.costToday).toBeNull();
  });

  it('returns zero cost only if all tasks have zero cost', () => {
    expect(
      summarizeDashboard([task({ costUsd: 0, updatedAt: NOW_ISO })], NOW, ZONE)
        .costToday,
    ).toBe(0);
  });

  it('keeps all values at zero when no tasks exist', () => {
    expect(summarizeDashboard([], NOW, ZONE)).toEqual({
      active: 0,
      attention: 0,
      finishedToday: 0,
      costToday: null,
    });
  });
});
