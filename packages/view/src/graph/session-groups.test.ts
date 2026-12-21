import type { WorkflowDefinition } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { agent, condition, definitionOf, edges } from './fixtures';
import { SESSION_TONES, sessionGroups } from './session-groups';

/** node ID → node ID of the same group. Contains only nodes within the group */
const membersOf = (definition: WorkflowDefinition) =>
  Object.fromEntries(
    [...sessionGroups(definition)].map(([id, group]) => [id, group.members]),
  );

const from = (id: string) => ({ mode: 'continue' as const, from: id });

describe('returns sessionGroups when a target is selected', () => {
  it('keeps selected nodes grouped but excludes session nodes that are not part of the group', () => {
    const definition = definitionOf({
      nodes: [
        agent('dev', { name: 'Development' }),
        agent('review', { name: 'Review' }),
        agent('fix', { name: 'Apply feedback', session: from('dev') }),
      ],
      edges: edges('dev>review', 'review>fix'),
    });

    const groups = sessionGroups(definition);
    expect(groups.get('dev')).toEqual({
      tone: 'teal',
      group: 0,
      members: ['dev', 'fix'],
    });
    expect(groups.get('fix')).toBe(groups.get('dev'));
    expect(groups.has('review')).toBe(false);
  });

  it('returns paired nodes merged in sequence, with nodes defined in order', () => {
    const definition = definitionOf({
      nodes: [
        agent('c', { session: from('b') }),
        agent('a'),
        agent('b', { session: from('a') }),
      ],
      start: 'a',
      edges: edges('a>b', 'b>c'),
    });

    expect(membersOf(definition)).toEqual({
      a: ['c', 'a', 'b'],
      b: ['c', 'a', 'b'],
      c: ['c', 'a', 'b'],
    });
  });

  it('keeps nodes not present, non-agent nodes, or self-selection ungrouped', () => {
    const definition = definitionOf({
      nodes: [
        condition('check'),
        agent('a', { session: from('ghost') }),
        agent('b', { session: from('check') }),
        agent('c', { session: from('c') }),
      ],
      edges: edges('check>a:match', 'a>b', 'b>c'),
    });

    expect(sessionGroups(definition).size).toBe(0);
  });

  it('keeps nodes from another agent ungrouped', () => {
    const definition = definitionOf({
      nodes: [
        agent('claude'),
        agent('codex', { agent: 'codex', session: from('claude') }),
        agent('codex2', { agent: 'codex', session: from('codex') }),
        agent('claude2', { session: from('claude') }),
      ],
      edges: edges('claude>codex', 'codex>codex2', 'codex2>claude2'),
    });

    expect(membersOf(definition)).toEqual({
      claude: ['claude', 'claude2'],
      codex: ['codex', 'codex2'],
      codex2: ['codex', 'codex2'],
      claude2: ['claude', 'claude2'],
    });
  });

  it('keeps nodes unreachable from start or with different model ungrouped', () => {
    const definition = definitionOf({
      nodes: [
        agent('a'),
        agent('b', { model: 'opus', session: from('a') }),
        agent('c', { session: from('a') }),
      ],
      edges: edges('a>b'),
    });
    expect(membersOf(definition)).toEqual({});
  });
});

describe('returns sessionGroups by color', () => {
  it('assigns color to the first node in each group in order of definition, cycling after five', () => {
    const pairs = Array.from({ length: 6 }, (_, index) => [
      agent(`a${index}`),
      agent(`b${index}`, { session: from(`a${index}`) }),
    ]);
    // The last group has a node defined before it in the definition
    const last = pairs.pop()!.reverse();
    const path = [...pairs.flat(), ...last.toReversed()];
    const definition = definitionOf({
      nodes: [...last, ...pairs.flat()],
      start: path[0]!.id,
      edges: path.slice(1).map((n, i) => ({ from: path[i]!.id, to: n.id })),
    });

    const groups = sessionGroups(definition);
    expect(
      ['b5', 'a0', 'a1', 'a2', 'a3', 'a4'].map((id) => groups.get(id)),
    ).toEqual(
      ['teal', 'pink', 'lime', 'orange', 'indigo', 'teal'].map((tone, group) =>
        expect.objectContaining({ tone, group }),
      ),
    );
    expect(groups.get('b5')?.members).toEqual(['b5', 'a5']);
    expect(SESSION_TONES).toEqual(['teal', 'pink', 'lime', 'orange', 'indigo']);
  });
});
