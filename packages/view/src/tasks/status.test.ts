import type { TaskStatus } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { task } from '../test/records';
import { isFinished, isActive } from './status';

describe('splits state', () => {
  // The group depends only on the status, not on the reason.
  it.each<[TaskStatus, 'active' | 'attention' | 'finished']>([
    ['queued', 'active'],
    ['running', 'active'],
    ['action-required', 'attention'],
    ['stopped', 'attention'],
    ['finished', 'finished'],
  ])('%s task is counted as %s', (status, kind) => {
    const record = task({ status });

    expect(isActive(record)).toBe(kind === 'active');
    expect(isFinished(record)).toBe(kind === 'finished');
  });
});
