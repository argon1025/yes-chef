import { Preferences } from '../../app/Preferences';
/**
 * Tests connecting values to input fields in the editor. The input field
 * component itself is covered in `ValueField.test.tsx`, and mapping issues to
 * fields in `issues.test.ts`.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  Issue,
  WorkflowDefinition,
  WorkflowDetail,
} from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { stubFetch, type FakeRequest } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentInfo,
  config,
  pluginList,
  profileList,
  workflowDefinition,
  workflowDetail,
} from '../../test/records';
import { WorkflowEditorScreen } from './WorkflowEditorScreen';

const builtinLabels = [
  '현재 시각',
  '오늘 날짜',
  '현재 작업 경로',
  '워크플로 공유 경로',
  '작업 제목',
  '작업 ID',
  '작업 생성 시각',
  '첨부 파일 경로',
  '워크플로 이름',
  '현재 노드 이름',
  '시작 방식',
  '회차 입력',
  '회차 번호',
  '실행 이력',
];

/**
 * Review (with output schema) → Is this my PR? (conditional) → Report (Telegram) → Alert (no result) →
 * Confirmation (agent, string template prompt)
 */
const definition: WorkflowDefinition = workflowDefinition({
  input: { type: 'object', properties: { pr: { type: 'string' } } },
  nodes: [
    {
      id: 'agent_review',
      type: 'agent',
      name: 'Review',
      agent: 'claude',
      model: 'sonnet',
      prompt: '',
      output: {
        type: 'object',
        properties: { summary: { type: 'string' }, mine: { type: 'boolean' } },
      },
    },
    {
      id: 'cond_mine',
      type: 'switch',
      name: 'Is it mine',
      left: 'agent_review.mine',
      cases: [{ id: 'match', op: 'eq', value: true }],
    },
    {
      id: 'plugin_send',
      type: 'plugin',
      name: 'Report',
      use: 'telegram/send-message',
      profile: 'p-1',
      inputs: {
        chatId: { value: '1234' },
        text: { template: 'Result: {{agent_review.summary}} ({{ghost.x}})' },
        legacy: 'cond_mine',
      },
    },
    {
      id: 'plugin_notify',
      type: 'plugin',
      name: '알림',
      use: 'chef-core/notify',
      inputs: { title: 'plugin_send.messageId' },
    },
    {
      id: 'agent_check',
      type: 'agent',
      name: '확인',
      agent: 'claude',
      model: 'sonnet',
      prompt: { template: 'Check {{agent_review.summary}}' },
    },
  ],
  edges: [
    { from: 'agent_review', to: 'cond_mine' },
    { from: 'cond_mine', to: 'plugin_send', when: 'match' },
    { from: 'cond_mine', to: 'plugin_notify', when: 'default' },
    { from: 'plugin_send', to: 'plugin_notify' },
    { from: 'plugin_notify', to: 'agent_check' },
  ],
  start: 'agent_review',
});

function setup(
  check: (definition: WorkflowDefinition) => {
    errors?: Issue[];
    warnings?: Issue[];
  } = () => ({}),
) {
  const requests = stubFetch({
    'GET /api/config': config(),
    'GET /api/agents': [agentInfo()],
    'GET /api/plugins?language=ko': pluginList(),
    'GET /api/profiles': profileList(),
    'GET /api/workflows/pr-review': workflowDetail({ definition }),
    'GET /api/tasks?workflow=pr-review': [],
    'POST /api/workflows/validate': (request: FakeRequest) => {
      const body = request.body as { definition: WorkflowDefinition };
      return {
        definition: null,
        errors: [],
        warnings: [],
        ...check(body.definition),
      };
    },
    'PUT /api/workflows/pr-review': (request: FakeRequest) =>
      workflowDetail({
        definition: (request.body as { definition: WorkflowDefinition })
          .definition,
      }) satisfies WorkflowDetail,
  });
  renderWithClient(
    <Preferences>
      <WorkflowEditorScreen id="pr-review" />
    </Preferences>,
    createQueryClient(),
  );
  return requests;
}

