import { describe, expect, it } from 'vitest';
import { ancestors, canReach, INPUT_REF } from './definition';
import { agent, condition, definitionOf, edges } from '../graph/fixtures';

const diamond = definitionOf({
  nodes: [agent('a'), condition('c'), agent('t'), agent('f'), agent('m')],
  edges: edges('a>c', 'c>t:true', 'c>f:false', 't>m', 'f>m'),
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

describe('canReach', () => {
  it('returns true when reaching through a connection', () => {
    expect(canReach(diamond, 'a', 'm')).toBe(true);
    expect(canReach(diamond, 't', 'f')).toBe(false);
  });

  it('returns true only when there is a path back to itself', () => {
    expect(canReach(diamond, 'a', 'a')).toBe(false);
  });
});
