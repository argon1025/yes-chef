import { describe, expect, it } from 'vitest';
import {
  canInterrupt,
  needsQuitConfirmation,
  isState,
  TASK_GROUP,
} from './records.js';
import type { TaskGroup, TaskState, TaskStatus } from './records.js';

/** All pairs of state and reason. */
const STATES: TaskState[] = [
  { status: 'queued' },
  { status: 'running' },
  { status: 'action-required', reason: 'question' },
  { status: 'action-required', reason: 'approval' },
  { status: 'action-required', reason: 'review' },
  { status: 'stopped', reason: 'error' },
  { status: 'stopped', reason: 'undeclared' },
  { status: 'stopped', reason: 'interrupted' },
  { status: 'finished', reason: 'done' },
  { status: 'finished', reason: 'closed' },
  { status: 'finished', reason: 'failed' },
];

const nameOf = (state: TaskState) =>
  state.reason ? `${state.status}/${state.reason}` : state.status;

describe('TASK_GROUP', () => {
  it.each<[TaskStatus, TaskGroup]>([
    ['queued', 'active'],
    ['running', 'active'],
    ['action-required', 'attention'],
    ['stopped', 'attention'],
    ['finished', 'finished'],
  ])('%s is a %s bundle', (status, group) => {
    expect(TASK_GROUP[status]).toBe(group);
  });
});

describe('isState', () => {
  it('checks if state is active regardless of reason', () => {
    const task = { status: 'stopped', reason: 'error' } as const;
    expect(isState(task, 'stopped')).toBe(true);
    expect(isState(task, 'stopped', 'error')).toBe(true);
    expect(isState(task, 'stopped', 'interrupted')).toBe(false);
    expect(isState(task, 'finished')).toBe(false);
  });
});

describe('needsQuitConfirmation', () => {
  it('warns about queued and running work and pending tool approvals', () => {
    expect(
      STATES.filter((state) =>
        needsQuitConfirmation({ ...state, current: null }),
      ).map(nameOf),
    ).toEqual(['queued', 'running', 'action-required/approval']);
  });

  it('allows polling to pause silently but warns while the plugin is still sending the request', () => {
    const current = {
      type: 'plugin' as const,
      run: 'r1',
      node: 'n1',
      nodeName: 'Check',
      use: 'demo/check',
      startedAt: '2026-12-11T00:00:00.000Z',
    };
    expect(needsQuitConfirmation({ status: 'running', current })).toBe(true);
    for (const state of [null, false, 0, { job: 1 }]) {
      const task = {
        status: 'running' as const,
        current: { ...current, state },
      };
      expect(canInterrupt(task)).toBe(true);
      expect(needsQuitConfirmation(task)).toBe(false);
    }
  });
});

describe('canInterrupt', () => {
  it('allows interruptions for active tasks and pending tool approvals', () => {
    expect(STATES.filter(canInterrupt).map(nameOf)).toEqual([
      'queued',
      'running',
      'action-required/approval',
    ]);
  });
});