const panel = () => screen.getByRole('complementary', { name: '설정' });
const pickNode = async (name: string) => {
  const list = await screen.findByRole('list', { name: '노드 목록' });
  await userEvent.click(within(list).getByRole('button', { name }));
};
const chipsIn = (element: HTMLElement) =>
  [...element.querySelectorAll('.vf-chip')].map((chip) => chip.textContent);

describe('connects editor value', () => {
  it('plugin node inputs show chip as node name and displays reference not in list without changing value', async () => {
    const requests = setup();
    await pickNode('Report');
    const form = within(panel());

    const text = form.getByRole('textbox', { name: '텍스트 (필수)' });
    expect(text).toHaveTextContent('Result: {Review.summary} ({ghost.x})');
    expect(chipsIn(text)).toEqual(['{Review.summary}', '{ghost.x}']);
    expect(text.querySelector('[data-problem]')).toHaveTextContent('{ghost.x}');
    // There's a chip showing inputs not in the schema, along with a button to remove them.
    const legacy = form.getByRole('group', { name: 'legacy' });
    expect(chipsIn(legacy)).toEqual(['{Is it mine.전체}']);

    // If only opened and not saved, the input values remain unchanged.
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(
        requests.find((request) => request.method === 'PUT'),
      ).toBeDefined(),
    );
    const saved = (
      requests.find((request) => request.method === 'PUT')!.body as {
        definition: WorkflowDefinition;
      }
    ).definition;
    expect(saved.nodes[2]).toEqual(definition.nodes[2]);
  });

  it('removes inputs not in schema via remove button', async () => {
    const requests = setup();
    await pickNode('Report');
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'legacy 입력 삭제' }),
    );
    await waitFor(() => {
      const last = requests
        .filter((request) => request.url === '/api/workflows/validate')
        .at(-1)?.body as { definition: WorkflowDefinition } | undefined;
      expect(last?.definition.nodes[2]).toMatchObject({
        inputs: {
          chatId: { value: '1234' },
          text: { template: 'Result: {{agent_review.summary}} ({{ghost.x}})' },
        },
      });
      expect(
        (last?.definition.nodes[2] as { inputs: object }).inputs,
      ).not.toHaveProperty('legacy');
    });
  });

  it("when another node's name changes, chip name updates but connection stays as node ID", async () => {
    const requests = setup();
    await pickNode('Review');
    const name = within(panel()).getByRole('textbox', { name: '이름' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Code review');
    await pickNode('Report');

    const text = within(panel()).getByRole('textbox', {
      name: '텍스트 (필수)',
    });
    expect(chipsIn(text)).toEqual(['{Code review.summary}', '{ghost.x}']);
    const ref = text.querySelector('[data-ref="agent_review.summary"]');
    expect(ref).toHaveAttribute('contenteditable', 'false');
    expect(ref?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    await waitFor(() => {
      const last = requests
        .filter((request) => request.url === '/api/workflows/validate')
        .at(-1)?.body as { definition: WorkflowDefinition } | undefined;
      expect(last?.definition.nodes[0]).toMatchObject({ name: 'Code review' });
      expect(last?.definition.nodes[2]).toMatchObject({
        inputs: {
          text: { template: 'Result: {{agent_review.summary}} ({{ghost.x}})' },
        },
      });
    });
  });

  it('value list does not include nodes that do not produce output (conditions, plugins with no output)', async () => {
    setup();
    await pickNode('알림');
    await userEvent.click(
      within(panel()).getByRole('button', {
        name: '제목 (필수)에 변수 삽입',
      }),
    );
    const list = await screen.findByRole('listbox', {
      name: '선택 가능한 값',
    });
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.getAttribute('aria-label')),
    ).toEqual([
      // Report runs after Review through the true branch. The condition in
      // between produces no result, so Review is the nearest node with one.
      'Review 결과 · 전체',
      'Review 결과 · summary',
      'Review 결과 · mine',
      'Report 결과 · 전체',
      'Report 결과 · messageId',
      '트리거 입력 · 전체',
      '트리거 입력 · pr',
      ...builtinLabels,
    ]);
    expect(
      within(list)
        .getAllByRole('group')
        .filter((group) => group.textContent?.includes('직전 노드')),
    ).toHaveLength(2);
  });

  it('template-not-text and ref-no-result checks appear in the input field. Condition ref issues show in comparison value', async () => {
    setup((): { errors: Issue[] } => ({
      errors: [
        {
          path: ['inputs', 'legacy'],
          code: 'ref-no-result',
          params: { ref: 'Is it mine' },
          message:
            'inputs.legacy — The referenced node produces no result: Is it mine',
          node: 'plugin_send',
        },
        {
          path: ['inputs', 'chatId'],
          code: 'template-not-text',
          params: { expected: 'number', field: 'chatId' },
          message:
            'Input chatId of telegram/send-message expects number and cannot accept a text template.',
          node: 'plugin_send',
        },
        {
          path: ['left'],
          code: 'ref-never-before',
          params: { ref: 'Review.mine' },
          message:
            'left — The referenced node cannot run before this node: Review.mine',
          node: 'cond_mine',
        },
      ],
    }));
    await pickNode('Report');
    const form = within(panel());
    await waitFor(() =>
      expect(form.getByRole('group', { name: 'legacy' })).toHaveTextContent(
        '참조한 노드가 결과를 반환하지 않습니다. Is it mine',
      ),
    );
    expect(
      form.getByRole('group', { name: '채팅방 ID (필수)' }),
    ).toHaveTextContent('“채팅방 ID” 입력은 number 형식입니다.');
    expect(
      form.queryByRole('list', { name: '노드 검증 결과' }),
    ).not.toBeInTheDocument();

    // When clicking the verification result, navigate to the settings field of that node
    await userEvent.click(
      screen.getByRole('button', { name: /^오류, Is it mine: 참조한 노드가/ }),
    );
    const left = within(panel()).getByRole('group', { name: '비교할 값' });
    expect(left).toHaveTextContent('{Review.mine}');
    expect(left).toHaveTextContent(
      '이 노드보다 먼저 실행될 수 없습니다. Review.mine',
    );
  });

  it("condition node's comparison value is selected and changed from a list of chips", async () => {
    const requests = setup();
    await pickNode('Is it mine');
    const form = within(panel());
    expect(form.queryByRole('textbox', { name: '비교할 값' })).toBeNull();
    await userEvent.click(form.getByRole('button', { name: '비교할 값 선택' }));
    const list = await screen.findByRole('listbox', {
      name: '선택 가능한 값',
    });
    // The review is the nearest preceding node that outputs a result
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.getAttribute('aria-label')),
    ).toEqual([
      'Review 결과 · 전체',
      'Review 결과 · summary',
      'Review 결과 · mine',
      '트리거 입력 · 전체',
      '트리거 입력 · pr',
      ...builtinLabels,
    ]);
    await userEvent.click(
      within(list).getByRole('option', { name: '트리거 입력 · pr' }),
    );
    await waitFor(() => {
      const last = requests
        .filter((request) => request.url === '/api/workflows/validate')
        .at(-1)?.body as { definition: WorkflowDefinition } | undefined;
      expect(last?.definition.nodes[1]).toMatchObject({ left: 'input.pr' });
    });
    const button = form.getByRole('button', { name: '비교할 값 선택' });
    expect(button).toHaveFocus();
    await userEvent.click(button);
    await userEvent.click(
      await screen.findByRole('option', { name: '시작 방식' }),
    );
    await waitFor(() => {
      const last = requests
        .filter((request) => request.url === '/api/workflows/validate')
        .at(-1)?.body as { definition: WorkflowDefinition } | undefined;
      expect(last?.definition.nodes[1]).toMatchObject({ left: '$trigger.on' });
    });
  });

  it('keeps agent node prompt showing chip as node name and saves as composite when value is entered', async () => {
    const requests = setup();
    await pickNode('확인');
    const form = within(panel());
    const prompt = form.getByRole('textbox', { name: '프롬프트' });
    expect(prompt).toHaveTextContent('Check {Review.summary}');
    expect(prompt).not.toHaveTextContent('agent_review');
    expect(chipsIn(prompt)).toEqual(['{Review.summary}']);

    await userEvent.click(
      form.getByRole('button', { name: '프롬프트에 변수 삽입' }),
    );
    const list = await screen.findByRole('listbox', {
      name: '선택 가능한 값',
    });
    // Same as plugin inputs: the nearest previous node that produces a result
    // comes first.
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.getAttribute('aria-label')),
    ).toEqual([
      'Review 결과 · 전체',
      'Review 결과 · summary',
      'Review 결과 · mine',
      'Report 결과 · 전체',
      'Report 결과 · messageId',
      '트리거 입력 · 전체',
      '트리거 입력 · pr',
      ...builtinLabels,
    ]);
    expect(
      within(list)
        .getAllByRole('group')
        .filter((group) => group.textContent?.includes('직전 노드')),
    ).toHaveLength(2);
    await userEvent.click(
      within(list).getByRole('option', { name: 'Report 결과 · messageId' }),
    );

    expect(chipsIn(prompt)).toEqual(['{Review.summary}', '{Report.messageId}']);
    await waitFor(() => {
      const last = requests
        .filter((request) => request.url === '/api/workflows/validate')
        .at(-1)?.body as { definition: WorkflowDefinition } | undefined;
      expect(last?.definition.nodes[4]).toEqual({
        id: 'agent_check',
        type: 'agent',
        name: '확인',
        agent: 'claude',
        model: 'sonnet',
        prompt: {
          template: 'Check {{agent_review.summary}}{{plugin_send.messageId}}',
        },
      });
    });
  });

  it('explains the conflict and blocks saving when inserting a variable into a plain prompt containing {{', async () => {
    setup();
    await pickNode('Review');
    const prompt = within(panel()).getByRole('textbox', { name: '프롬프트' });
    await userEvent.click(prompt);
    await userEvent.keyboard('{{{{example}} ');
    expect(prompt).toHaveTextContent('{{example}}');
    await userEvent.click(
      within(panel()).getByRole('button', {
        name: '프롬프트에 변수 삽입',
      }),
    );
    await userEvent.click(
      await screen.findByRole('option', { name: '트리거 입력 · pr' }),
    );

    expect(prompt).toHaveAccessibleDescription(
      expect.stringContaining(
        '저장하려면 텍스트에 입력한 ‘{{’ 또는 참조 값 바로 앞의 ‘{’를 삭제하세요.',
      ),
    );
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    expect(screen.getByText('저장 전 수정할 오류 1개')).toBeInTheDocument();
  });

  it('keeps prompt reference issue shown in prompt input field and navigates to the node when verify is clicked', async () => {
    setup(() => ({
      warnings: [
        {
          path: ['prompt'],
          code: 'ref-maybe-missing',
          params: { ref: 'Review.summary' },
          message:
            'prompt — Some paths skip the referenced node. The task stops with an error on those paths: Review.summary',
          node: 'agent_check',
        },
      ],
    }));

    await userEvent.click(
      await screen.findByRole('button', {
        name: /^경고, 확인: 일부 경로에서 참조한 노드를/,
      }),
    );

    const form = within(panel());
    expect(form.getByRole('heading', { name: '확인' })).toBeInTheDocument();
    expect(
      form.getByRole('textbox', { name: '프롬프트' }),
    ).toHaveAccessibleDescription(
      expect.stringContaining(
        '일부 경로에서 참조한 노드를 건너뛰면 작업이 중단됩니다. Review.summary',
      ),
    );
    expect(
      form.queryByRole('list', { name: '노드 검증 결과' }),
    ).not.toBeInTheDocument();
  });
});
