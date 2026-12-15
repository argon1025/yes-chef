import { describe, expect, it } from 'vitest';
import type {
  ChatRecord,
  CurrentRun,
  RunRecord,
  TaskRecord,
} from '../records.js';
import {
  baseSessionCost,
  chargeSession,
  chargeTurn,
  roundUsd,
  turnCost,
} from './cost.js';

function current(patch: Partial<CurrentRun> = {}): CurrentRun {
  return {
    run: 'run_2',
    node: 'n2',
    nodeName: 'Implementation',
    type: 'agent',
    agent: 'claude',
    session: 'S1',
    startedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

function run(patch: Partial<RunRecord> = {}): RunRecord {
  return {
    run: 'run_1',
    node: 'n1',
    nodeName: 'Review',
    type: 'agent',
    status: 'done',
    session: 'S1',
    startedAt: '2026-12-11T00:00:00.000Z',
    endedAt: '2026-12-11T00:01:00.000Z',
    ...patch,
  };
}

function task(patch: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 'task_1',
    workflow: 'w',
    title: 'Task',
    trigger: { id: 'manual', on: 'manual' },
    input: 'PR-1',
    status: 'running',
    current: current(),
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

describe('roundUsd', () => {
  it('rounds to six digits', () => {
    expect(roundUsd(0.1 + 0.2)).toBe(0.3);
    expect(roundUsd(1.23456789)).toBe(1.234568);
  });
});

describe('turnCost', () => {
  it('subtracts prior accumulated value from current', () => {
    expect(turnCost(0.75, 0.3)).toBe(0.45);
    expect(turnCost(0.3, 0.1)).toBe(0.2);
    expect(turnCost(0.5, 0.5)).toBe(0);
  });

  it('treats reduced accumulated value as initialized and sends unchanged', () => {
    expect(turnCost(0.1, 0.5)).toBe(0.1);
  });
});

describe('baseSessionCost', () => {
  it('uses the most recent accumulated value seen by current execution first', () => {
    expect(
      baseSessionCost(
        current({ sessionCostUsd: 0.4 }),
        [run({ sessionCostUsd: 0.2 })],
        'S1',
      ),
    ).toBe(0.4);
  });

  it('uses the remaining accumulated value from the latest node execution in the continued session', () => {
    const runs = [
      run({ run: 'run_1', sessionCostUsd: 0.2 }),
      run({ run: 'run_2', session: 'S2', sessionCostUsd: 0.9 }),
      run({ run: 'run_3', sessionCostUsd: 0.5 }),
      // Cancelled runs are skipped before cost is known.
      run({ run: 'run_4', status: 'cancelled' }),
    ];

    expect(baseSessionCost(current(), runs, 'S1')).toBe(0.5);
    expect(baseSessionCost(current(), runs, 'S2')).toBe(0.9);
  });

  it('returns zero for new sessions or sessions with no remaining accumulated value', () => {
    const runs = [run({ sessionCostUsd: 0.2 }), run({ session: 'S3' })];

    expect(baseSessionCost(current(), runs, undefined)).toBe(0);
    expect(baseSessionCost(current(), runs, 'S3')).toBe(0);
    expect(baseSessionCost(current(), runs, 'S9')).toBe(0);
  });
});

describe('chargeTurn', () => {
  it('adds current turn cost to current execution and task, then remembers accumulated value', () => {
    const record = task({
      costUsd: 0.2,
      current: current({ costUsd: 0.1, sessionCostUsd: 0.3 }),
    });

    expect(chargeTurn(record, [], 0.4, 'S1')).toBe(0.1);
    expect(record.current).toMatchObject({ costUsd: 0.2, sessionCostUsd: 0.4 });
    expect(record.costUsd).toBe(0.3);
  });

  it("calculates difference between current turn and prior node execution's accumulated value", () => {
    const record = task();

    expect(chargeTurn(record, [run({ sessionCostUsd: 0.4 })], 1, 'S1')).toBe(
      0.6,
    );
    expect(record.current).toMatchObject({ costUsd: 0.6, sessionCostUsd: 1 });
    expect(record.costUsd).toBe(0.6);
  });

  it('returns session cost if no accumulated value exists', () => {
    const record = task();

    expect(chargeTurn(record, [run()], 1.2, 'S1')).toBe(1.2);
    expect(record.costUsd).toBe(1.2);
  });

  it('rounds to six decimal places to avoid floating-point errors', () => {
    const record = task();

    chargeTurn(record, [], 0.1, undefined);
    chargeTurn(record, [], 0.3, undefined);

    expect(record.current!.costUsd).toBe(0.3);
    expect(record.costUsd).toBe(0.3);
  });

  it.each([undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'leaves the total unchanged for a cumulative value of %s',
    (value) => {
      const record = task({ costUsd: 0.2 });
      const before = structuredClone(record);

      expect(chargeTurn(record, [], value, 'S1')).toBeUndefined();
      expect(record).toEqual(before);
    },
  );

  it('leaves state unchanged when no node runs need recovery', () => {
    const record = task({ current: null });

    expect(chargeTurn(record, [], 0.5, 'S1')).toBeUndefined();
    expect(record.costUsd).toBeUndefined();
  });
});

describe('chargeSession', () => {
  const chat = (patch: Partial<ChatRecord> = {}): ChatRecord => ({
    id: 'chat_1',
    title: 'Conversation',
    agent: 'claude',
    model: 'sonnet',
    status: 'running',
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  });

  it('returns accumulated value as session cost on first turn', () => {
    const record = chat();
    expect(chargeSession(record, 0.3)).toBe(0.3);
    expect(record).toMatchObject({ costUsd: 0.3, sessionCostUsd: 0.3 });
  });

  it('adds difference from prior accumulated value for subsequent sessions', () => {
    const record = chat({ costUsd: 0.3, sessionCostUsd: 0.3 });
    expect(chargeSession(record, 0.5)).toBe(0.2);
    expect(record).toMatchObject({ costUsd: 0.5, sessionCostUsd: 0.5 });
  });

  it('treats decreasing accumulated value as reset and adds the value', () => {
    const record = chat({ costUsd: 0.5, sessionCostUsd: 0.5 });
    expect(chargeSession(record, 0.1)).toBe(0.1);
    expect(record.costUsd).toBe(0.6);
  });

  it.each([undefined, 0, -1, Number.NaN])(
    'ignores a cumulative value of %s',
    (value) => {
      const record = chat({ costUsd: 0.5, sessionCostUsd: 0.5 });
      expect(chargeSession(record, value)).toBeUndefined();
      expect(record).toMatchObject({ costUsd: 0.5, sessionCostUsd: 0.5 });
    },
  );
});
