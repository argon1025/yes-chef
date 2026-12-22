import { indexPlugins } from '../../plugins/model';
import { propertyNames, requiredNames } from '../../json';
import { describe, expect, it } from 'vitest';
import {
  agent,
  condition,
  definitionOf,
  edges,
  plugin,
} from '../../graph/fixtures';
import { createT } from '../../i18n';
import { BUILTIN_REFS } from '../../workflow';
import { pluginList } from '../../test/records';
import { isKnownRef, refOptions, sessionSources, type RefSource } from './refs';

const t = createT('ko');

describe('propertyNames', () => {
  it('returns object schema property names or empty list', () => {
    expect(
      propertyNames({ type: 'object', properties: { a: {}, b: {} } }),
    ).toEqual(['a', 'b']);
    expect(propertyNames({ type: 'string' })).toEqual([]);
    expect(propertyNames(undefined)).toEqual([]);
  });

  it('returns required property name', () => {
    expect(requiredNames({ required: ['a', 3, 'b'] })).toEqual(['a', 'b']);
    expect(requiredNames({})).toEqual([]);
  });
});

describe('refOptions', () => {
  const definition = definitionOf({
    input: { type: 'object', properties: { pr: { type: 'string' } } },
    nodes: [
      agent('n1', {
        name: 'Review',
        output: {
          type: 'object',
          properties: {
            mine: { type: 'boolean', title: 'Assigned to me' },
            summary: { description: '  Work summary ' },
          },
        },
      }),
      condition('c', { name: 'Is it mine' }),
      plugin('s', { name: 'Upload', use: 'telegram/send-message' }),
      plugin('m', { name: '알림' }),
      plugin('ghost', { name: 'Unknown', use: 'jira/comment' }),
      agent('later', { name: 'Later' }),
    ],
    edges: edges('n1>c', 'c>s:true', 's>m', 'm>ghost', 'ghost>later'),
  });
  const shape = (sources: RefSource[]) =>
    sources.map((source) => ({
      id: source.id,
      label: source.label,
      nearest: source.nearest,
      options: source.options.map((item) => [item.label, item.detail]),
    }));
  const builtins = expect.objectContaining({
    id: '$',
    label: '기본 변수',
    nearest: false,
  });

  it('exposes typed round and history values alongside the string builtins', () => {
    for (const language of ['ko', 'en'] as const) {
      const sources = refOptions(
        { ...definition, taskMode: 'batch' },
        'n1',
        indexPlugins(),
        createT(language),
      );
      const group = sources.find((source) => source.id === '$')!;
      expect(group.options.map((item) => item.ref)).toEqual(BUILTIN_REFS);
      for (const { ref, type, label, detail } of group.options) {
        expect(type).toBe(
          ref === '$history' || ref === '$task.attachments'
            ? 'array'
            : ref === '$round.number'
              ? 'integer'
              : ref === '$round.input'
                ? undefined
                : 'string',
        );
        expect(label).not.toContain('$');
        expect(detail).not.toContain('builtin.');
        expect(isKnownRef(sources, ref)).toBe(true);
      }
      expect(isKnownRef(sources, '$task')).toBe(false);
      expect(isKnownRef(sources, '$task.workspace.path')).toBe(false);
    }
  });

  it('in batch operation, selects entire array instead of item property', () => {
    const sources = refOptions(
      { ...definition, taskMode: 'batch' },
      'n1',
      indexPlugins(pluginList()),
      t,
    );
    expect(sources.find((source) => source.id === 'input')).toMatchObject({
      open: false,
      options: [{ ref: 'input', type: 'array', label: '트리거 입력 · 배열' }],
    });
  });

  it('accepts input, can run before this node, and selects full output of previous node and top-level property', () => {
    // Nodes with no output schema, such as condition nodes or chef-core/notify,
    // produce no results and thus return nothing. Nodes not available in the
    // loaded plugin (e.g., jira/comment) are not included since their result
    // shape is unknown.
    expect(
      shape(refOptions(definition, 'later', indexPlugins(pluginList()), t)),
    ).toEqual([
      {
        id: 's',
        label: '플러그인',
        nearest: true,
        options: [
          ['Upload 결과 · 전체', '객체 · messageId'],
          ['Upload 결과 · messageId', '숫자'],
        ],
      },
      {
        id: 'input',
        label: '시작 방식 · 직접 트리거',
        nearest: false,
        options: [
          ['트리거 입력 · 전체', '객체 · pr'],
          ['트리거 입력 · pr', '문자열'],
        ],
      },
      builtins,
      {
        id: 'n1',
        label: '에이전트',
        nearest: false,
        options: [
          ['Review 결과 · 전체', '객체 · mine, summary'],
          ['Review 결과 · mine', 'Assigned to me · 참·거짓'],
          ['Review 결과 · summary', 'Work summary'],
        ],
      },
    ]);
    expect(
      refOptions(definition, 'later', indexPlugins(pluginList()), t).flatMap(
        (source) => source.options.map((item) => item.ref),
      ),
    ).toEqual([
      's',
      's.messageId',
      'input',
      'input.pr',
      ...BUILTIN_REFS,
      'n1',
      'n1.mine',
      'n1.summary',
    ]);
  });

  it('keeps the node that produces results before it at the top if no node produces results', () => {
    const sources = refOptions(definition, 's', indexPlugins(pluginList()), t);
    expect(sources.map((source) => [source.id, source.nearest])).toEqual([
      ['n1', true],
      ['input', false],
      ['$', false],
    ]);
  });

  it('places the closest node to the branch junction at the top for each branch, then arranges the rest by proximity', () => {
    const merged = definitionOf({
      nodes: [
        agent('a', { name: '처음' }),
        agent('b', { name: 'Second' }),
        condition('c'),
        agent('d', { name: '참' }),
        agent('e', { name: '거짓' }),
        agent('f', { name: '종료' }),
      ],
      edges: edges('a>b', 'b>c', 'c>d:true', 'c>e:false', 'd>f', 'e>f'),
    });
    expect(
      refOptions(merged, 'f', indexPlugins(), t).map((source) => [
        source.id,
        source.nearest,
      ]),
    ).toEqual([
      ['d', true],
      ['e', true],
      ['input', false],
      ['$', false],
      ['b', false],
      ['a', false],
    ]);
  });

  it('returns the entire result as a single text (Markdown) for agent nodes without output schema', () => {
    const plain = definitionOf({
      nodes: [agent('a', { name: 'Research' }), agent('b')],
      edges: edges('a>b'),
    });
    expect(shape(refOptions(plain, 'b', indexPlugins(), t))[0]).toEqual({
      id: 'a',
      label: '에이전트',
      nearest: true,
      options: [['Research 결과 · 본문', '텍스트 (Markdown)']],
    });
  });

  it('keeps trigger input and default variables in the first node', () => {
    expect(
      shape(
        refOptions(
          definitionOf({ nodes: [agent('a')] }),
          'a',
          indexPlugins(),
          t,
        ),
      ),
    ).toEqual([
      {
        id: 'input',
        label: '시작 방식 · 직접 트리거',
        nearest: false,
        options: [
          ['트리거 입력 · 텍스트', '워크플로를 시작할 때 전달된 텍스트'],
        ],
      },
      builtins,
    ]);
  });

  it('selects path from trigger and node result for nested objects, without creating index in array', () => {
    const schema = {
      type: 'object',
      properties: {
        a: {
          type: 'object',
          properties: {
            b: { type: 'number', title: 'Count' },
            meta: {
              type: 'object',
              properties: { ready: { type: 'boolean' } },
            },
          },
        },
        tags: {
          type: 'array',
          items: { type: 'object', properties: { id: { type: 'string' } } },
        },
      },
    };
    const def = definitionOf({
      input: schema,
      nodes: [agent('n', { name: 'Review', output: schema }), condition('c')],
      edges: edges('n>c'),
    });
    const sources = refOptions(def, 'c', indexPlugins(), t);
    expect(sources[0]!.options.map((o) => o.ref)).toEqual([
      'n',
      'n.a',
      'n.a.b',
      'n.a.meta',
      'n.a.meta.ready',
      'n.tags',
    ]);
    expect(sources[0]!.options[2]).toMatchObject({
      label: 'Review 결과 · a.b',
      detail: 'Count · 숫자',
    });
    expect(isKnownRef(sources, 'input.a.meta.ready')).toBe(true);
    expect(isKnownRef(sources, 'n.a.missing')).toBe(false);
    expect(isKnownRef(sources, 'input.tags.0.id')).toBe(false);
  });

  it('keeps only one option for the same path if a dot-containing existing key exists in a sub-object', () => {
    const input = {
      type: 'object',
      properties: {
        outer: {
          type: 'object',
          properties: {
            a: { type: 'object', properties: { b: { type: 'number' } } },
            'a.b': { type: 'string', title: '원본' },
          },
        },
      },
    };
    const [source] = refOptions(
      definitionOf({ input, nodes: [condition('c')] }),
      'c',
      indexPlugins(),
      t,
    );
    const rows = source!.options.filter((o) => o.ref === 'input.outer.a.b');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.detail).toContain('원본');
  });

  it('updates the label when the node name changes', () => {
    const renamed = {
      ...definition,
      nodes: definition.nodes.map((node) =>
        node.id === 'n1' ? { ...node, name: 'Code review' } : node,
      ),
    };
    expect(
      refOptions(renamed, 'later', indexPlugins(pluginList()), t)
        .find((source) => source.id === 'n1')
        ?.options.map((item) => item.label),
    ).toEqual([
      'Code review 결과 · 전체',
      'Code review 결과 · mine',
      'Code review 결과 · summary',
    ]);
  });
});

