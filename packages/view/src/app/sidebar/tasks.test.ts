import type { TaskRecord } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { pollingRun, task, workflowSummary } from '../../test/records';
import {
  searchTasks,
  searchTerm,
  searchWorkflows,
  summarizeTasks,
} from './tasks';
import { sortWorkflows } from '../../workflow';

const at = (minute: number) =>
  `2026-12-11T00:${String(minute).padStart(2, '0')}:00.000Z`;

describe('summarizeTasks', () => {
  it('counts running and queued tasks as active globally and per workflow', () => {
    const summary = summarizeTasks([
      task({ id: 'a', workflow: 'dev', status: 'running' }),
      task({ id: 'b', workflow: 'dev', status: 'queued' }),
      task({ id: 'c', workflow: 'review', status: 'running' }),
      task({
        id: 'w',
        workflow: 'review',
        status: 'running',
        current: pollingRun(),
      }),
      task({ id: 'd', workflow: 'dev', status: 'finished', reason: 'done' }),
      task({ id: 'e', workflow: 'dev', status: 'finished', reason: 'closed' }),
    ]);

    expect(summary.active).toBe(4);
    expect(summary.byWorkflow.get('dev')?.active).toBe(2);
    expect(summary.byWorkflow.get('review')).toEqual({
      active: 2,
      attention: [],
    });
  });

  it.each<Pick<TaskRecord, 'status' | 'reason'>>([
    { status: 'action-required', reason: 'question' },
    { status: 'action-required', reason: 'approval' },
    { status: 'action-required', reason: 'review' },
    { status: 'stopped', reason: 'error' },
    { status: 'stopped', reason: 'undeclared' },
    { status: 'stopped', reason: 'interrupted' },
  ])('%o task requires confirmation', (state) => {
    const summary = summarizeTasks([task({ workflow: 'dev', ...state })]);

    expect(summary.byWorkflow.get('dev')).toEqual({
      active: 0,
      attention: [task({ workflow: 'dev', ...state })],
    });
    expect(summary.active).toBe(0);
  });

  it('tasks requiring confirmation are ordered by most recent change', () => {
    const summary = summarizeTasks([
      task({
        id: 'old',
        status: 'action-required',
        reason: 'question',
        updatedAt: at(1),
      }),
      task({ id: 'new', status: 'stopped', reason: 'error', updatedAt: at(9) }),
      task({
        id: 'mid',
        status: 'action-required',
        reason: 'review',
        updatedAt: at(5),
      }),
    ]);

    expect(
      summary.byWorkflow.get('pr-review')?.attention.map(({ id }) => id),
    ).toEqual(['new', 'mid', 'old']);
  });

  it('omits workflows with only completed tasks', () => {
    expect(
      summarizeTasks([task({ status: 'finished', reason: 'done' })]).byWorkflow
        .size,
    ).toBe(0);
  });
});

describe('sortWorkflows', () => {
  it('orders by name, then by ID if names match', () => {
    const sorted = sortWorkflows([
      workflowSummary({ id: 'c', name: '다' }),
      workflowSummary({ id: 'b', name: '가' }),
      workflowSummary({ id: 'a', name: '가' }),
    ]);

    expect(sorted.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });
});

describe('searches', () => {
  it('search term ignores leading and trailing whitespace and case sensitivity', () => {
    expect(searchTerm('  PAY-1 ')).toBe('pay-1');
    expect(searchTerm('   ')).toBe('');
  });

  it('finds workflows with the search term in name, ordered by name', () => {
    const found = searchWorkflows(
      [
        workflowSummary({ id: 'b', name: 'PR review' }),
        workflowSummary({ id: 'c', name: 'Deployment' }),
        workflowSummary({ id: 'a', name: 'Code review' }),
      ],
      searchTerm('Review'),
    );

    expect(found.map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('matches task titles including finished tasks and sorts by most recent update', () => {
    const found = searchTasks(
      [
        task({
          id: 'a',
          title: 'PAY-1 task',
          status: 'finished',
          reason: 'done',
          updatedAt: at(1),
        }),
        task({ id: 'b', title: 'pay-12 task', updatedAt: at(3) }),
        task({ id: 'c', title: 'Deployment', updatedAt: at(5) }),
      ],
      searchTerm('Pay-1'),
    );

    expect(found.map(({ id }) => id)).toEqual(['b', 'a']);
  });
});
