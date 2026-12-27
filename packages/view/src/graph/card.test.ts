import { branchLabel } from '../workflow';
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
import { switchHandleY, HANDLE_Y, NODE_HEIGHT } from './layout';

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
    expect(cardOf(agent('a', { effort: 'high' })).subtitle).toBe(
      '에이전트 · claude · sonnet · high',
    );
    expect(cardOf(agent('a', { agent: 'codex', model: 'gpt' })).subtitle).toBe(
      '에이전트 · codex · gpt',
    );
  });

  it('shows model selection is needed in a new node', () => {
    expect(cardOf(agent('a', { agent: '', model: '' })).subtitle).toBe(
      '에이전트 · 모델 선택',
    );
  });

  it('retains all prompt lines including references beyond the preview', () => {
    const prompt = {
      template: 'Visit {{agent_k3f9x2ab.url}}\nCheck\nReport\n{{input}}',
    };
    const row = section(cardOf(agent('a', { prompt })), '프롬프트')!.rows[0]!;
    expect(row.value).toBe(
      'Visit {Research.url}\nCheck\nReport\n{트리거 입력.텍스트}',
    );
    expect(row.parts).toEqual([
      { kind: 'text', text: 'Visit ' },
      {
        kind: 'chip',
        label: 'Research 결과 · url',
        source: 'Research',
        field: 'url',
        origin: 'agent',
      },
      { kind: 'text', text: '\nCheck\nReport\n' },
      {
        kind: 'chip',
        label: '트리거 입력 · 텍스트',
        source: '트리거 입력',
        field: '텍스트',
        origin: 'trigger',
      },
    ]);
    expect(section(cardOf(agent('a')), '프롬프트')?.rows).toEqual([
      { value: '프롬프트 없음', quiet: true },
    ]);
    expect(
      section(cardOf(agent('a', { prompt: '{{agent_b}} example' })), '프롬프트')
        ?.rows,
    ).toEqual([{ value: '{{agent_b}} example' }]);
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

  it('shows no implicit pause on an agent', () => {
    expect(section(cardOf(agent('a')), '완료 후')).toBeUndefined();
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

describe('branch and end nodes', () => {
  it('labels the target on the card and the typed comparison at the port', () => {
    const node = condition('c', {
      left: 'agent_k3f9x2ab.mine',
      cases: [
        { id: 'first', op: 'ne', value: true },
        { id: 'second', op: 'gte', value: '80' },
      ],
    });
    const card = cardOf(node);
    expect(card.sections.map((s) => [s.label, s.rows[0]?.value])).toEqual([
      ['비교 대상', '{Research.mine}'],
    ]);
    expect(card.branches).toBe(3);
    expect(branchLabel(node, 'first', t)).toBe('다름 (≠) true');
    expect(branchLabel(node, 'second', t)).toBe('이상 (≥) "80"');
  });
  it.each(['empty', 'not-empty'] as const)(
    'omits the comparison value for %s',
    (op) => {
      const node = condition('c', { cases: [{ id: 'test', op }] });
      expect(branchLabel(node, 'test', t)).toBe(t(`condition.${op}`));
    },
  );
  it('labels outcome and reason, preserving references and blank reasons', () => {
    const end = {
      id: 'end',
      name: 'Done',
      type: 'end',
      outcome: 'failed',
    } as const;
    const card = cardOf({
      ...end,
      memo: { template: '{{agent_k3f9x2ab.url}}' },
    });
    expect(section(card, '결과')?.rows).toEqual([
      { value: '실패', tone: 'red' },
    ]);
    expect(section(card, '사유')?.rows[0]?.parts).toEqual([
      {
        kind: 'chip',
        label: 'Research 결과 · url',
        source: 'Research',
        field: 'url',
        origin: 'agent',
      },
    ]);
    expect(section(cardOf(end), '사유')?.rows).toEqual([
      { value: '없음', quiet: true },
    ]);
  });
  it('shows the question and its independent output contract', () => {
    const card = cardOf({
      id: 'pick',
      name: 'Choose',
      type: 'compose',
      question: 'Where?',
      output: { type: 'string', enum: ['QA', 'Production'], default: 'QA' },
    });
    expect(card.sections.map((s) => s.kind)).toEqual(['question', 'output']);
  });
});

describe('has nodeCard with plugin node', () => {
  it('has subtitle as plugin name and node type name with no body', () => {
    const card = cardOf(plugin('p'), { kind: '알림 보내기' });

    expect(card.subtitle).toBe('셰프의 도구 · 알림 보내기');
    expect(section(card, '프롬프트')).toBeUndefined();
  });

  it('if display name matches type, subtitle shows only plugin name', () => {
    expect(
      cardOf(plugin('p', { name: '알림 보내기' }), { kind: '알림 보내기' })
        .subtitle,
    ).toBe('셰프의 도구');
  });

  it('places all multiline fields below ordinary options and before outputs without exposing passwords', () => {
    const pluginInfo = corePlugin();
    pluginInfo.nodes[0]!.input = {
      type: 'object',
      properties: {
        filename: { type: 'string' },
        content: { type: 'string', title: 'Contents', 'x-multiline': true },
        shared: { type: 'boolean' },
        note: { type: 'string', 'x-multiline': true },
        password: { type: 'string', format: 'password', 'x-multiline': true },
      },
    };
    const card = cardOf(
      plugin('save', {
        inputs: {
          filename: { value: 'summary.md' },
          content: { template: 'Report\n{{agent_k3f9x2ab.url}}' },
          shared: { value: true },
          note: { value: 'First\nSecond' },
          password: { value: 'do-not-show' },
        },
      }),
      { catalog: indexPlugins([pluginInfo]) },
    );
    expect(card.sections.map((s) => s.kind)).toEqual([
      'inputs',
      'text',
      'text',
      'output',
    ]);
    expect(card.sections[0]?.rows.map((r) => r.name)).toEqual([
      'filename',
      'shared',
      'password',
    ]);
    expect(section(card, 'Contents')?.rows[0]?.parts).toMatchObject([
      { kind: 'text', text: 'Report\n' },
      { kind: 'chip', source: 'Research', field: 'url' },
    ]);
    expect(section(card, 'note')?.rows[0]?.value).toBe('First\nSecond');
    expect(JSON.stringify(card)).not.toContain('do-not-show');
  });

  it('shows the prompt after session settings', () => {
    const card = cardOf(agent('run', { prompt: 'Review' }));
    expect(card.sections.map((s) => s.kind)).toEqual([
      'session',
      'prompt',
      'output',
    ]);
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
      {
        name: '내용',
        value: 'Result: {Research.summary}',
        parts: [
          { kind: 'text', text: 'Result: ' },
          {
            kind: 'chip',
            label: 'Research 결과 · summary',
            source: 'Research',
            field: 'summary',
            origin: 'agent',
          },
        ],
      },
    ]);

    expect(section(cardOf(plugin('p')), '입력')?.rows).toEqual([
      { name: '제목', value: '—', quiet: true },
    ]);
  });

  it('reference shows the source and property for nodes and trigger inputs', () => {
    const card = cardOf(
      plugin('p', {
        use: 'telegram/send-message',
        inputs: { chatId: 'input.chat', text: 'agent_k3f9x2ab' },
      }),
    );

    expect(section(card, '입력')?.rows).toEqual([
      {
        name: '채팅방 ID',
        value: '{트리거 입력.chat}',
        parts: [
          {
            kind: 'chip',
            label: '트리거 입력 · chat',
            source: '트리거 입력',
            field: 'chat',
            origin: 'trigger',
          },
        ],
      },
      {
        name: '텍스트',
        value: '{Research.본문}',
        parts: [
          {
            kind: 'chip',
            label: 'Research 결과 · 본문',
            source: 'Research',
            field: '본문',
            origin: 'agent',
          },
        ],
      },
    ]);
  });

  it('returns input even if not in schema', () => {
    const card = cardOf(
      plugin('p', { inputs: { title: 'input', extra: { value: 3 } } }),
    );

    expect(section(card, '입력')?.rows).toEqual([
      {
        name: '제목',
        value: '{트리거 입력.텍스트}',
        parts: [
          {
            kind: 'chip',
            label: '트리거 입력 · 텍스트',
            source: '트리거 입력',
            field: '텍스트',
            origin: 'trigger',
          },
        ],
      },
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
      {
        name: 'issue',
        value: '{트리거 입력.key}',
        parts: [
          {
            kind: 'chip',
            label: '트리거 입력 · key',
            source: '트리거 입력',
            field: 'key',
            origin: 'trigger',
          },
        ],
      },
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
      }),
    );
    expect(section(card, '프로필')?.rows).toEqual([{ value: 'Team bot' }]);
    expect(section(card, '완료 후')).toBeUndefined();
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
  it(`keeps all rows beyond the ${MAX_ROWS}-row preview`, () => {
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
      'p5',
      'p6',
      'p7',
    ]);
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
        { id: 's', on: 'list', from: { use: 'telegram/new-messages' } },
        { t, catalog },
      ).subtitle,
    ).toBe('Telegram · 새 메시지');
    expect(
      triggerCard(
        {
          id: 'm',
          on: 'list',
          from: { agent: { agent: 'claude', model: 'sonnet', prompt: '목록' } },
        },
        { t, catalog },
      ).subtitle,
    ).toBe('에이전트');
    expect(
      triggerCard(
        {
          id: 'm',
          on: 'list',
          from: {
            agent: {
              agent: 'claude',
              model: 'sonnet',
              effort: 'low',
              prompt: 'List',
            },
          },
        },
        { t, catalog },
      ).subtitle,
    ).toBe('에이전트 · sonnet · low');
    expect(
      triggerCard(
        { id: 'u', on: 'list', from: { use: 'jira/issues' } },
        { t, catalog },
      ).subtitle,
    ).toBe('jira/issues');
  });
  it('keeps trigger mappings above multiline sources and marks item references', () => {
    const card = triggerCard(
      {
        id: 'pick',
        on: 'list',
        from: { values: ['First', 'Second'] },
        input: 'item.path',
      },
      { t, catalog },
    );
    expect(card.sections.map((s) => s.kind)).toEqual([
      'trigger',
      'mapping',
      'values',
    ]);
    expect(card.sections[1]?.rows[0]?.parts).toMatchObject([
      { kind: 'chip', origin: 'trigger', label: 'item.path' },
    ]);
    expect(card.sections[2]?.rows[0]?.value).toBe('First\nSecond');
    const fixed = triggerCard(
      {
        id: 'fixed',
        on: 'cron',
        cron: '0 9 * * *',
        input: { value: 'One\nTwo' },
      },
      { t, catalog },
    );
    expect(fixed.sections[1]).toMatchObject({
      kind: 'text',
      rows: [{ value: 'One\nTwo' }],
    });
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
    expect(cardHeight(single)).toBeGreaterThan(NODE_HEIGHT);
    const batch = startCard(definitionOf({ input, taskMode: 'batch' }), t);
    expect(batch.sections[0]?.rows).toEqual([{ value: '객체 배열' }]);
    expect(batch.subtitle).toBe('모두 묶어 작업 1개');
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

  it('includes labeled prompt height and caps the preview at four lines', () => {
    const height = (prompt: string) =>
      cardHeight(cardOf(agent('a', { prompt })));
    expect(height('One\nTwo\nThree\nFour')).toBe(height('One') + 60);
    expect(height('One\nTwo\nThree\nFour\nFive')).toBe(
      height('One\nTwo\nThree\nFour'),
    );
  });

  it('keeps the connection ports independent of wrapped text', () => {
    expect(HANDLE_Y).toBe(29);
    expect(switchHandleY(1)).toBe(136);
  });
});