describe('isKnownRef', () => {
  const definition = definitionOf({
    nodes: [
      agent('n1', {
        output: { type: 'object', properties: { summary: {} } },
      }),
      condition('c'),
      agent('n2'),
    ],
    edges: edges('n1>c', 'c>n2:true'),
  });
  const sources = refOptions(definition, 'n2', indexPlugins(), t);

  it('validates only values present in the list', () => {
    expect(isKnownRef(sources, 'n1')).toBe(true);
    expect(isKnownRef(sources, 'n1.summary')).toBe(true);
    expect(isKnownRef(sources, 'input')).toBe(true);
  });

  it('treats removed nodes, missing properties, nodes that produce no results, and self as issues', () => {
    expect(isKnownRef(sources, 'ghost')).toBe(false);
    expect(isKnownRef(sources, 'n1.nothing')).toBe(false);
    expect(isKnownRef(sources, 'c')).toBe(false);
    expect(isKnownRef(sources, 'n2')).toBe(false);
    expect(isKnownRef(sources, '')).toBe(false);
  });

  it('returns input property as valid when no property is defined in input schema', () => {
    expect(isKnownRef(sources, 'input.pr')).toBe(true);
    expect(isKnownRef(sources, 'input.')).toBe(false);
    const typed = refOptions(
      { ...definition, input: { type: 'object', properties: { pr: {} } } },
      'n2',
      indexPlugins(),
      t,
    );
    expect(isKnownRef(typed, 'input.pr')).toBe(true);
    expect(isKnownRef(typed, 'input.title')).toBe(false);
  });
});

describe('sessionSources', () => {
  it('keeps agent and model matching nodes active across all paths', () => {
    const fix = agent('fix');
    const definition = definitionOf({
      nodes: [
        agent('a'),
        agent('b', { agent: 'other' }),
        agent('c', { model: 'opus' }),
        condition('split'),
        agent('d'),
        fix,
      ],
      edges: edges('a>b', 'b>c', 'c>split', 'split>d', 'd>fix', 'split>fix'),
    });
    const sources = sessionSources(definition, fix, createT('ko'));
    expect(sources.map(({ id, disabled }) => [id, disabled])).toEqual([
      ['a', false],
      ['b', true],
      ['c', true],
      ['d', true],
    ]);
    expect(sources[1]?.label).toContain('에이전트가 달라');
    expect(sources[2]?.label).toContain('모델이 달라');
    expect(sources[3]?.label).toContain('경로');
  });
});
