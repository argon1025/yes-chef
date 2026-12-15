import { indexPlugins, type PluginIndex as Catalog } from '../plugins/model';
import { describe, expect, it } from 'vitest';
import { createT } from '../i18n';
import { corePlugin, profileList, telegramPlugin } from '../test/records';
import {
  cardHeight,
  MAX_ROWS,
  nodeCard,
  triggerCard,
  startCard,
  type CardSection,
  type NodeCard,
} from './card';
import { agent, condition, definitionOf, plugin } from './fixtures';
import { FALSE_HANDLE_Y, HANDLE_Y, NODE_HEIGHT } from './layout';

const t = createT('ko');
const catalog: Catalog = indexPlugins(
  [corePlugin(), telegramPlugin()],
  profileList(),
);

const research = agent('agent_k3f9x2ab', { name: 'Research' });
const definition = definitionOf({
  nodes: [research, agent('agent_b', { name: '정리' })],
});

const cardOf = (
  node: Parameters<typeof nodeCard>[1],
  options: { kind?: string; catalog?: Catalog } = {},
): NodeCard =>
  nodeCard({ ...definition, nodes: [...definition.nodes, node] }, node, {
    t,
    kind: options.kind ?? '노드',
    catalog: options.catalog ?? catalog,
  });
const section = (card: NodeCard, label: string): CardSection | undefined =>
  card.sections.find((item) => item.label === label);

describe('nodeCard returns an agent node', () => {
  it('subtitle is type agent model', () => {
    expect(cardOf(agent('a')).subtitle).toBe('에이전트 · claude · sonnet');
    expect(cardOf(agent('a', { agent: 'codex', model: 'gpt' })).subtitle).toBe(
      '에이전트 · codex · gpt',
    );
  });

  it('shows model selection is needed in a new node', () => {
    expect(cardOf(agent('a', { agent: '', model: '' })).subtitle).toBe(
      '에이전트 · 모델 선택',
    );
  });

  it('body is the first three lines of the prompt and is blank if empty, otherwise a transparent text placeholder', () => {
    const card = cardOf(
      agent('a', {
        prompt: '  Find a topic\nCollect sources\nSummarize\nSend\n',
      }),
    );
    expect(card.body).toEqual({
      text: 'Find a topic\nCollect sources\nSummarize',
      title: 'Find a topic\nCollect sources\nSummarize\nSend',
      lines: 3,
    });
    expect(cardOf(agent('a')).body).toEqual({
      text: '프롬프트 없음',
      title: '프롬프트 없음',
      lines: 3,
      empty: true,
    });
  });

  it('string template prompt body splits chip sections by chip values with property names, and hides the node ID section', () => {
    const card = cardOf(
      agent('a', {
        prompt: {
          template:
            '{{agent_k3f9x2ab.url}}로 가서\n결과를 확인하세요\n{{input}}\n끝',
        },
      }),
    );
    expect(card.body).toEqual({
      text: '[Research 결과 · url]로 가서\n결과를 확인하세요\n[트리거 입력 · 텍스트]',
      // The main body draws this piece. The lines from the fourth line onward are omitted.
      parts: [
        { kind: 'chip', label: 'Research 결과 · url' },
        { kind: 'text', text: '로 가서\n결과를 확인하세요\n' },
        { kind: 'chip', label: '트리거 입력 · 텍스트' },
      ],
      title:
        '[Research 결과 · url]로 가서\n결과를 확인하세요\n[트리거 입력 · 텍스트]\n끝',
      lines: 3,
    });
    expect(card.body?.title).not.toContain('agent_k3f9x2ab');
    // The {{}} in the text prompt are kept exactly as written.
    const plain = cardOf(agent('a', { prompt: '{{agent_b}} example' })).body;
    expect(plain?.text).toBe('{{agent_b}} example');
    // A body without chips does not include the piece.
    expect(plain?.parts).toBeUndefined();
    // A composition with only chips is not empty.
    expect(
      cardOf(agent('a', { prompt: { template: ' {{agent_b}} ' } })).body,
    ).toEqual({
      text: '[정리 결과 · 본문]',
      parts: [{ kind: 'chip', label: '정리 결과 · 본문' }],
      title: '[정리 결과 · 본문]',
      lines: 3,
    });
  });

  it("session shows either a new session or the node's session name and compact mode", () => {
    expect(section(cardOf(agent('a')), '세션')?.rows).toEqual([
      { value: '새 세션' },
    ]);
    expect(
      section(
        cardOf(
          agent('a', {
            session: {
              mode: 'continue',
              from: 'agent_k3f9x2ab',
              compact: true,
            },
          }),
        ),
        '세션',
      )?.rows,
    ).toEqual([{ value: '재사용 · Research · 전송 전 컨텍스트 압축' }]);
    expect(
      section(
        cardOf(agent('a', { session: { mode: 'continue', from: '' } })),
        '세션',
      )?.rows,
    ).toEqual([{ value: '재사용 · 노드 선택' }]);
  });

  it('confirmation after completion is shown only when enabled', () => {
    expect(section(cardOf(agent('a')), '완료 후')).toBeUndefined();
    expect(
      section(cardOf(agent('a', { pauseAfter: true })), '완료 후')?.rows,
    ).toEqual([{ value: '확인 요청' }]);
  });

  it('output schema is text (Markdown) if no output schema is provided', () => {
    expect(section(cardOf(agent('a')), '출력')?.rows).toEqual([
      { value: '텍스트 (Markdown)' },
    ]);
  });

  it('object output schema shows name and description per property, and format if no description is provided', () => {
    const card = cardOf(
      agent('a', {
        output: {
          type: 'object',
          properties: {
            summary: { type: 'string', description: 'Work summary' },
            url: { type: 'string', description: 'Source URL' },
            count: { type: 'integer' },
            level: { enum: ['low', 'high'] },
          },
        },
      }),
    );

    expect(section(card, '출력')?.rows).toEqual([
      { name: 'summary', code: true, value: 'Work summary', quiet: true },
      { name: 'url', code: true, value: 'Source URL', quiet: true },
      { name: 'count', code: true, value: '정수', quiet: true },
      { name: 'level', code: true, value: '선택지', quiet: true },
    ]);
  });

  it('non-object output schema is a single format line', () => {
    expect(
      section(cardOf(agent('a', { output: { type: 'boolean' } })), '출력')
        ?.rows,
    ).toEqual([{ value: '참·거짓' }]);
  });

  it('returns no input row', () => {
    expect(section(cardOf(agent('a')), '입력')).toBeUndefined();
  });
});

