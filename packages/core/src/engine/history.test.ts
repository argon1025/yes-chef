import { describe, expect, it } from 'vitest';
import type { RunRecord } from '../records.js';
import { agentNode, workflow } from '../test-support/workflows.js';
import {
  chooseSession,
  latestResults,
  previousResult,
  valueLookup,
} from './history.js';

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
      run({ node: 'c1', type: 'condition' }),
    ]);
    expect(lookup.result('m1')).toEqual({ status: 'no-result' });
    expect(lookup.result('c1')).toEqual({ status: 'no-result' });
  });

  it('nodes that moved results from previous versions and nodes that do not generate results are considered no-result nodes', () => {
    const lookup = valueLookup(
      'input',
      [
        run({ node: 'c1', type: 'condition', result: 'copied' }),
        run({ node: 'm1', type: 'plugin', result: 'copied' }),
        run({ node: 'p1', type: 'plugin', result: 'own' }),
      ],
      { noResult: (record) => record.node === 'm1' },
    );
    expect(lookup.result('c1')).toEqual({ status: 'no-result' });
    expect(lookup.result('m1')).toEqual({ status: 'no-result' });
    expect(lookup.result('p1')).toEqual({ status: 'done', value: 'own' });
  });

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
      { definition },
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
      run({ node: 'c1', type: 'condition' }),
      run({ node: 'm1', type: 'plugin' }),
      run({ node: 'n2', status: 'cancelled', result: 'x' }),
    ];
    expect(previousResult(runs)).toEqual({ node: 'Report', result: 's' });
  });

  it("even if a node's result is null, it retains the previous result", () => {
    const runs = [
      run({ node: 'n1', result: 'r' }),
      run({ node: 'p1', nodeName: 'Report', type: 'plugin', result: null }),
    ];
    expect(previousResult(runs)).toEqual({ node: 'Report', result: null });
  });

  it("skips plugin node that doesn't create result when previous version moved result", () => {
    const runs = [
      run({ node: 'n1', nodeName: 'Review', result: 'r' }),
      run({ node: 'c1', type: 'condition', result: 'r' }),
      run({ node: 'm1', nodeName: 'Notify', type: 'plugin', result: 'r' }),
    ];
    const noResult = (record: RunRecord) => record.node === 'm1';
    expect(previousResult(runs, undefined, noResult)).toEqual({
      node: 'Review',
      result: 'r',
    });
  });

  it('keeps previous result of a node as the latest result', () => {
    const runs = [
      run({ node: 'n1', nodeName: 'Review', result: 'r' }),
      run({ node: 'n2', nodeName: 'Fix', result: 'old' }),
    ];
    expect(previousResult(runs, 'n2')).toEqual({ node: 'Review', result: 'r' });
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
        run({ node: 'c1', type: 'condition', nodeName: 'Condition' }),
        // The previous version preserved the previous node's result in a conditional node.
        run({
          node: 'c2',
          type: 'condition',
          nodeName: 'Old condition',
          result: 'b',
        }),
      ]),
    ).toEqual({
      n1: { name: 'Review', result: 'b' },
      p1: { name: 'Report', result: null },
    });
  });

  it('omits a node if its last completed run produced no result', () => {
    expect(
      latestResults([
        run({ node: 'p1', type: 'plugin', result: 'old' }),
        run({ node: 'p1', type: 'plugin' }),
      ]),
    ).toEqual({});
  });
});

describe('chooseSession', () => {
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
    expect(chooseSession(node, more)).toEqual({ session: 'B' });
    expect(chooseSession(node, [...more, run({})])).toEqual({
      problem: 'missing',
    });
    expect(chooseSession(node, [])).toEqual({ problem: 'missing' });
  });
});
