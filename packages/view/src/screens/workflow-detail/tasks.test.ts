import type { TaskRecord } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { agentRun, pollingRun, task } from '../../test/records';
import { START_BLOCK_ID } from '../../workflow';
import { groupWorkflowTasks } from './tasks';
const groupByNode = (tasks: TaskRecord[]) => groupWorkflowTasks(tasks).byNode;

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
        current: agentRun({ node: 'n2', type: 'switch' }),
      }),
    ]);

    expect(groups.get('n2')).toMatchObject([{ reason: 'error' }]);
  });

  it('shows nodes requiring action before running and queued ones, independent of workflow order', () => {
    const input = [
      task({ id: 'queued', status: 'queued', current: null }),
      at('write', { id: 'write', status: 'running' }),
      at('approved', { id: 'done', status: 'finished', reason: 'done' }),
      at('review', { id: 'agent', status: 'running' }),
      at('review', {
        id: 'question',
        status: 'action-required',
        reason: 'question',
      }),
      at('stopped', {
        id: 'interrupted',
        status: 'stopped',
        reason: 'interrupted',
      }),
    ];
    const groups = groupByNode(input);
    expect([...groups.keys()]).toEqual([
      'review',
      'stopped',
      'write',
      START_BLOCK_ID,
    ]);
    expect(groups.get('review')?.map((t) => t.id)).toEqual([
      'question',
      'agent',
    ]);
    expect(groups.get(START_BLOCK_ID)?.map((t) => t.id)).toEqual(['queued']);
    expect(input[0]?.id).toBe('queued');
  });
  it('hides the section for empty or completed workloads', () => {
    expect(groupByNode([]).size).toBe(0);
    expect(
      groupByNode([
        at('review', { status: 'finished', reason: 'failed' }),
        at('save', { status: 'finished', reason: 'closed' }),
      ]).size,
    ).toBe(0);
  });
});

const ids = (tasks: TaskRecord[]) => tasks.map(({ id }) => id);

const atHour = (hour: number) =>
  new Date(Date.UTC(2026, 11, 11, hour)).toISOString();

describe('groupWorkflowTasks', () => {
  it('preserves every task but only invites reviews for the current saved definition', () => {
    const revision = Date.parse(atHour(4));
    const previous = task({
      workflowRevision: revision - 0.5,
      createdAt: atHour(4),
      improvementAt: atHour(8),
    });
    const legacy = task({
      id: 'legacy',
      createdAt: atHour(3),
      improvementAt: atHour(9),
    });
    const clean = task({
      id: 'clean',
      workflowRevision: revision,
      improvementAt: null,
    });
    const rows = [previous, legacy, clean];
    const grouped = groupWorkflowTasks(rows, revision);
    expect(grouped.open.length + grouped.finished.length).toBe(3);
    expect(grouped.improvementAt).toBeUndefined();
    expect(
      groupWorkflowTasks(
        [...rows, task({ createdAt: atHour(5), improvementAt: atHour(6) })],
        revision,
      ).improvementAt,
    ).toBe(atHour(6));
    expect(
      groupWorkflowTasks(
        [...rows, { ...clean, improvementAt: atHour(7) }],
        revision,
      ).improvementAt,
    ).toBe(atHour(7));
  });

  it('unfinished tasks are ordered by attention, running and waiting status', () => {
    const { open } = groupWorkflowTasks([
      task({ id: 'old', status: 'running', updatedAt: atHour(1) }),
      task({
        id: 'asking',
        status: 'action-required',
        reason: 'question',
        updatedAt: atHour(0),
      }),
      task({ id: 'new', status: 'queued', updatedAt: atHour(3) }),
      task({
        id: 'paused',
        status: 'action-required',
        reason: 'review',
        updatedAt: atHour(2),
      }),
    ]);

    expect(ids(open)).toEqual(['paused', 'asking', 'old', 'new']);
  });

  it('when timestamps are equal, order by ID to prevent disruption', () => {
    const { open } = groupWorkflowTasks([
      task({ id: 'b', updatedAt: atHour(1) }),
      task({ id: 'a', updatedAt: atHour(1) }),
    ]);

    expect(ids(open)).toEqual(['a', 'b']);
  });

  it('completed tasks are grouped and ordered by most recent completion, without missing any task', () => {
    const { open, finished } = groupWorkflowTasks([
      task({
        id: 'done',
        status: 'finished',
        reason: 'done',
        updatedAt: atHour(1),
      }),
      task({
        id: 'closed',
        status: 'finished',
        reason: 'closed',
        updatedAt: atHour(2),
      }),
      task({ id: 'running', status: 'running', current: null }),
    ]);

    expect(ids(finished)).toEqual(['closed', 'done']);
    expect(ids(open)).toEqual(['running']);
  });
});