describe('has nodeCard with condition node', () => {
  it('has subtitle as condition and body as value · operator · comparison value with no output', () => {
    const card = cardOf(
      condition('c', { left: 'agent_k3f9x2ab.mine', op: 'ne', right: true }),
    );

    expect(card.subtitle).toBe('조건');
    expect(card.body).toEqual({
      text: 'Research 결과 · mine ≠ true',
      title: 'Research 결과 · mine ≠ true',
      lines: 1,
    });
    expect(card.sections).toEqual([
      {
        kind: 'output',
        label: '출력',
        rows: [{ value: '없음', quiet: true }],
        more: 0,
      },
    ]);
    expect(
      cardOf(condition('c', { left: 'input', op: 'contains', right: 'fix' }))
        .body?.text,
    ).toBe('트리거 입력 · 텍스트 포함 "fix"');
  });

  it('size comparison shows operator, text operation shows natural language', () => {
    const text = (patch: Parameters<typeof condition>[1]) =>
      cardOf(condition('c', { left: 'agent_k3f9x2ab.mine', ...patch })).body
        ?.text;

    expect(text({ op: 'gte', right: '80' })).toBe(
      'Research 결과 · mine ≥ "80"',
    );
    expect(text({ op: 'lt', right: 3 })).toBe('Research 결과 · mine < 3');
    expect(text({ op: 'not-contains', right: 'wip' })).toBe(
      'Research 결과 · mine 미포함 "wip"',
    );
    expect(text({ op: 'starts-with', right: 'feat' })).toBe(
      'Research 결과 · mine 다음으로 시작 "feat"',
    );
  });

  it('empty, not-empty show only comparison value and operator without comparison value', () => {
    const text = (op: 'empty' | 'not-empty') =>
      cardOf(
        condition('c', {
          left: 'agent_k3f9x2ab.mine',
          op,
          right: undefined,
        }),
      ).body?.text;

    expect(text('empty')).toBe('Research 결과 · mine 비어 있음');
    expect(text('not-empty')).toBe('Research 결과 · mine 비어 있지 않음');
  });
});

