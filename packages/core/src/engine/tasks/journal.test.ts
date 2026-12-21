import { describe, expect, it } from 'vitest';
import type { RunRecord } from '../../records.js';
import { agentNode, workflow } from '../../test-support/workflows.js';
import {
  agentSession,
  latestResults,
  previousResult,
  valueLookup,
} from './journal.js';

let counter = 0;
function run(patch: Partial<RunRecord>): RunRecord {
  counter += 1;
  return {
    run: `r${counter}`,
    node: 'n1',
    nodeName: 'Review',
    type: 'agent',
    status: 'done',
    agent: 'claude',
    startedAt: '2026-12-11T00:00:00.000Z',
    endedAt: '2026-12-11T00:01:00.000Z',
    ...patch,
  };
}

describe('valueLookup', () => {
  it('finds the latest result for each node', () => {
    const lookup = valueLookup('input', [
      run({ node: 'n1', result: 'first' }),
      run({ node: 'n2', result: { a: 1 } }),
      run({ node: 'n1', result: 'second' }),
      run({ node: 'n1', status: 'cancelled', result: 'cancelled' }),
    ]);
    expect(lookup.input).toBe('input');
    expect(lookup.result('n1')).toEqual({ status: 'done', value: 'second' });
    expect(lookup.result('n2')).toEqual({ status: 'done', value: { a: 1 } });
    expect(lookup.result('n3')).toEqual({ status: 'not-run' });
  });

  it('nodes that completed but did not save results are nodes with no results', () => {
    const lookup = valueLookup('input', [
      run({ node: 'm1', type: 'plugin' }),
      run({ node: 'c1', type: 'switch' }),
    ]);
    expect(lookup.result('m1')).toEqual({ status: 'no-result' });
    expect(lookup.result('c1')).toEqual({ status: 'no-result' });
  });

  it.each([0, false, '', null])(
    'retains a completed plugin result of %j for every consumer',
    (result) => {
      const runs = [
        run({ node: 'm1', type: 'plugin', nodeName: 'Report', result }),
      ];
      expect(valueLookup('input', runs).result('m1')).toEqual({
        status: 'done',
        value: result,
      });
      expect(previousResult(runs)).toMatchObject({ node: 'Report', result });
      expect(latestResults(runs)).toEqual({ m1: { name: 'Report', result } });
    },
  );

  it('finds node name by current definition, node execution record, and ID order', () => {
    const definition = workflow([
      agentNode('n1', { name: 'Code review' }),
      agentNode('n2', { name: '' }),
    ]);
    const lookup = valueLookup(
      'input',
      [
        run({ node: 'n1', nodeName: 'Old name' }),
        run({ node: 'n2', nodeName: 'Recorded name' }),
        run({ node: 'gone', nodeName: 'Removed node' }),
      ],
      definition,
    );
    expect(lookup.name('n1')).toBe('Code review');
    expect(lookup.name('n2')).toBe('Recorded name');
    expect(lookup.name('gone')).toBe('Removed node');
    expect(lookup.name('n9')).toBe('n9');
  });
});

describe('previousResult', () => {
  it('result from the most recent node that generated a result', () => {
    const runs = [
      run({ node: 'n1', nodeName: 'Review', result: 'r' }),
      run({ node: 'p1', nodeName: 'Report', type: 'plugin', result: 's' }),
      run({ node: 'c1', type: 'switch' }),
      run({ node: 'm1', type: 'plugin' }),
      run({ node: 'n2', status: 'cancelled', result: 'x' }),
    ];
    expect(previousResult(runs)).toMatchObject({ node: 'Report', result: 's' });
  });

  it("even if a node's result is null, it retains the previous result", () => {
    const runs = [
      run({ node: 'n1', result: 'r' }),
      run({ node: 'p1', nodeName: 'Report', type: 'plugin', result: null }),
    ];
    expect(previousResult(runs)).toMatchObject({
      node: 'Report',
      result: null,
    });
  });

  it('keeps previous result of a node as the latest result', () => {
    const runs = [
      run({ node: 'n1', nodeName: 'Review', result: 'r' }),
      run({ node: 'n2', nodeName: 'Fix', result: 'old' }),
    ];
    expect(previousResult(runs, 'n2')).toMatchObject({
      node: 'Review',
      result: 'r',
    });
  });

  it('returns nothing if no node has finished', () => {
    expect(previousResult([])).toBeUndefined();
  });
});

describe('latestResults', () => {
  it('keeps the most recent result per node with its name', () => {
    expect(
      latestResults([
        run({ node: 'n1', nodeName: 'Old name', result: 'a' }),
        run({ node: 'n1', nodeName: 'Review', result: 'b' }),
        run({ node: 'n2', status: 'cancelled' }),
        run({ node: 'p1', type: 'plugin', nodeName: 'Report', result: null }),
        run({ node: 'm1', type: 'plugin', nodeName: 'Notify' }),
        run({ node: 'c1', type: 'switch', nodeName: 'Condition' }),
      ]),
    ).toEqual({
      n1: { name: 'Review', result: 'b' },
      p1: { name: 'Report', result: null },
    });
  });

  it('supersedes an earlier value when a plugin rerun completes without a result', () => {
    const runs = [
      run({ node: 'review', nodeName: 'Review', result: 'current' }),
      run({ node: 'p1', type: 'plugin', result: 'old' }),
      run({ node: 'p1', type: 'plugin' }),
    ];
    expect(valueLookup('input', runs).result('p1')).toEqual({
      status: 'no-result',
    });
    expect(previousResult(runs)).toMatchObject({
      node: 'Review',
      result: 'current',
    });
    expect(latestResults(runs)).toEqual({
      review: { name: 'Review', result: 'current' },
    });
  });
});

describe('agentSession', () => {
  const chooseSession = (
    node: ReturnType<typeof agentNode>,
    runs: RunRecord[],
  ) => agentSession(node, runs, runs);
  const node = agentNode('n2', { session: { mode: 'continue', from: 'n1' } });
  const first = run({ session: 'A', model: 'sonnet' });
  it('starts a new session without reusing a previous run', () => {
    expect(chooseSession(agentNode('n2'), [first])).toEqual({});
  });
  it('keeps only the last completed record excluding cancelled or failed executions', () => {
    const more = [
      first,
      run({ model: 'sonnet', session: 'B' }),
      run({ status: 'cancelled', session: 'C' }),
      run({ status: 'failed', session: 'D' }),
    ];
    expect(chooseSession(node, more)).toEqual({
      session: 'B',
      sessionFrom: 'n1',
      compact: undefined,
    });
    expect(chooseSession(node, [...more, run({})])).toEqual({
      problem: 'missing',
    });
    expect(chooseSession(node, [])).toEqual({ problem: 'missing' });
  });
});
