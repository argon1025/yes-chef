import type { TaskRecord } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { agentRun, pollingRun, task } from '../../test/records';
import { groupByNode } from './tasks';

/** Tasks performed while staying within a node. */
function at(node: string, patch: Partial<TaskRecord> = {}): TaskRecord {
  return task({ current: agentRun({ node }), ...patch });
}

describe('groupByNode', () => {
  it('returns tasks requiring confirmation by node first, then shows running and pending tasks', () => {
    const groups = groupByNode([
      at('n1', { id: 'a', status: 'running' }),
      at('n1', { id: 'b', status: 'queued' }),
      task({ id: 'w', current: pollingRun(), status: 'running' }),
      at('n1', { id: 'c', status: 'action-required', reason: 'question' }),
      at('n3', { id: 'd', status: 'stopped', reason: 'error' }),
      at('n3', { id: 'e', status: 'action-required', reason: 'review' }),
    ]);

    expect(groups.get('n1')?.map((task) => task.id)).toEqual([
      'c',
      'a',
      'w',
      'b',
    ]);
    expect(groups.get('n3')?.map((task) => task.id)).toEqual(['e', 'd']);
    expect(groups.has('n2')).toBe(false);
  });

  it('keeps no record of completed tasks or tasks with no nodes remaining', () => {
    const groups = groupByNode([
      at('n4', { id: 'done', status: 'finished', reason: 'done' }),
      at('n1', { id: 'closed', status: 'finished', reason: 'closed' }),
      task({ id: 'none', current: null }),
    ]);

    expect(groups.size).toBe(0);
  });

  it('keeps error-failed tasks under the condition node where they failed', () => {
    const groups = groupByNode([
      task({
        status: 'stopped',
        reason: 'error',
        error: {
          code: 'CONDITION_RIGHT_MISSING',
          message: 'The comparison value is missing.',
        },
        current: agentRun({ node: 'n2', type: 'condition' }),
      }),
    ]);

    expect(groups.get('n2')).toMatchObject([{ reason: 'error' }]);
  });
});
