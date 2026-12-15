import { describe, expect, it } from 'vitest';
import { canInterrupt, isLive, isState, TASK_GROUP } from './records.js';
import type { TaskGroup, TaskState, TaskStatus } from './records.js';

/** All pairs of state and reason. */
const STATES: TaskState[] = [
  { status: 'queued' },
  { status: 'running' },
  { status: 'waiting' },
  { status: 'action-required', reason: 'question' },
  { status: 'action-required', reason: 'approval' },
  { status: 'action-required', reason: 'review' },
  { status: 'stopped', reason: 'error' },
  { status: 'stopped', reason: 'undeclared' },
  { status: 'stopped', reason: 'interrupted' },
  { status: 'finished', reason: 'done' },
  { status: 'finished', reason: 'closed' },
];

const nameOf = (state: TaskState) =>
  state.reason ? `${state.status}/${state.reason}` : state.status;

describe('TASK_GROUP', () => {
  it.each<[TaskStatus, TaskGroup]>([
    ['queued', 'active'],
    ['running', 'active'],
    ['waiting', 'active'],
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

describe('isLive', () => {
  it('tasks that stop when app closes are pending, running, and tool usage approval', () => {
    expect(STATES.filter(isLive).map(nameOf)).toEqual([
      'queued',
      'running',
      'action-required/approval',
    ]);
  });

  it('counts nodes that terminate on window close. External response waiting is not counted', () => {
    expect(STATES.filter(isLive)).toHaveLength(3);
    expect(isLive({ status: 'waiting' })).toBe(false);
  });
});

describe('canInterrupt', () => {
  it('tasks that can be terminated are those that stop when app closes and external response waiting', () => {
    expect(STATES.filter(canInterrupt).map(nameOf)).toEqual([
      'queued',
      'running',
      'waiting',
      'action-required/approval',
    ]);
  });
});
