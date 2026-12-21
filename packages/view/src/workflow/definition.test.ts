import { describe, expect, it } from 'vitest';
import { ancestors, INPUT_REF } from '@yes-chef/workflow';
import { agent, condition, definitionOf, edges } from '../graph/fixtures';

const diamond = definitionOf({
  nodes: [agent('a'), condition('c'), agent('t'), agent('f'), agent('m')],
  edges: edges('a>c', 'c>t:match', 'c>f:default', 't>m', 'f>m'),
});

describe('moved constant from core', () => {
  it('reserved ID pointing to input is input', () => {
    expect(INPUT_REF).toBe('input');
  });
});

describe('ancestors', () => {
  it('gathers all nodes that can run before this node', () => {
    expect(ancestors(diamond, 'm')).toEqual(new Set(['t', 'f', 'c', 'a']));
    expect(ancestors(diamond, 't')).toEqual(new Set(['c', 'a']));
  });

  it('the first node has no preceding nodes', () => {
    expect(ancestors(diamond, 'a')).toEqual(new Set());
  });

  it('terminates even with cyclic connections', () => {
    const looped = definitionOf({
      nodes: [agent('a'), agent('b')],
      edges: edges('a>b', 'b>a'),
    });

    expect(ancestors(looped, 'a')).toEqual(new Set(['a', 'b']));
  });
});

describe('forward reachability through ancestor sets', () => {
  it('returns true when reaching through a connection', () => {
    expect(ancestors(diamond, 'm').has('a')).toBe(true);
    expect(ancestors(diamond, 'f').has('t')).toBe(false);
  });

  it('returns true only when there is a path back to itself', () => {
    expect(ancestors(diamond, 'a').has('a')).toBe(false);
  });
});
