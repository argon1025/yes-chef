import { Preferences } from '../../app/Preferences';
/**
 * Tests editing the workflow input schema and the agent output schema in the
 * workflow editor. Both use the same component, which is covered in
 * `SchemaEditor.test.tsx`.
 */
import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  Issue,
  JsonSchema,
  WorkflowDefinition,
  WorkflowDetail,
} from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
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
// Separates the editing action from library loading time.
import './SchemaFields';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

interface Setup {
  detail?: WorkflowDetail;
  check?(definition: WorkflowDefinition): {
    errors?: Issue[];
    warnings?: Issue[];
  };
}

async function editing(options: Setup = {}) {
  const requests = stubFetch({
    'GET /api/config': config(),
    'GET /api/agents': [agentInfo()],
    'GET /api/plugins?language=ko': pluginList(),
    'GET /api/profiles': profileList(),
    'GET /api/workflows/pr-review': options.detail ?? workflowDetail(),
    'GET /api/tasks?workflow=pr-review': [],
    'POST /api/workflows/validate': (request: FakeRequest) => {
      const { definition } = request.body as { definition: WorkflowDefinition };
      const found = options.check?.(definition) ?? {};
      return { definition: null, errors: [], warnings: [], ...found };
    },
    'PUT /api/workflows/pr-review': (request: FakeRequest) =>
      workflowDetail({
        definition: (request.body as { definition: WorkflowDefinition })
          .definition,
      }),
  });
  renderWithClient(
    <Preferences>
      <WorkflowEditorScreen id="pr-review" />
    </Preferences>,
    client,
  );
  await screen.findByRole('list', { name: '노드 목록' });
  return requests;
}

/** Final definition responsible for the verification. */
async function lastChecked(
  requests: FakeRequest[],
  expected: (definition: WorkflowDefinition) => void,
): Promise<void> {
  await waitFor(() => {
    const last = requests
      .filter((request) => request.url === '/api/workflows/validate')
      .at(-1);
    expected((last?.body as { definition: WorkflowDefinition }).definition);
  });
}

const panel = () => screen.getByRole('complementary', { name: '설정' });
const pickNode = (name: string) =>
  userEvent.click(
    within(screen.getByRole('list', { name: '노드 목록' })).getByRole(
      'button',
      { name },
    ),
  );
/** The input schema is located in the settings field of the start block. */
const pickBlock = () =>
  userEvent.click(screen.getByRole('button', { name: /^시작 블록, 트리거/ }));
const inPanel = () => within(panel());
const save = () => screen.getByRole('button', { name: '저장' });

const verdict: JsonSchema = {
  type: 'object',
  properties: {
    verdict: {
      type: 'string',
      enum: ['pass', 'fail'],
      description: 'pass or fail',
    },
  },
  required: ['verdict'],
};