describe('has nodeCard with plugin node', () => {
  it('has subtitle as plugin name and node type name with no body', () => {
    const card = cardOf(plugin('p'), { kind: '알림 보내기' });

    expect(card.subtitle).toBe('셰프의 도구 · 알림 보내기');
    expect(card.body).toBeUndefined();
  });

  it('if display name matches type, subtitle shows only plugin name', () => {
    expect(
      cardOf(plugin('p', { name: '알림 보내기' }), { kind: '알림 보내기' })
        .subtitle,
    ).toBe('셰프의 도구');
  });

  it('shows input values from input schema and only missing required fields', () => {
    const card = cardOf(
      plugin('p', {
        inputs: {
          title: { value: 'Research complete' },
          body: { template: 'Result: {{agent_k3f9x2ab.summary}}' } as never,
        },
      }),
    );
    expect(section(card, '입력')?.rows).toEqual([
      { name: '제목', value: '"Research complete"' },
      { name: '내용', value: 'Result: [Research 결과 · summary]' },
    ]);

    expect(section(cardOf(plugin('p')), '입력')?.rows).toEqual([
      { name: '제목', value: '—', quiet: true },
    ]);
  });

  it('reference shows node name · property, full result, trigger input', () => {
    const card = cardOf(
      plugin('p', {
        use: 'telegram/send-message',
        inputs: { chatId: 'input.chat', text: 'agent_k3f9x2ab' },
      }),
    );

    expect(section(card, '입력')?.rows).toEqual([
      { name: '채팅방 ID', value: '트리거 입력 · chat' },
      { name: '텍스트', value: 'Research 결과 · 본문' },
    ]);
  });

  it('returns input even if not in schema', () => {
    const card = cardOf(
      plugin('p', { inputs: { title: 'input', extra: { value: 3 } } }),
    );

    expect(section(card, '입력')?.rows).toEqual([
      { name: '제목', value: '트리거 입력 · 텍스트' },
      { name: 'extra', value: '3' },
    ]);
  });

  it('returns property if output schema exists, otherwise returns absence, and shows — for failed nodes', () => {
    expect(
      section(cardOf(plugin('p', { use: 'telegram/send-message' })), '출력')
        ?.rows,
    ).toEqual([{ name: 'messageId', code: true, value: '숫자', quiet: true }]);
    expect(section(cardOf(plugin('p')), '출력')?.rows).toEqual([
      { value: '없음', quiet: true },
    ]);
    expect(
      section(cardOf(plugin('p', { use: 'jira/comment' })), '출력')?.rows,
    ).toEqual([{ value: '—', quiet: true }]);
  });

  it('shows only the input for failed nodes', () => {
    const card = cardOf(
      plugin('p', { use: 'jira/comment', inputs: { issue: 'input.key' } }),
    );

    expect(section(card, '입력')?.rows).toEqual([
      { name: 'issue', value: '트리거 입력 · key' },
    ]);
    expect(section(cardOf(plugin('p', { use: 'jira/comment' })), '입력')).toBe(
      undefined,
    );
  });

  it('shows name for plugin profile, ID for unknown plugin profile, and shows only when enabled', () => {
    const card = cardOf(
      plugin('p', {
        use: 'telegram/send-message',
        profile: 'p-2',
        pauseAfter: true,
      }),
    );
    expect(section(card, '프로필')?.rows).toEqual([{ value: 'Team bot' }]);
    expect(section(card, '완료 후')?.rows).toEqual([{ value: '확인 요청' }]);
    expect(
      section(cardOf(plugin('p', { profile: 'gone' })), '프로필')?.rows,
    ).toEqual([{ value: 'gone' }]);
    expect(section(cardOf(plugin('p')), '프로필')).toBeUndefined();
  });

  it('groups by setting, input, output order', () => {
    const card = cardOf(
      plugin('p', { use: 'telegram/send-message', profile: 'p-1' }),
    );

    expect(card.sections.map((item) => [item.kind, item.label])).toEqual([
      ['profile', '프로필'],
      ['inputs', '입력'],
      ['output', '출력'],
    ]);
  });
});

