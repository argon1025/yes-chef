import type { TaskRecord, TaskStatus } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { task } from '../test/records';
import { isFinished, isActive, needsAttention, splitTasks } from './status';

const ids = (tasks: TaskRecord[]) => tasks.map(({ id }) => id);

const at = (hour: number) =>
  new Date(Date.UTC(2026, 11, 11, hour)).toISOString();

describe('splits state', () => {
  // The group depends only on the status, not on the reason.
  it.each<[TaskStatus, 'active' | 'attention' | 'finished']>([
    ['queued', 'active'],
    ['running', 'active'],
    ['waiting', 'active'],
    ['action-required', 'attention'],
    ['stopped', 'attention'],
    ['finished', 'finished'],
  ])('%s task is counted as %s', (status, kind) => {
    const record = task({ status });

    expect(isActive(record)).toBe(kind === 'active');
    expect(needsAttention(record)).toBe(kind === 'attention');
    expect(isFinished(record)).toBe(kind === 'finished');
  });
});

describe('splitTasks', () => {
  it('unfinished tasks are ordered by confirmation need first, then by most recent change', () => {
    const { open } = splitTasks([
      task({ id: 'old', status: 'running', updatedAt: at(1) }),
      task({
        id: 'asking',
        status: 'action-required',
        reason: 'question',
        updatedAt: at(0),
      }),
      task({ id: 'new', status: 'queued', updatedAt: at(3) }),
      task({
        id: 'paused',
        status: 'action-required',
        reason: 'review',
        updatedAt: at(2),
      }),
    ]);

    expect(ids(open)).toEqual(['paused', 'asking', 'new', 'old']);
  });

  it('when timestamps are equal, order by ID to prevent disruption', () => {
    const { open } = splitTasks([
      task({ id: 'b', updatedAt: at(1) }),
      task({ id: 'a', updatedAt: at(1) }),
    ]);

    expect(ids(open)).toEqual(['a', 'b']);
  });

  it('completed tasks are grouped and ordered by most recent completion, without missing any task', () => {
    const { open, finished } = splitTasks([
      task({
        id: 'done',
        status: 'finished',
        reason: 'done',
        updatedAt: at(1),
      }),
      task({
        id: 'closed',
        status: 'finished',
        reason: 'closed',
        updatedAt: at(2),
      }),
      task({ id: 'running', status: 'running', current: null }),
    ]);

    expect(ids(finished)).toEqual(['closed', 'done']);
    expect(ids(open)).toEqual(['running']);
  });
});