describe('WorkflowEditorScreen: input and output schemas', () => {
  it('saves manual text on the start block without imposing a string schema on other triggers', async () => {
    const requests = await editing();
    await pickBlock();
    const text = inPanel().getByRole('textbox', { name: '기본값' });
    await userEvent.type(text, 'Draft{Enter}Notes');
    await userEvent.click(save());
    await waitFor(() =>
      expect(requests.find((r) => r.method === 'PUT')?.body).toMatchObject({
        definition: { ui: { manualText: 'Draft\nNotes' } },
      }),
    );
    expect(requests.find((r) => r.method === 'PUT')?.body).not.toHaveProperty(
      'definition.input',
    );
  });

  async function open(group: HTMLElement, label: string) {
    await userEvent.click(
      within(group).getByRole('radio', { name: 'JSON 객체' }),
    );
    return within(
      await screen.findByRole('dialog', { name: label + ' 스키마 구조 편집' }),
    );
  }

  it('Updates workflow input structure in popup and saves required and description properties as JSON Schema', async () => {
    const requests = await editing();
    await pickBlock();
    const group = inPanel().getByRole('group', { name: '입력 스키마' });
    expect(within(group).getByRole('radio', { name: '텍스트' })).toBeChecked();
    const editor = await open(group, '입력');
    await userEvent.click(
      await editor.findByRole('button', { name: '속성 추가' }),
    );
    const add = within(await screen.findByRole('dialog', { name: /새 속성/ }));
    await userEvent.type(add.getByRole('textbox', { name: '속성 이름' }), 'pr');
    await userEvent.click(add.getByRole('checkbox', { name: '필수' }));
    await userEvent.type(add.getByRole('textbox', { name: '설명' }), 'PR 주소');
    await userEvent.click(add.getByRole('button', { name: '추가' }));
    if (!editor.queryByRole('textbox', { name: '기본값' }))
      await userEvent.click(
        await editor.findByRole('button', { name: '펼치기' }),
      );
    await userEvent.type(
      await editor.findByRole('textbox', { name: '기본값' }),
      'PR-42',
    );
    await userEvent.click(editor.getByRole('button', { name: '적용' }));
    expect(panel()).toHaveTextContent('"pr": "PR-42"');
    expect(within(group).queryByRole('textbox')).not.toBeInTheDocument();

    const input = {
      type: 'object',
      properties: {
        pr: { type: 'string', description: 'PR 주소', default: 'PR-42' },
      },
      required: ['pr'],
    };
    await lastChecked(requests, (definition) =>
      expect(definition.input).toEqual(input),
    );
    await userEvent.click(save());
    await waitFor(() =>
      expect(
        requests.find((request) => request.method === 'PUT')?.body,
      ).toEqual({ definition: workflowDefinition({ input }) }),
    );
  }, 10_000);

  it('edits the repeat policy on review and the result schema only on compose', async () => {
    const definition = workflowDefinition({
      nodes: [
        ...workflowDefinition().nodes,
        {
          id: 'inspect',
          type: 'review',
          name: 'Check',
          question: 'Another round?',
        },
        {
          id: 'pick',
          type: 'compose',
          name: 'Pick',
          question: 'What should we keep?',
          output: { type: 'object', properties: {} },
        },
        {
          id: 'end',
          type: 'end',
          name: 'End',
          outcome: 'done',
          result: 'pick',
        },
      ],
      edges: [
        { from: 'n1', to: 'inspect' },
        { from: 'inspect', to: 'pick' },
        { from: 'pick', to: 'end' },
      ],
    });
    const requests = await editing({ detail: workflowDetail({ definition }) });
    await pickNode('Check');
    expect(inPanel().queryByRole('group', { name: '결과 형식' })).toBeNull();
    await userEvent.selectOptions(
      inPanel().getByRole('combobox', { name: '반복 시작 노드' }),
      'n1',
    );
    await userEvent.selectOptions(
      inPanel().getByRole('combobox', { name: '반복 시 세션' }),
      'compact',
    );
    await lastChecked(requests, ({ nodes, edges }) => {
      expect(nodes[1]).toEqual(definition.nodes[1]);
      expect(edges).toEqual([
        ...definition.edges,
        { from: 'inspect', to: 'n1', repeat: { session: 'compact' } },
      ]);
    });

    await pickNode('Pick');
    expect(
      inPanel().queryByRole('combobox', { name: '반복 시작 노드' }),
    ).toBeNull();
    const group = within(inPanel().getByRole('group', { name: '결과 형식' }));
    await userEvent.click(
      group.getByRole('button', { name: '결과 필드 추가' }),
    );
    await userEvent.type(
      await group.findByRole('textbox', { name: '항목 이름' }),
      'slides',
    );
    await userEvent.selectOptions(
      group.getByRole('combobox', { name: '유형' }),
      'file',
    );
    await userEvent.click(group.getByRole('switch', { name: '배열' }));
    await userEvent.click(group.getByRole('button', { name: '추가' }));
    await lastChecked(requests, ({ nodes }) => {
      expect(nodes[2]).toMatchObject({
        output: {
          properties: {
            slides: {
              type: 'array',
              items: {
                'x-yes-chef-type': 'file',
                properties: { id: { readOnly: true } },
              },
            },
          },
          required: ['slides'],
        },
      });
      expect(nodes[2]).not.toHaveProperty('output.properties.slides.minItems');
      expect(nodes[0]).toEqual(definition.nodes[0]);
    });
  });

  it('Applies a JSON object with options to agent output and returns it as text', async () => {
    const requests = await editing();
    await pickNode('Review');
    const group = inPanel().getByRole('group', { name: '출력 스키마' });
    expect(
      within(group).getByRole('radio', { name: '텍스트 (Markdown)' }),
    ).toBeChecked();
    const editor = await open(group, '출력');
    await userEvent.click(
      editor.getByRole('button', { name: 'JSON으로 편집' }),
    );
    await userEvent.clear(
      editor.getByRole('textbox', { name: '출력 스키마 JSON' }),
    );
    await userEvent.paste(JSON.stringify(verdict));
    await userEvent.click(editor.getByRole('button', { name: '적용' }));
    expect(group).toHaveTextContent('"verdict": "pass"');
    await lastChecked(requests, (definition) =>
      expect(definition.nodes[0]).toMatchObject({ output: verdict }),
    );

    await userEvent.click(
      within(group).getByRole('radio', { name: '텍스트 (Markdown)' }),
    );
    await lastChecked(requests, (definition) =>
      expect(definition.nodes[0]).not.toHaveProperty('output'),
    );
  });

  it('Array-containing output schema is shown as JSON example and is not considered modified if only the original is read in popup', async () => {
    const output: JsonSchema = {
      type: 'object',
      properties: { files: { type: 'array', items: { type: 'string' } } },
      additionalProperties: false,
    };
    await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          nodes: [
            {
              id: 'n1',
              type: 'agent',
              name: 'Review',
              agent: 'claude',
              model: 'sonnet',
              prompt: 'Review the PR',
              output,
            },
          ],
        }),
      }),
    });
    await pickNode('Review');

    const group = inPanel().getByRole('group', { name: '출력 스키마' });
    expect(
      within(group).getByRole('radio', { name: 'JSON 객체' }),
    ).toBeChecked();
    expect(group).toHaveTextContent('"files": [ "string" ]');
    expect(within(group).queryByRole('textbox')).not.toBeInTheDocument();
    await userEvent.click(
      within(group).getByRole('button', { name: '구조 편집' }),
    );
    const editor = within(
      await screen.findByRole('dialog', { name: '출력 스키마 구조 편집' }),
    );
    await userEvent.click(
      editor.getByRole('button', { name: 'JSON으로 편집' }),
    );
    const json = editor.getByRole('textbox', { name: '출력 스키마 JSON' });
    expect(JSON.parse((json as HTMLTextAreaElement).value)).toEqual(output);
    await userEvent.click(editor.getByRole('button', { name: '취소' }));

    await userEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(window.location.hash).toBe('#/workflows/pr-review');
  });

  it('Properties with empty names are not added and original text format is retained if popup is cancelled', async () => {
    await editing();
    await pickBlock();
    const group = inPanel().getByRole('group', { name: '입력 스키마' });
    const editor = await open(group, '입력');
    await userEvent.click(
      await editor.findByRole('button', { name: '속성 추가' }),
    );
    const add = within(await screen.findByRole('dialog', { name: /새 속성/ }));
    await userEvent.click(add.getByRole('button', { name: '추가' }));
    expect(add.getByRole('textbox', { name: '속성 이름' })).toBeInvalid();
    await userEvent.click(add.getByRole('button', { name: '취소' }));
    await userEvent.click(editor.getByRole('button', { name: '취소' }));
    expect(within(group).getByRole('radio', { name: '텍스트' })).toBeChecked();
    expect(save()).toBeEnabled();
  });

  it('Input schema issues are displayed in input schema and focus is shifted when clicked in validation results', async () => {
    const message = 'input.properties.pr: must be object';
    await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          input: {
            type: 'object',
            properties: { pr: { type: 'string' } },
          },
        }),
      }),
      check: () => ({
        errors: [
          {
            path: ['input'],
            code: 'schema-invalid',
            params: { detail: message },
            message,
          },
        ],
      }),
    });
    await pickNode('Review');

    await userEvent.click(
      await screen.findByRole('button', {
        name: `오류, 워크플로: JSON 스키마가 올바르지 않습니다. (${message})`,
      }),
    );

    const group = inPanel().getByRole('group', { name: '입력 스키마' });
    await waitFor(() =>
      expect(
        within(group).getByRole('radio', { name: 'JSON 객체' }),
      ).toHaveFocus(),
    );
    expect(group).toHaveAccessibleDescription(
      'JSON 스키마가 올바르지 않습니다. (' + message + ')',
    );
  });

  it('Output schema issues are displayed in output schema', async () => {
    const message = 'nodes[0].output.properties.x: must be object';
    await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          nodes: [
            {
              id: 'n1',
              type: 'agent',
              name: 'Review',
              agent: 'claude',
              model: 'sonnet',
              prompt: 'Review the PR',
              output: verdict,
            },
          ],
        }),
      }),
      check: () => ({
        errors: [
          {
            path: ['output'],
            code: 'schema-invalid',
            params: { detail: message },
            message,
            node: 'n1',
          },
        ],
      }),
    });
    await screen.findByText('오류 1개, 경고 0개');
    await pickNode('Review');

    expect(
      inPanel().getByRole('group', { name: '출력 스키마' }),
    ).toHaveAccessibleDescription(
      'JSON 스키마가 올바르지 않습니다. (' + message + ')',
    );
    // Issues displayed next to the input field do not reappear in the node's issue list.
    expect(
      inPanel().queryByRole('list', { name: '노드 검증 결과' }),
    ).not.toBeInTheDocument();
  });
});
