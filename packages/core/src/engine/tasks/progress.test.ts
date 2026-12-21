import { describe, expect, it } from 'vitest';
import type { RunRecord } from '../../records.js';
import {
  agentNode,
  conditionNode,
  pluginNode,
  workflow,
} from '../../test-support/workflows.js';
import { countProgress } from './progress.js';

function run(node: string, status: RunRecord['status'] = 'done'): RunRecord {
  return {
    run: `r-${node}`,
    node,
    nodeName: `${node} node`,
    type: 'agent',
    status,
    startedAt: '2026-12-11T00:00:00.000Z',
    endedAt: '2026-12-11T00:01:00.000Z',
  };
}

/** a → b → c → d */
const line = workflow([
  agentNode('a'),
  agentNode('b'),
  pluginNode('c', 'test/echo'),
  agentNode('d'),
]);

/** a → c1 ─true→ x → y, c1 ─false→ z */
const branching = workflow(
  [
    agentNode('a'),
    conditionNode('c1', 'a.ok', true),
    agentNode('x'),
    agentNode('y'),
    agentNode('z'),
  ],
  {
    edges: [
      { from: 'a', to: 'c1' },
      { from: 'c1', when: 'match', to: 'x' },
      { from: 'x', to: 'y' },
      { from: 'c1', when: 'default', to: 'z' },
    ],
  },
);

describe('countProgress', () => {
  it('uses the longest switch path until the next node is known', () => {
    const definition = workflow(
      [
        {
          id: 'route',
          name: 'Route',
          type: 'switch',
          left: 'input',
          cases: [{ id: 'short', value: 'skip' }],
        },
        agentNode('review'),
        { id: 'finish', name: 'Finish', type: 'end', outcome: 'done' },
      ],
      {
        edges: [
          { from: 'route', when: 'short', to: 'finish' },
          { from: 'route', when: 'default', to: 'review' },
          { from: 'review', to: 'finish' },
        ],
      },
    );
    expect(countProgress([], { node: 'route' }, definition)).toEqual({
      done: 0,
      total: 3,
    });
    expect(
      countProgress([run('route')], { node: 'finish' }, definition),
    ).toEqual({ done: 1, total: 2 });
  });
  it('keeps only the first node as the count of completed nodes and the total as the number of nodes running to completion', () => {
    expect(countProgress([], { node: 'a' }, line)).toEqual({
      done: 0,
      total: 4,
    });
  });

  it('counts only completed nodes with different node records and does not count unfinished executions', () => {
    const runs = [
      run('a'),
      run('a'),
      run('b', 'failed'),
      run('b', 'cancelled'),
    ];

    expect(countProgress(runs, { node: 'b' }, line)).toEqual({
      done: 1,
      total: 4,
    });
  });

  it('excludes a previously completed node from the count while it runs again', () => {
    const runs = [run('a'), run('b')];

    expect(countProgress(runs, { node: 'b' }, line)).toEqual({
      done: 1,
      total: 4,
    });
    expect(countProgress(runs, { node: 'b', done: false }, line)).toEqual({
      done: 1,
      total: 4,
    });
  });

  it('keeps count of the current node after completion (after confirmation request) and counts remaining nodes from the next node onward', () => {
    expect(
      countProgress([run('a'), run('b')], { node: 'b', done: true }, line),
    ).toEqual({ done: 2, total: 4 });
    expect(
      countProgress(
        [run('a'), run('b'), run('c'), run('d')],
        { node: 'd', done: true },
        line,
      ),
    ).toEqual({ done: 4, total: 4 });
  });

  it('includes conditional nodes and plugin nodes in the count', () => {
    expect(
      countProgress([run('a'), run('b'), run('c')], { node: 'd' }, line),
    ).toEqual({ done: 3, total: 4 });
    expect(
      countProgress([run('a'), run('c1')], { node: 'z' }, branching),
    ).toEqual({ done: 2, total: 3 });
  });

  it('keeps the longer branch and returns the shorter one as complete', () => {
    expect(countProgress([], { node: 'a' }, branching)).toEqual({
      done: 0,
      total: 4,
    });
    expect(
      countProgress([run('a')], { node: 'a', done: true }, branching),
    ).toEqual({ done: 1, total: 4 });
    expect(
      countProgress([run('a'), run('c1')], { node: 'x' }, branching),
    ).toEqual({ done: 2, total: 4 });
    expect(
      countProgress([run('a'), run('c1')], { node: 'z' }, branching),
    ).toEqual({ done: 2, total: 3 });
  });

  it('keeps the first connection to the next node if not a condition node', () => {
    const forked = workflow(
      [agentNode('a'), agentNode('b'), agentNode('c'), agentNode('d')],
      {
        edges: [
          { from: 'a', to: 'b' },
          { from: 'a', to: 'c' },
          { from: 'c', to: 'd' },
        ],
      },
    );

    expect(countProgress([], { node: 'a' }, forked)).toEqual({
      done: 0,
      total: 2,
    });
  });

  it('returns the count of completed nodes after a task ends', () => {
    expect(
      countProgress(
        [run('a'), run('c1'), run('z')],
        { node: 'z', done: true },
        branching,
        { finished: true },
      ),
    ).toEqual({ done: 3, total: 3 });
  });

  it('keeps only the current node if definition not read or node not in definition', () => {
    const runs = [run('a')];

    expect(countProgress(runs, { node: 'b' }, undefined)).toEqual({
      done: 1,
      total: 2,
    });
    expect(countProgress(runs, { node: 'a', done: true }, undefined)).toEqual({
      done: 1,
      total: 1,
    });
    expect(countProgress(runs, { node: 'ghost' }, line)).toEqual({
      done: 1,
      total: 2,
    });
    expect(
      countProgress([run('ghost')], { node: 'ghost', done: true }, line),
    ).toEqual({ done: 1, total: 1 });
  });

  it('does not count connections leading to undefined nodes', () => {
    const dangling = workflow([agentNode('a')], {
      edges: [{ from: 'a', to: 'ghost' }],
    });

    expect(countProgress([], { node: 'a' }, dangling)).toEqual({
      done: 0,
      total: 1,
    });
  });

  it('ends even if cycle exists in edited and saved definition', () => {
    const cyclic = workflow(
      [agentNode('a'), conditionNode('c1', 'a.ok', true), agentNode('b')],
      {
        edges: [
          { from: 'a', to: 'c1' },
          { from: 'c1', when: 'match', to: 'a' },
          { from: 'c1', when: 'default', to: 'b' },
          { from: 'b', to: 'a' },
        ],
      },
    );

    expect(countProgress([], { node: 'a' }, cyclic)).toEqual({
      done: 0,
      total: 3,
    });
    expect(countProgress([run('a')], { node: 'b' }, cyclic)).toEqual({
      done: 1,
      total: 4,
    });
  });
});