describe('nodeCard: row count', () => {
  it(`shows up to ${MAX_ROWS} rows per group, rest reduced to N others`, () => {
    const properties = Object.fromEntries(
      Array.from({ length: 8 }, (_, index) => [
        `p${index}`,
        { type: 'string' },
      ]),
    );
    const card = cardOf(agent('a', { output: { type: 'object', properties } }));
    const output = section(card, '출력')!;

    expect(output.rows.map((row) => row.name)).toEqual([
      'p0',
      'p1',
      'p2',
      'p3',
      'p4',
    ]);
    expect(output.more).toBe(3);
  });
});

describe('individual trigger and start block', () => {
  it('CLI call displays command execution and standard input', () => {
    const card = triggerCard({ id: 'cli', on: 'cli' }, { t, catalog });
    expect(card.subtitle).toBe('명령어로 실행');
    expect(card.sections[0]).toMatchObject({
      icon: 'cli',
      rows: [{ value: '표준 입력' }],
    });
  });

  it('each trigger card confirms schedule, source, and target item', () => {
    const card = triggerCard(
      {
        id: 'c',
        on: 'cron',
        cron: '*/5 * * * *',
        from: { values: ['a', 'b'] },
      },
      { t, catalog },
    );
    expect(card.subtitle).toBe('*/5 * * * * · 고정 목록');
    expect(card.sections[0]).toMatchObject({
      icon: 'cron',
      rows: [{ value: '배열 · 새 항목만' }],
    });
    expect(
      triggerCard(
        { id: 's', on: 'manual', from: { use: 'telegram/new-messages' } },
        { t, catalog },
      ).subtitle,
    ).toBe('Telegram · 새 메시지');
    expect(
      triggerCard(
        {
          id: 'm',
          on: 'manual',
          from: { agent: { agent: 'claude', model: 'sonnet', prompt: '목록' } },
        },
        { t, catalog },
      ).subtitle,
    ).toBe('에이전트');
    expect(
      triggerCard(
        { id: 'u', on: 'manual', from: { use: 'jira/issues' } },
        { t, catalog },
      ).subtitle,
    ).toBe('jira/issues');
  });
  it('returns task unit and output format from start block', () => {
    const input = {
      type: 'object',
      properties: { pr: { type: 'string', description: 'PR 주소' } },
    };
    const single = startCard(definitionOf({ input }), t);
    expect(single.sections[0]?.rows).toEqual([
      { name: 'pr', code: true, value: 'PR 주소', quiet: true },
    ]);
    expect(single.subtitle).toBe('항목당 작업 1개');
    expect(cardHeight(single)).toBe(NODE_HEIGHT);
    const batch = startCard(definitionOf({ input, taskMode: 'batch' }), t);
    expect(batch.sections[0]?.rows).toEqual([{ value: '객체 배열' }]);
    expect(batch.subtitle).toBe('호출당 작업 1개');
    expect(startCard(definitionOf({}), t).sections[0]?.rows).toEqual([
      { value: '텍스트' },
    ]);
    expect(
      startCard(definitionOf({ triggers: [] }), t).sections[0]?.rows,
    ).toEqual([{ value: '트리거가 없습니다', warning: true }]);
  });
});

describe('cardHeight', () => {
  it('keeps card with title and one row as smallest height', () => {
    expect(cardHeight(cardOf(plugin('p', { use: 'jira/comment' })))).toBe(
      NODE_HEIGHT,
    );
  });

  it('increases height by amount of line between body and group', () => {
    // Title 34 + top and bottom padding 24 + body (one line 32 + spacing 10) + two rows (session, output) with a
    // line between the group 13 + spacing 0.
    expect(cardHeight(cardOf(agent('a')))).toBe(
      24 + 34 + 42 + 10 + 18 + 13 + 18,
    );
    expect(
      cardHeight(cardOf(agent('a', { prompt: 'One\nTwo\nThree\nFour' }))),
    ).toBe(24 + 34 + 10 + 14 + 54 + 10 + 18 + 13 + 18);
  });

  it('sets output point height to center between title line and condition expression box', () => {
    expect(HANDLE_Y).toBe(12 + 34 / 2);
    expect(FALSE_HANDLE_Y).toBe(12 + 34 + 10 + 32 / 2);
  });
});
