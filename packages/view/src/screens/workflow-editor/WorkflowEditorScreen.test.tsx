import { Preferences } from '../../app/Preferences';
import type { QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AgentInfo,
  Issue,
  PluginInfo,
  PluginNode,
  TaskRecord,
  WorkflowDefinition,
  WorkflowDetail,
} from '@yes-chef/core/api';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { createQueryClient } from '../../api';
import { queryKeys } from '../../api/keys';
import {
  apiError,
  json,
  noContent,
  stubFetch,
  type FakeRequest,
} from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentInfo,
  config,
  listTrigger,
  pluginList,
  pollingRun,
  profileList,
  task,
  workflowDefinition,
  workflowDetail,
} from '../../test/records';
import { COLUMN_GAP, NODE_WIDTH } from '../../graph/layout';
import { stubFlowDom, waitForGraph } from '../../graph/testing';
import { WorkflowEditorScreen } from './WorkflowEditorScreen';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

interface Setup {
  id?: string;
  draft?: WorkflowDefinition;
  detail?: WorkflowDetail | Response;
  agents?: AgentInfo[];
  plugins?: PluginInfo[];
  profiles?: ReturnType<typeof profileList>;
  /** List of tasks in this workflow. Called each time it is read */
  tasks?: TaskRecord[] | (() => TaskRecord[]);
  /** Validation result. If absent, no issue */
  check?(definition: WorkflowDefinition): {
    errors?: Issue[];
    warnings?: Issue[];
  };
  save?: Response | Promise<Response>;
  /** Confirmation for workflow deletion. If absent, returns 204 */
  remove?: () => Response;
}

/**
 * When sending a new workflow without an ID, the workflow engine returns a
 * generated ID
 */
const CREATED_ID = 'workflow_k3f9x2ab';

function setup(options: Setup = {}) {
  const ok = (request: FakeRequest) =>
    options.save ??
    workflowDetail({
      id:
        (request.body as { id?: string }).id ??
        (request.method === 'POST' ? CREATED_ID : 'pr-review'),
      definition: (request.body as { definition: WorkflowDefinition })
        .definition,
    });
  const requests = stubFetch({
    'GET /api/config': config(),
    'GET /api/agents': options.agents ?? [agentInfo()],
    'GET /api/plugins?language=ko': options.plugins ?? pluginList(),
    'GET /api/profiles': options.profiles ?? profileList(),
    'GET /api/workflows/pr-review': options.detail ?? workflowDetail(),
    'GET /api/tasks?workflow=pr-review': options.tasks ?? [],
    'POST /api/workflows/validate': (request: FakeRequest) => {
      const { definition } = request.body as { definition: WorkflowDefinition };
      const found = options.check?.(definition) ?? {};
      return { definition: null, errors: [], warnings: [], ...found };
    },
    'POST /api/workflows': ok,
    'PUT /api/workflows/pr-review': ok,
    'DELETE /api/workflows/pr-review': options.remove ?? noContent(),
  });
  renderWithClient(
    <Preferences>
      <WorkflowEditorScreen id={options.id} draft={options.draft} />
    </Preferences>,
    client,
  );
  return requests;
}

const sent = (requests: FakeRequest[], method: string) =>
  requests.filter(
    (request) =>
      request.method === method && request.url !== '/api/workflows/validate',
  );

/**
 * Last definition handed off for review. After correction, waits briefly before handing it off, so waits before
 * reading
 */
async function lastChecked(
  requests: FakeRequest[],
  expected:
    Partial<WorkflowDefinition> | ((definition: WorkflowDefinition) => void),
): Promise<WorkflowDefinition> {
  let found: WorkflowDefinition | undefined;
  await waitFor(() => {
    const last = requests
      .filter((request) => request.url === '/api/workflows/validate')
      .at(-1);
    found = (last?.body as { definition: WorkflowDefinition } | undefined)
      ?.definition;
    if (typeof expected === 'function') expected(found!);
    else expect(found).toMatchObject(expected);
  });
  return found!;
}

/** New node ID: prefix defined by type plus random 8-character string */
const NODE_ID = {
  agent: /^agent_[a-z0-9]{8}$/,
  condition: /^switch_[a-z0-9]{8}$/,
  plugin: /^plugin_[a-z0-9]{8}$/,
};

/** Click the "Add Node" button and select by name in the picker */
async function addNode(name: string) {
  await userEvent.click(screen.getByRole('button', { name: '노드 추가' }));
  await userEvent.click(await screen.findByRole('option', { name }));
}

const nodeList = () => screen.getByRole('list', { name: '노드 목록' });
const pickNode = (name: string) =>
  userEvent.click(within(nodeList()).getByRole('button', { name }));
/** Select a trigger by name. Defaults to the first one. */
const pickTrigger = (name: string | RegExp = /^트리거 (?!추가)/) =>
  userEvent.click(screen.getAllByRole('button', { name })[0]!);
const pickBlock = () =>
  userEvent.click(screen.getByRole('button', { name: /^시작 블록, 트리거/ }));
/** New trigger ID: trigger_ followed by random 8-character string */
const TRIGGER_ID = /^trigger_[a-z0-9]{8}$/;
async function rename(name: string) {
  await userEvent.click(screen.getByTitle('워크플로 이름 변경'));
  const field = screen.getByRole('textbox', { name: '워크플로 이름' });
  await userEvent.keyboard(name);
  await userEvent.keyboard('{Enter}');
  expect(field).not.toBeInTheDocument();
}
const panel = () => screen.getByRole('complementary', { name: '설정' });
const editing = async (options: Setup = {}) => {
  const requests = setup({ id: 'pr-review', ...options });
  await screen.findByRole('list', { name: '노드 목록' });
  return requests;
};

describe('WorkflowEditorScreen: loads', () => {
  it('shows the reason a workflow could not be loaded in place of the editor', async () => {
    setup({
      id: 'pr-review',
      detail: json(
        {
          error: {
            code: 'INVALID',
            reason: 'TEST_ERROR',
            message: 'Could not read workflow.json: Unexpected token',
          },
        },
        422,
      ),
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('워크플로를 열지 못했습니다');
    expect(alert).toHaveTextContent('Could not read workflow.json');
    expect(
      screen.queryByRole('button', { name: '저장' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: '워크플로 수정' }),
    ).toBeInTheDocument();
  });

  it('Keeps stopped tasks as open tasks and notifies when new definition applies', async () => {
    await editing({
      tasks: [
        task({ status: 'running' }),
        task({ id: 't3', status: 'stopped', reason: 'error' }),
        task({ id: 't2', status: 'finished', reason: 'done' }),
      ],
    });

    expect(
      await screen.findByText(/열린 작업이 2개 있습니다/),
    ).toBeInTheDocument();
  });
});

describe('WorkflowEditorScreen: creates', () => {
  it('On adding nodes and saving sends definition without ID, then navigates to details with ID created by workflow engine', async () => {
    const requests = setup();

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /새 워크플로 [A-Z0-9]{4}/,
      }),
    ).toBeInTheDocument();
    await rename(' Daily review ');
    await addNode('에이전트');
    await userEvent.click(
      within(panel()).getByRole('radio', { name: 'Claude' }),
    );
    await userEvent.selectOptions(
      within(panel()).getByRole('combobox', { name: '모델' }),
      'sonnet',
    );
    await userEvent.type(
      within(panel()).getByRole('textbox', { name: '프롬프트' }),
      'Review it',
    );
    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() =>
      expect(window.location.hash).toBe(`#/workflows/${CREATED_ID}`),
    );
    const body = sent(requests, 'POST')[0]?.body as {
      definition: WorkflowDefinition;
    };
    const nodeId = body.definition.nodes[0]!.id;
    expect(nodeId).toMatch(NODE_ID.agent);
    expect(body).toEqual({
      definition: {
        version: 1,
        ui: { icon: { name: 'workflow', color: 'grey' } },
        name: 'Daily review',
        triggers: [{ id: expect.stringMatching(TRIGGER_ID), on: 'manual' }],
        start: nodeId,
        nodes: [
          {
            id: nodeId,
            type: 'agent',
            name: '에이전트 1',
            agent: 'claude',
            model: 'sonnet',
            prompt: 'Review it',
          },
        ],
        edges: [],
      },
    });
  });

  it('New workflow starts with a random name and can add nodes and save immediately', async () => {
    const requests = setup();
    expect(
      screen.queryByRole('textbox', { name: '워크플로 ID' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    const generated = screen.getByText(/^새 워크플로 [A-Z0-9]{4}$/).textContent;
    await addNode('에이전트');
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(sent(requests, 'POST')[0]?.body).toMatchObject({
        definition: { name: generated },
      }),
    );
  });

  it('When name is blank or empty, cannot save even after adding nodes and is redirected to name field', async () => {
    const requests = setup();
    await rename('   ');
    await addNode('에이전트');
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    expect(sent(requests, 'POST')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: /이름 입력/ }));
    const name = screen.getByRole('textbox', { name: '워크플로 이름' });
    await waitFor(() => expect(name).toHaveFocus());
    await userEvent.type(name, 'Review');
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled();
  });

  it('CLI trigger command shows only ID placeholder before save, and reveals ID is created at time of save', async () => {
    setup();
    await pickBlock();
    await userEvent.click(screen.getByRole('button', { name: '트리거 추가' }));
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'CLI 호출' }),
    );

    const cli = within(panel()).getByRole('region', {
      name: '트리거 CLI 호출',
    });
    expect(cli).toHaveTextContent('yes-chef trigger ID < input.json');
    expect(cli).toHaveTextContent(
      '워크플로를 처음 저장하면 워크플로 ID가 발급됩니다.',
    );
  });
});

describe('returns workflow list from task list', () => {
  it('searches icons by localized name or symbol and clears the filter on reopen', async () => {
    await editing({ detail: workflowDetail() });
    const open = () =>
      userEvent.click(
        screen.getByRole('button', { name: '워크플로 아이콘 변경' }),
      );
    await open();
    const search = screen.getByRole('searchbox', { name: '아이콘 검색' });
    await userEvent.type(search, '열쇠');
    expect(screen.getByRole('radio', { name: '열쇠' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: '에이전트' })).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, 'fingerprint');
    expect(screen.getByRole('radio', { name: '지문' })).toBeInTheDocument();
    await userEvent.type(search, 'missing');
    expect(screen.getByText('일치하는 아이콘이 없습니다.')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await open();
    expect(screen.getByRole('searchbox', { name: '아이콘 검색' })).toHaveValue(
      '',
    );
  });

  it('keeps icon and color at original trigger position and reflects during save', async () => {
    const start = { x: -120, y: 30 };
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          ui: { icon: { name: 'workflow', color: 'grey' }, start },
        }),
      }),
    });
    await userEvent.click(
      screen.getByRole('button', { name: '워크플로 아이콘 변경' }),
    );
    const picker = within(
      screen.getByRole('dialog', { name: '워크플로 아이콘' }),
    );
    expect(picker.getByRole('radio', { name: '회색' })).toBeChecked();
    await userEvent.click(picker.getByRole('radio', { name: '풀 리퀘스트' }));
    await userEvent.click(picker.getByRole('radio', { name: '초록' }));
    await userEvent.click(picker.getByRole('button', { name: '적용' }));
    expect(sent(requests, 'PUT')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(sent(requests, 'PUT')[0]?.body).toMatchObject({
        definition: {
          ui: { start, icon: { name: 'git-pull-request', color: 'green' } },
        },
      }),
    );
  });

  it('maintains icon on cancel and restores the default icon on reset', async () => {
    const icon = { name: 'bot', color: 'sky' };
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({ ui: { icon } }),
      }),
    });
    const open = () =>
      userEvent.click(
        screen.getByRole('button', { name: '워크플로 아이콘 변경' }),
      );
    await open();
    await userEvent.click(screen.getByRole('radio', { name: '풀 리퀘스트' }));
    await userEvent.keyboard('{Escape}');
    await open();
    expect(screen.getByRole('radio', { name: '에이전트' })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: '기본값으로' }));
    expect(screen.getByRole('radio', { name: '회색' })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: '적용' }));
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(sent(requests, 'PUT')[0]?.body).toEqual({
        definition: workflowDefinition(),
      }),
    );
  });

  it('displays errors and warnings from check and blocks save if errors exist', async () => {
    await editing({
      check: () => ({
        errors: [
          {
            code: 'unknown-agent',
            path: ['agent'],
            params: { agent: 'gpt' },
            message: 'Agent unavailable: gpt',
            node: 'n1',
          },
        ],
        warnings: [
          {
            code: 'no-trigger',
            path: ['triggers'],
            message: 'Add a trigger before creating tasks.',
          },
        ],
      }),
    });

    const results = await screen.findByRole('region', { name: /검증 결과/ });
    await within(results).findByText('오류 1개, 경고 1개');
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    expect(screen.getByText('저장 전 수정할 오류 1개')).toBeInTheDocument();
    expect(within(nodeList()).getByRole('listitem')).toHaveAttribute(
      'data-mark',
      'error',
    );

    await userEvent.click(
      within(results).getByRole('button', {
        name: /등록되지 않은 에이전트/,
      }),
    );

    expect(
      within(panel()).getByRole('radiogroup', { name: '에이전트' }),
    ).toHaveAccessibleDescription('등록되지 않은 에이전트입니다. gpt');
  });

  it('subscribes to same task list for deletion eligibility and ongoing task notice', async () => {
    await editing();
    const queryKey = queryKeys.tasks.list({ workflow: 'pr-review' });
    expect(client.getQueryCache().find({ queryKey })?.getObserversCount()).toBe(
      1,
    );
  });

  it('blocks additional edits during save and retains draft on failure', async () => {
    const save = Promise.withResolvers<Response>();
    await editing({ save: save.promise });
    await rename('Draft to save');
    const submit = screen.getByRole('button', { name: '저장' });
    await userEvent.click(submit);
    await waitFor(() => expect(submit).toBeDisabled());
    expect(
      screen.getByTitle('워크플로 이름 변경').closest('[inert]'),
    ).not.toBeNull();
    expect(nodeList().closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('status', { name: '저장 중' })).toBeInTheDocument();
    save.resolve(apiError('INTERNAL', 'Failure', 500));
    await screen.findByRole('alert');
    expect(screen.getByTitle('워크플로 이름 변경')).toHaveTextContent(
      'Draft to save',
    );
    expect(nodeList().closest('[inert]')).toBeNull();
    expect(submit).toBeEnabled();
  });

  it('allows save with only warnings and sends corrected definition to detail view', async () => {
    const requests = await editing({
      check: () => ({
        warnings: [
          {
            code: 'no-trigger',
            path: ['triggers'],
            message: 'Add a trigger before creating tasks.',
          },
        ],
      }),
    });

    await rename('Review 2');
    await screen.findByText('오류 0개, 경고 1개');
    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() =>
      expect(window.location.hash).toBe('#/workflows/pr-review'),
    );
    expect(sent(requests, 'PUT')[0]?.body).toEqual({
      definition: workflowDefinition({ name: 'Review 2' }),
    });
  });

  it('shows server rejection reason due to definition issues during save', async () => {
    await editing({
      save: json(
        {
          error: {
            code: 'INVALID',
            reason: 'TEST_ERROR',
            message: 'Invalid workflow definition.',
            issues: [
              {
                code: 'start-missing',
                path: ['start'],
                message: 'Missing start node.',
              },
            ],
          },
        },
        422,
      ),
    });

    await screen.findByText('오류나 경고가 없습니다.');
    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    // The first node is the start block's line, so it notifies the user on the screen. When clicked, it navigates
    // to the start block's settings panel.
    const message = '시작 블록을 첫 노드에 연결하세요.';
    await userEvent.click(
      await screen.findByRole('button', {
        name: `오류, 워크플로: ${message}`,
      }),
    );
    const title = within(panel()).getByRole('heading', {
      level: 2,
      name: '시작',
    });
    await waitFor(() => expect(title).toHaveFocus());
    expect(
      within(panel()).getByRole('list', { name: '시작 블록 검증 결과' }),
    ).toHaveTextContent(message);
    expect(window.location.hash).toBe('');
  });

  it('alerts user on save failure due to other reasons', async () => {
    await editing({
      save: json(
        {
          error: {
            code: 'INTERNAL',
            reason: 'TEST_ERROR',
            message: 'Disk full',
          },
        },
        500,
      ),
    });

    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '저장하지 못했습니다. (Disk full)',
    );
  });
});

describe('handles exit and delete actions in workflow editor', () => {
  it('returns to details immediately on cancel when no changes are made', async () => {
    await editing();

    await userEvent.click(screen.getByRole('button', { name: '취소' }));

    expect(window.location.hash).toBe('#/workflows/pr-review');
  });

  it('prompts to discard when changes are present on cancel', async () => {
    await editing();
    await rename('Fix');

    await userEvent.click(screen.getByRole('button', { name: '취소' }));
    const dialog = screen.getByRole('dialog', {
      name: '저장하지 않은 변경 사항이 있습니다',
    });
    await userEvent.click(
      within(dialog).getByRole('button', { name: '계속 편집' }),
    );
    expect(window.location.hash).toBe('');

    await userEvent.click(screen.getByRole('button', { name: '취소' }));
    await userEvent.click(
      screen.getByRole('button', { name: '저장하지 않고 나가기' }),
    );
    expect(window.location.hash).toBe('#/workflows/pr-review');
  });

  it('keeps input when continuing edit after sidebar navigation or refresh', async () => {
    await editing();
    const link = document.createElement('a');
    link.href = '#/plugins';
    link.textContent = '플러그인';
    document.body.append(link);
    try {
      expect(
        window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      ).toBe(true);
      await rename('Editing');
      expect(
        window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      ).toBe(false);
      await userEvent.click(link);
      await userEvent.click(screen.getByRole('button', { name: '계속 편집' }));
      expect(screen.getByTitle('워크플로 이름 변경')).toHaveTextContent(
        'Editing',
      );
      await userEvent.click(link);
      await userEvent.click(
        screen.getByRole('button', { name: '저장하지 않고 나가기' }),
      );
      expect(window.location.hash).toBe('#/plugins');
    } finally {
      link.remove();
    }
  });

  /** Wait for the delete button to become unpressed, holding onto the task list until that happens. */
  const deleteButton = async () => {
    const button = screen.getByRole('button', { name: '삭제' });
    await waitFor(() => expect(button).toBeEnabled());
    return button;
  };

  it('deletes and navigates to overview after showing confirmation for few tasks to delete', async () => {
    const requests = await editing({
      // Tasks with questions, completion confirmation, stop, or end status are not blocked from deletion and are
      // removed together.
      tasks: [
        task({ status: 'action-required', reason: 'question' }),
        task({ id: 't2', status: 'action-required', reason: 'review' }),
        task({ id: 't3', status: 'stopped', reason: 'error' }),
        task({ id: 't4', status: 'finished', reason: 'done' }),
      ],
    });

    await userEvent.click(await deleteButton());
    const dialog = screen.getByRole('dialog', { name: '워크플로 삭제' });
    expect(dialog).toHaveTextContent(
      '‘PR review’ 워크플로를 삭제하면 작업 4개와 작업 기록, 작업별 워크스페이스, 워크플로 공유 폴더도 함께 삭제됩니다. 삭제한 데이터는 복구할 수 없습니다.',
    );
    expect(dialog).not.toHaveTextContent('오류로 멈춥니다');
    await userEvent.click(within(dialog).getByRole('button', { name: '삭제' }));

    await waitFor(() => expect(window.location.hash).toBe('#/'));
    expect(sent(requests, 'DELETE').map((request) => request.url)).toEqual([
      '/api/workflows/pr-review',
    ]);
  });

  it('does not list tasks to delete when no tasks exist', async () => {
    await editing();

    await userEvent.click(await deleteButton());

    const dialog = screen.getByRole('dialog', { name: '워크플로 삭제' });
    expect(dialog).toHaveTextContent(
      '‘PR review’ 워크플로를 삭제하면 공유 폴더도 함께 삭제됩니다. 삭제한 데이터는 복구할 수 없습니다.',
    );
    expect(dialog).not.toHaveTextContent('작업 0개');
  });

  it('disables delete button and shows reason when interruptible tasks exist', async () => {
    await editing({
      tasks: [
        task({ status: 'queued' }),
        task({ id: 't2', status: 'running' }),
        task({ id: 't3', status: 'running', current: pollingRun() }),
        task({ id: 't4', status: 'action-required', reason: 'approval' }),
        task({ id: 't5', status: 'action-required', reason: 'question' }),
        task({ id: 't6', status: 'stopped', reason: 'interrupted' }),
      ],
    });
    const reason =
      '진행 중이거나 도구 사용 승인을 기다리는 작업이 4개 있어 워크플로를 삭제할 수 없습니다.';

    expect(await screen.findByText(reason)).toBeInTheDocument();
    const button = screen.getByRole('button', { name: '삭제' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(reason);
  });

  it('shows reason and disables confirm button when task starts during confirmation and is rejected', async () => {
    let started = false;
    await editing({
      tasks: () =>
        started
          ? [task({ status: 'running' })]
          : [task({ status: 'stopped', reason: 'error' })],
      remove: () => {
        started = true;
        return apiError(
          'CONFLICT',
          'Stop active tasks before deleting this workflow.',
          409,
        );
      },
    });

    await userEvent.click(await deleteButton());
    const dialog = screen.getByRole('dialog', { name: '워크플로 삭제' });
    await userEvent.click(within(dialog).getByRole('button', { name: '삭제' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Stop active tasks before deleting this workflow.',
    );
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: '삭제' }),
      ).toBeDisabled(),
    );
    expect(
      screen.getByText(
        '진행 중이거나 도구 사용 승인을 기다리는 작업이 1개 있어 워크플로를 삭제할 수 없습니다.',
      ),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });
});

describe('WorkflowEditorScreen: node', () => {
  const chain = workflowDefinition({
    start: 'dev',
    nodes: [
      {
        id: 'dev',
        type: 'agent',
        name: 'Development',
        agent: 'claude',
        model: 'sonnet',
        prompt: '',
      },
      {
        id: 'review',
        type: 'agent',
        name: 'Review',
        agent: 'codex',
        model: 'sonnet',
        prompt: '',
      },
      {
        id: 'fix',
        type: 'agent',
        name: '반영',
        agent: 'claude',
        model: 'sonnet',
        prompt: '',
      },
    ],
    edges: [
      { from: 'dev', to: 'review' },
      { from: 'review', to: 'fix' },
    ],
  });
  const codex = agentInfo({
    id: 'codex',
    name: 'Codex',
    supports: { compact: false, stopHook: false },
    models: [{ id: 'gpt', label: 'GPT' }],
    permissionModes: [],
  });

  it('limits effort to the node model and omits it on reset and model change', async () => {
    const requests = await editing({
      detail: workflowDetail({ definition: chain }),
      agents: [
        agentInfo({
          models: [
            { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] },
            { id: 'opus', label: 'Opus' },
          ],
        }),
        codex,
      ],
    });
    await pickNode('Development');
    const form = within(panel());
    const effort = await form.findByRole('combobox', { name: '추론 강도' });
    expect(effort).toHaveDisplayValue('기본값');
    await userEvent.selectOptions(effort, 'high');
    await lastChecked(requests, (def) =>
      expect(def.nodes[0]).toMatchObject({ model: 'sonnet', effort: 'high' }),
    );
    await userEvent.selectOptions(effort, '');
    await lastChecked(requests, (def) =>
      expect(def.nodes[0]).not.toHaveProperty('effort'),
    );
    await userEvent.selectOptions(effort, 'low');
    await userEvent.selectOptions(
      form.getByRole('combobox', { name: '모델' }),
      'opus',
    );
    expect(
      form.queryByRole('combobox', { name: '추론 강도' }),
    ).not.toBeInTheDocument();
    await lastChecked(requests, (def) => {
      expect(def.nodes[0]).toMatchObject({ model: 'opus' });
      expect(def.nodes[0]).not.toHaveProperty('effort');
      expect(def.nodes[2]).toEqual(chain.nodes[2]);
    });
  });

  it('keeps default permission in execution settings when node permission is omitted', async () => {
    const requests = await editing({
      detail: workflowDetail({ definition: chain }),
      agents: [
        agentInfo({
          nodeDefaultPermission: 'bypassPermissions',
          permissionModes: [
            { id: 'auto', label: 'Auto', default: true },
            { id: 'bypassPermissions', label: 'Bypass permissions' },
          ],
        }),
        codex,
      ],
    });
    await pickNode('반영');
    const form = within(panel());
    expect(await form.findByText(/Bypass permissions.*승인/)).toBeVisible();
    await userEvent.click(form.getByText('권한 및 세션'));
    await userEvent.selectOptions(
      form.getByRole('combobox', { name: '권한 모드' }),
      'auto',
    );
    await lastChecked(requests, (def) =>
      expect(def.nodes[2]).toMatchObject({ permission: 'auto' }),
    );
    expect(
      form.queryByText(/Bypass permissions.*승인/),
    ).not.toBeInTheDocument();
  });

  it('reuses session only when front node and agent model match', async () => {
    const requests = await editing({
      detail: workflowDetail({ definition: chain }),
      agents: [agentInfo(), codex],
    });
    await pickNode('반영');
    const form = within(panel());

    expect(
      form.getByRole('textbox', { name: '프롬프트' }),
    ).toHaveAccessibleDescription(
      expect.stringContaining(
        '트리거 입력과 직전 노드의 결과는 에이전트에 자동으로 전달됩니다.',
      ),
    );
    await userEvent.selectOptions(
      form.getByRole('combobox', { name: '모델' }),
      'Opus',
    );
    await lastChecked(requests, (definition) =>
      expect(definition.nodes[2]).toMatchObject({ model: 'opus' }),
    );
    await userEvent.selectOptions(
      form.getByRole('combobox', { name: '모델' }),
      'Sonnet',
    );
    await userEvent.click(form.getByText('권한 및 세션'));
    await userEvent.click(form.getByRole('radio', { name: '세션 재사용' }));
    const from = form.getByRole('combobox', { name: '세션을 재사용할 노드' });
    expect(
      within(from)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      '노드 선택',
      'Development',
      'Review · 에이전트가 달라 세션을 재사용할 수 없습니다',
    ]);
    expect(within(from).getByRole('option', { name: /Review/ })).toBeDisabled();
    await userEvent.selectOptions(from, 'Development');
    const model = form.getByRole('combobox', { name: '모델' });
    await userEvent.selectOptions(model, 'opus');
    expect(from).toHaveValue('dev');
    expect(
      within(from).getByRole('option', { name: /Development · 모델이 달라/ }),
    ).toBeDisabled();
    await userEvent.selectOptions(model, 'sonnet');
    await userEvent.click(
      form.getByRole('switch', { name: '전송 전 컨텍스트 압축' }),
    );
    expect(
      form.queryByRole('switch', { name: '완료 후 확인 요청' }),
    ).not.toBeInTheDocument();

    await lastChecked(requests, (definition) =>
      expect(definition.nodes[2]).toEqual({
        id: 'fix',
        type: 'agent',
        name: '반영',
        agent: 'claude',
        model: 'sonnet',
        prompt: '',
        session: { mode: 'continue', from: 'dev', compact: true },
      }),
    );

    // When switching to an agent that doesn't support compact mode, the compact toggle disappears.
    await userEvent.click(form.getByRole('radio', { name: 'Codex' }));
    expect(
      form.queryByRole('switch', { name: '전송 전 컨텍스트 압축' }),
    ).not.toBeInTheDocument();
    await userEvent.click(form.getByRole('button', { name: '변경 취소' }));
    expect(form.getByRole('radio', { name: 'Claude' })).toBeChecked();
    expect(form.getByRole('combobox', { name: '모델' })).toHaveValue('sonnet');
  });

  it('hides internal path error for unselected agent and model and blocks save', async () => {
    await editing({
      check: () => ({
        errors: [
          {
            code: 'select-agent',
            node: 'n1',
            path: ['agent'],
            message: 'nodes[0].agent: Select an agent.',
          },
          {
            code: 'select-model',
            node: 'n1',
            path: ['model'],
            message: 'nodes[0].model: Select a model.',
          },
        ],
      }),
      detail: workflowDetail({
        definition: workflowDefinition({
          nodes: [
            {
              id: 'n1',
              name: 'Review',
              type: 'agent',
              prompt: '',
              agent: '',
              model: '',
            },
          ],
        }),
      }),
    });
    await pickNode('Review');
    const form = within(panel());
    await form.findByText('에이전트를 선택하세요.');
    expect(
      form.getByRole('radiogroup', { name: '에이전트' }),
    ).toHaveAccessibleDescription('에이전트를 선택하세요.');
    expect(
      form.getByRole('combobox', { name: '모델' }),
    ).toHaveAccessibleDescription('모델을 선택하세요.');
    expect(screen.queryByText(/nodes\[0\]/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
  });

  it('requires a manual selection even when the only model matches the saved assistant choice', async () => {
    const key = 'yes-chef.assistant.last-model';
    localStorage.setItem(key, JSON.stringify({ agent: 'codex', model: 'gpt' }));
    onTestFinished(() => localStorage.removeItem(key));
    const requests = await editing({
      detail: workflowDetail({ definition: chain }),
      agents: [
        { ...codex, models: [{ id: 'gpt', label: 'GPT', default: true }] },
      ],
    });
    await addNode('에이전트');
    const form = within(panel());
    const select = form.getByRole('radio', { name: 'Codex' });
    expect(select).not.toBeChecked();
    expect(
      form.queryByRole('button', { name: '에이전트 상태 새로고침' }),
    ).toBeNull();
    expect(
      panel().querySelector('header .yc-node-icon svg'),
    ).toBeInTheDocument();
    expect(select.closest('label')?.querySelector('svg')).toHaveAttribute(
      'data-agent-icon',
      'codex',
    );
    expect(form.getByRole('combobox', { name: '모델' })).toBeDisabled();
    await userEvent.click(select);
    expect(select).toBeChecked();
    expect(panel().querySelector('header .yc-node-icon svg')).toHaveAttribute(
      'data-agent-icon',
      'codex',
    );
    expect(form.getByRole('combobox', { name: '모델' })).toHaveDisplayValue(
      '모델 선택',
    );
    await lastChecked(requests, (definition) =>
      expect(definition.nodes[3]).toMatchObject({ agent: 'codex', model: '' }),
    );
  });

  it('maintains previous selection in agent-less environment and allows reconfirmation', async () => {
    const requests = await editing({
      agents: [],
      detail: workflowDetail({ definition: chain }),
    });
    await pickNode('Development');
    const form = within(panel());
    const missing = form.getByRole('radio', { name: 'claude' });
    expect(missing).toBeChecked();
    expect(missing).toBeDisabled();
    expect(missing).toHaveAccessibleDescription('목록에 없음');
    expect(form.getByRole('combobox', { name: '모델' })).toHaveValue('sonnet');
    await userEvent.click(
      form.getByRole('button', { name: '에이전트 상태 새로고침' }),
    );
    await lastChecked(requests, (definition) =>
      expect(definition.nodes[0]).toMatchObject({
        agent: 'claude',
        model: 'sonnet',
      }),
    );
  });

  it('blocks application when output schema JSON is invalid and allows restore original workflow on cancel', async () => {
    await editing();
    await pickNode('Review');

    await userEvent.click(
      within(panel()).getByRole('radio', { name: 'JSON 객체' }),
    );
    const editor = within(
      await screen.findByRole(
        'dialog',
        { name: '출력 스키마 구조 편집' },
        { timeout: 5000 },
      ),
    );
    await userEvent.click(
      editor.getByRole('button', { name: 'JSON으로 편집' }),
    );
    const output = editor.getByRole('textbox', { name: '출력 스키마 JSON' });
    await userEvent.clear(output);
    await userEvent.paste('[1');

    expect(output).toHaveAccessibleDescription(
      expect.stringContaining('JSON 형식이 올바르지 않습니다'),
    );
    expect(editor.getByRole('button', { name: '적용' })).toBeDisabled();
    await userEvent.click(editor.getByRole('button', { name: '취소' }));
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled();
  });

  it('has no node ID input field in settings field', async () => {
    await editing({ detail: workflowDetail({ definition: chain }) });
    await pickNode('반영');

    expect(
      within(panel()).getByRole('heading', { level: 2, name: '반영' }),
    ).toBeInTheDocument();
    expect(
      within(panel()).queryByRole('textbox', { name: /ID/ }),
    ).not.toBeInTheDocument();
  });

  it('returns a node ID with a type-specific prefix and random 8-character suffix and does not reuse deleted node IDs', async () => {
    const requests = await editing();
    await addNode('에이전트');
    await addNode('분기');
    await addNode('알림 보내기');

    const added = await lastChecked(requests, (definition) =>
      expect(definition.nodes).toHaveLength(4),
    );
    const [agentId, conditionId, pluginId] = added.nodes
      .slice(1)
      .map((node) => node.id);
    expect(agentId).toMatch(NODE_ID.agent);
    expect(conditionId).toMatch(NODE_ID.condition);
    expect(pluginId).toMatch(NODE_ID.plugin);

    await userEvent.click(
      within(panel()).getByRole('button', { name: '노드 삭제' }),
    );
    await lastChecked(requests, (definition) =>
      expect(definition.nodes).toHaveLength(3),
    );
    await addNode('알림 보내기');
    const after = await lastChecked(requests, (definition) =>
      expect(definition.nodes).toHaveLength(4),
    );
    const again = after.nodes.at(-1)!.id;
    expect(again).toMatch(NODE_ID.plugin);
    expect(again).not.toBe(pluginId);
  });

  it('keeps node options sorted with base nodes followed by plugin nodes, and focuses on the button after selection', async () => {
    await editing();
    const button = screen.getByRole('button', { name: '노드 추가' });
    await userEvent.click(button);
    const picker = screen.getByRole('dialog', { name: '노드 추가' });
    await within(picker).findByRole('option', { name: '메시지 전송' });

    // There are no nodes for plugins that haven't been read (e.g., Jira).
    expect(
      within(picker)
        .getAllByRole('group')
        .map((group) => [
          group.firstElementChild?.textContent,
          within(group)
            .getAllByRole('option')
            .map(
              (option) => option.querySelector('.yc-picker-name')?.textContent,
            ),
        ]),
    ).toEqual([
      ['기본', ['에이전트', '회차 검토', '결과 구성', '분기', '종료']],
      ['셰프의 도구', ['알림 보내기']],
      ['Telegram', ['메시지 전송']],
    ]);

    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(
      within(panel()).getByRole('heading', { level: 2, name: '회차 검토 1' }),
    ).toBeInTheDocument();
  });

  it('shows input references or fixed values when selecting a plugin profile and highlights required inputs', async () => {
    const requests = await editing();
    await addNode('메시지 전송');
    const form = within(panel());

    expect(form.getByText('Telegram')).toBeInTheDocument();
    expect(form.getByTitle('telegram/send-message')).toBeInTheDocument();
    await userEvent.selectOptions(
      await form.findByRole('combobox', { name: '플러그인 설정 프로필' }),
      'Team bot',
    );
    expect(
      form.getByRole('group', { name: '채팅방 ID (필수)' }),
    ).toBeInTheDocument();
    // If only text is entered, it's treated as a fixed value. If a value is
    // included in the text, it's treated as a composite.
    await userEvent.click(
      form.getByRole('textbox', { name: '채팅방 ID (필수)' }),
    );
    await userEvent.keyboard('1234');
    await userEvent.click(form.getByRole('textbox', { name: '텍스트 (필수)' }));
    await userEvent.keyboard('PR: ');
    await userEvent.click(
      form.getByRole('button', {
        name: '텍스트 (필수)에 변수 삽입',
      }),
    );
    await userEvent.click(
      await screen.findByRole('option', { name: '트리거 입력 · 텍스트' }),
    );
    expect(
      form.queryByRole('switch', { name: '완료 후 확인 요청' }),
    ).not.toBeInTheDocument();

    await lastChecked(requests, (definition) =>
      expect(definition.nodes[1]).toEqual({
        id: expect.stringMatching(NODE_ID.plugin),
        type: 'plugin',
        name: '메시지 전송',
        use: 'telegram/send-message',
        profile: 'p-2',
        inputs: {
          chatId: { value: '1234' },
          text: { template: 'PR: {{input}}' },
        },
      }),
    );
  });

  it('omits the plugin profile selection field for nodes that do not use a plugin profile', async () => {
    const requests = await editing();
    await addNode('알림 보내기');
    const form = within(panel());

    expect(
      form.queryByRole('combobox', { name: '플러그인 설정 프로필' }),
    ).not.toBeInTheDocument();
    await userEvent.click(form.getByRole('textbox', { name: '제목 (필수)' }));
    await userEvent.keyboard('Review 끝');

    await lastChecked(requests, (definition) =>
      expect(definition.nodes[1]).toEqual({
        id: expect.stringMatching(NODE_ID.plugin),
        type: 'plugin',
        name: '알림 보내기',
        use: 'chef-core/notify',
        inputs: { title: { value: 'Review 끝' } },
      }),
    );
  });

  it.each(['profiles', 'plugins'])(
    'validates the current definition again if only %s changes',
    async (kind) => {
      const warnings: Issue[] = [
        {
          code: 'PROFILE_SECRET_MISSING',
          path: ['profile'],
          params: { name: 'QA', keys: ['token', 'webhook'] },
          message: 'Missing secret.',
          node: 'n1',
        },
      ];
      const errors: Issue[] = [
        {
          code: 'profile-unused',
          path: ['profile'],
          message: 'No profile required.',
          node: 'n1',
        },
      ];
      let fixed = false;
      const requests = await editing({
        detail: workflowDetail({
          definition: workflowDefinition({
            nodes: [
              {
                id: 'n1',
                type: 'plugin',
                name: 'Report',
                use: 'telegram/send-message',
                profile: 'p-1',
              },
            ],
          }),
        }),
        profiles: profileList().map((p) => ({ ...p, secrets: [] })),
        check: () =>
          fixed ? {} : kind === 'profiles' ? { warnings } : { errors },
      });
      await pickNode('Report');
      const message =
        kind === 'profiles'
          ? '“QA” 프로필에서 필수 항목을 입력하세요.'
          : '프로필이 필요하지 않습니다. 선택을 해제하세요.';
      await screen.findAllByText(message);
      const save = screen.getByRole('button', { name: '저장' });
      if (kind === 'plugins') expect(save).toBeDisabled();
      else {
        expect(panel()).not.toHaveTextContent(/token|webhook/);
        await userEvent.click(
          screen.getByRole('button', { name: /경고, Report.*QA/ }),
        );
        await waitFor(() =>
          expect(
            within(panel()).getByRole('combobox', {
              name: '플러그인 설정 프로필',
            }),
          ).toHaveFocus(),
        );
      }
      fixed = true;
      if (kind === 'profiles')
        client.setQueryData(queryKeys.profiles, profileList());
      else
        client.setQueryData(
          queryKeys.pluginList('ko'),
          pluginList().map((p) => ({ ...p, version: '2.0' })),
        );
      await waitFor(
        () => expect(screen.queryAllByText(message)).toHaveLength(0),
        { timeout: 2000 },
      );
      expect(save).toBeEnabled();
      const checks = requests.filter(
        (r) => r.url === '/api/workflows/validate',
      );
      expect(checks.length).toBeGreaterThanOrEqual(2);
      expect(checks[0]!.body).toEqual(checks.at(-1)!.body);
    },
  );

  it('opens the affected agent and focuses its model from the warning list', async () => {
    await editing({
      agents: [agentInfo({ models: [{ id: 'opus', label: 'Opus' }] })],
      check: () => ({
        warnings: [
          {
            node: 'n1',
            path: ['model'],
            code: 'unknown-model',
            params: { agent: 'Claude', model: 'sonnet' },
            message: 'Model not found.',
          },
        ],
      }),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: /경고, Review.*sonnet/ }),
    );
    await waitFor(() =>
      expect(
        within(panel()).getByRole('combobox', { name: '모델' }),
      ).toHaveFocus(),
    );
  });

  it('displays plugin profile and input issues in the corresponding input field', async () => {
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
              prompt: '',
            },
            {
              id: 'n2',
              type: 'plugin',
              name: 'Report',
              use: 'telegram/send-message',
              profile: 'p-3',
              inputs: { chat: { value: '1' } },
            },
          ],
          edges: [{ from: 'n1', to: 'n2' }],
        }),
      }),
      check: () => ({
        errors: [
          {
            code: 'profile-mismatch',
            path: ['profile'],
            message:
              'telegram/send-message requires a profile of type bot for telegram. Profile p-3 has type server for jira.',
            node: 'n2',
          },
          {
            path: ['inputs', 'chat'],
            code: 'plugin-input-unknown',
            message:
              'Unknown property in the telegram/send-message input schema: chat',
            node: 'n2',
          },
        ],
        warnings: [
          {
            path: ['inputs', 'text'],
            code: 'plugin-input-missing',
            message: 'Missing required input for telegram/send-message: text',
            node: 'n2',
          },
        ],
      }),
    });
    await pickNode('Report');
    const form = within(panel());

    await waitFor(() =>
      expect(
        form.getByRole('combobox', { name: '플러그인 설정 프로필' }),
      ).toHaveAccessibleDescription(
        expect.stringContaining(
          '선택한 프로필의 플러그인이나 유형이 맞지 않습니다.',
        ),
      ),
    );
    expect(form.getByRole('group', { name: 'chat' })).toHaveTextContent(
      '이 플러그인 노드에는 “chat” 입력이 없습니다.',
    );
    const text = form.getByRole('group', { name: '텍스트 (필수)' });
    expect(text).toHaveAttribute('data-missing', 'true');
    expect(within(text).getByRole('textbox')).toHaveAccessibleDescription(
      expect.stringContaining('‘텍스트’에 값을 입력하거나 변수를 선택하세요.'),
    );
    await userEvent.click(
      screen.getByRole('button', { name: /경고, Report.*‘텍스트’에 값을/ }),
    );
    await waitFor(() =>
      expect(
        form.getByRole('textbox', { name: '텍스트 (필수)' }),
      ).toHaveFocus(),
    );
    expect(
      form.queryByRole('list', { name: '노드 검증 결과' }),
    ).not.toBeInTheDocument();
  });

  it('returns warning for nodes not in plugin and keeps plugin profile and input unchanged', async () => {
    const ghost: PluginNode = {
      id: 'n2',
      type: 'plugin',
      name: '댓글',
      use: 'jira/comment',
      profile: 'p-3',
      inputs: { issue: 'input.key', body: { value: { text: '종료' } } },
    };
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          nodes: [
            {
              id: 'n1',
              type: 'agent',
              name: 'Review',
              agent: 'claude',
              model: 'sonnet',
              prompt: '',
            },
            ghost,
          ],
          edges: [{ from: 'n1', to: 'n2' }],
        }),
      }),
      check: () => ({
        warnings: [
          {
            code: 'unknown-plugin',
            path: ['use'],
            params: { use: 'jira/comment' },
            message: 'No loaded plugin provides node jira/comment.',
            node: 'n2',
          },
        ],
      }),
    });
    await pickNode('댓글');
    const form = within(panel());

    expect(form.getAllByText('jira/comment').length).toBeGreaterThan(0);
    expect(
      await form.findByText(
        '설치된 플러그인에서 노드나 데이터 소스를 찾을 수 없습니다. jira/comment',
      ),
    ).toBeInTheDocument();
    expect(
      form.queryByRole('combobox', { name: '플러그인 설정 프로필' }),
    ).not.toBeInTheDocument();
    await userEvent.type(form.getByRole('textbox', { name: '이름' }), '!');

    await lastChecked(requests, (definition) =>
      expect(definition.nodes[1]).toEqual({ ...ghost, name: '댓글!' }),
    );
  });

  it('converts text true to JSON value when selecting operator for nested a.b condition node', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          nodes: [
            {
              id: 'n1',
              type: 'agent',
              name: 'Review',
              agent: 'claude',
              model: 'sonnet',
              prompt: '',
              output: {
                type: 'object',
                properties: {
                  a: { type: 'object', properties: { b: { type: 'boolean' } } },
                },
              },
            },
            {
              id: 'c1',
              type: 'switch',
              name: '조건 1',
              left: 'input',
              cases: [{ id: 'match', op: 'eq', value: '' }],
            },
          ],
          edges: [{ from: 'n1', to: 'c1' }],
        }),
      }),
    });
    await pickNode('조건 1');
    const form = within(panel());

    // The value to compare is set to a single chip. Text input is not allowed.
    const left = form.getByRole('group', { name: '비교할 값' });
    expect(left).toHaveTextContent('{트리거 입력.텍스트}');
    expect(within(left).queryByRole('textbox')).not.toBeInTheDocument();
    await userEvent.click(form.getByRole('button', { name: '비교할 값 선택' }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Review 결과 · a.b' }),
    );
    expect(left).toHaveTextContent('{Review.a.b}');
    const kind = form.getByRole('combobox', { name: '경로 1 값 유형' });
    expect(kind).toHaveValue('boolean');
    await userEvent.selectOptions(
      form.getByRole('combobox', { name: '경로 1 비교값' }),
      'false',
    );
    await lastChecked(requests, (d) =>
      expect(d.nodes[1]).toMatchObject({
        left: 'n1.a.b',
        cases: [{ value: false }],
      }),
    );
    await userEvent.selectOptions(kind, 'text');
    await userEvent.clear(form.getByRole('textbox', { name: '경로 1 비교값' }));
    await userEvent.selectOptions(
      form.getByRole('combobox', { name: '조건 연산자' }),
      '다름 (≠)',
    );
    await userEvent.type(
      form.getByRole('textbox', { name: '경로 1 비교값' }),
      'true',
    );
    await lastChecked(requests, (definition) =>
      expect(definition.nodes[1]).toMatchObject({ cases: [{ value: 'true' }] }),
    );
    await userEvent.selectOptions(
      form.getByRole('combobox', { name: '경로 1 값 유형' }),
      'JSON 값 (true, 3, null 등)',
    );
    expect(form.getByRole('textbox', { name: '경로 1 비교값' })).toHaveValue(
      'true',
    );

    await lastChecked(requests, (definition) =>
      expect(definition.nodes[1]).toMatchObject({
        type: 'switch',
        left: 'n1.a.b',
        cases: [{ id: 'match', op: 'ne', value: true }],
      }),
    );
  });

  it('keeps input value for nested number property even when changed to another property', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          input: {
            type: 'object',
            properties: {
              a: { type: 'object', properties: { b: { type: 'integer' } } },
              text: { type: 'string' },
            },
          },
          nodes: [
            {
              id: 'n1',
              type: 'switch',
              name: '분기',
              left: 'input',
              cases: [{ id: 'match', op: 'gte', value: '' }],
            },
          ],
        }),
      }),
    });
    await pickNode('분기');
    const form = within(panel());
    const choose = async (name: string) => {
      await userEvent.click(
        form.getByRole('button', { name: '비교할 값 선택' }),
      );
      await userEvent.click(await screen.findByRole('option', { name }));
    };
    await choose('트리거 입력 · a.b');
    expect(form.getByRole('combobox', { name: '경로 1 값 유형' })).toHaveValue(
      'number',
    );
    await userEvent.type(
      form.getByRole('textbox', { name: '경로 1 비교값' }),
      '0',
    );
    await lastChecked(requests, (d) =>
      expect(d.nodes[0]).toMatchObject({
        left: 'input.a.b',
        cases: [{ value: 0 }],
      }),
    );
    await choose('트리거 입력 · text');
    expect(form.getByRole('textbox', { name: '경로 1 비교값' })).toHaveValue(
      '0',
    );
    await lastChecked(requests, (d) =>
      expect(d.nodes[0]).toMatchObject({
        left: 'input.text',
        cases: [{ value: 0 }],
      }),
    );
  });

  it('hides comparison value input for empty and has value and removes comparison value on save', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          nodes: [
            {
              id: 'c1',
              type: 'switch',
              name: '조건 1',
              left: 'input',
              cases: [{ id: 'match', op: 'eq', value: true }],
            },
          ],
        }),
      }),
    });
    await pickNode('조건 1');
    const form = within(panel());
    const op = form.getByRole('combobox', { name: '조건 연산자' });

    expect(
      within(op)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      '유형과 값 일치',
      '같음 (=)',
      '다름 (≠)',
      '포함',
      '미포함',
      '다음으로 시작',
      '다음으로 끝남',
      '초과 (>)',
      '이상 (≥)',
      '미만 (<)',
      '이하 (≤)',
      '비어 있음',
      '비어 있지 않음',
    ]);

    expect(form.getByRole('combobox', { name: '경로 1 비교값' })).toHaveValue(
      'true',
    );
    await userEvent.selectOptions(
      form.getByRole('combobox', { name: '경로 1 비교값' }),
      'false',
    );
    await lastChecked(requests, (d) =>
      expect(d.nodes[0]).toMatchObject({ cases: [{ value: false }] }),
    );
    await userEvent.selectOptions(
      form.getByRole('combobox', { name: '경로 1 값 유형' }),
      'number',
    );
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    const number = form.getByRole('textbox', { name: '경로 1 비교값' });
    await userEvent.clear(number);
    await userEvent.type(number, '0.1');
    await lastChecked(requests, (d) =>
      expect(d.nodes[0]).toMatchObject({ cases: [{ value: 0.1 }] }),
    );
    await userEvent.selectOptions(op, '비어 있음');
    expect(form.queryByRole('textbox', { name: '경로 1 비교값' })).toBeNull();
    expect(form.queryByRole('combobox', { name: '경로 1 값 유형' })).toBeNull();
    await lastChecked(requests, (definition) => {
      expect(definition.nodes[0]).toMatchObject({
        cases: [{ id: 'match', op: 'empty' }],
      });
      expect(definition.nodes[0]).not.toHaveProperty('cases.0.value');
    });

    await userEvent.selectOptions(op, '비어 있지 않음');
    expect(form.queryByRole('textbox', { name: '경로 1 비교값' })).toBeNull();
    await lastChecked(requests, (definition) => {
      expect(definition.nodes[0]).toMatchObject({
        cases: [{ id: 'match', op: 'not-empty' }],
      });
      expect(definition.nodes[0]).not.toHaveProperty('cases.0.value');
    });

    // When returning through an operation that receives the comparison value, start with an empty string. The `>`
    // operator cannot be matched via innerHTML, so it is handled as a value.
    await userEvent.selectOptions(op, 'gt');
    expect(form.getByRole('combobox', { name: '경로 1 값 유형' })).toHaveValue(
      'text',
    );
    await userEvent.type(
      form.getByRole('textbox', { name: '경로 1 비교값' }),
      '80',
    );
    await lastChecked(requests, (definition) =>
      expect(definition.nodes[0]).toMatchObject({
        cases: [{ op: 'gt', value: '80' }],
      }),
    );
  });

  it('focuses node settings on property editing and allows connection editing only in graph', async () => {
    await editing({ detail: workflowDetail({ definition: chain }) });
    await pickNode('반영');
    expect(
      within(panel()).queryByRole('combobox', { name: '다음 노드' }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(panel()).getByRole('button', { name: '설정 닫기' }),
    );
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('has no button to set first node and allows removing first node', async () => {
    const requests = await editing({
      detail: workflowDetail({ definition: chain }),
    });
    await pickNode('Development');
    expect(
      within(panel()).queryByRole('button', { name: '처음 노드로 정하기' }),
    ).not.toBeInTheDocument();
    expect(panel()).not.toHaveTextContent('작업이 처음 실행하는 노드입니다.');

    await userEvent.click(
      within(panel()).getByRole('button', { name: '노드 삭제' }),
    );

    await lastChecked(requests, (definition) => {
      expect(definition.start).toBe('');
      expect(definition.nodes.map((node) => node.id)).toEqual([
        'review',
        'fix',
      ]);
      expect(definition.edges).toEqual([{ from: 'review', to: 'fix' }]);
    });
  });

  it('removes connected edges when removing a node', async () => {
    const requests = await editing({
      detail: workflowDetail({ definition: chain }),
    });

    await pickNode('Review');
    await userEvent.click(
      within(panel()).getByRole('button', { name: '노드 삭제' }),
    );

    await lastChecked(requests, (definition) => {
      expect(definition.nodes.map((node) => node.id)).toEqual(['dev', 'fix']);
      expect(definition.edges).toEqual([]);
    });
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });
});

describe('WorkflowEditorScreen: workflow settings and triggers', () => {
  it('keeps selected node when editing name and recovering with Esc', async () => {
    await editing();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('pr-review')).not.toBeInTheDocument();
    await pickNode('Review');
    const original = screen.getByTitle('워크플로 이름 변경').textContent;
    await userEvent.click(screen.getByTitle('워크플로 이름 변경'));
    await userEvent.keyboard('Fix{Escape}');
    expect(screen.getByTitle('워크플로 이름 변경').textContent).toBe(original);
    await rename('Updated title');
    expect(screen.getByTitle('워크플로 이름 변경')).toHaveTextContent(
      'Updated title',
    );
    expect(
      within(panel()).getByRole('heading', { name: 'Review' }),
    ).toBeInTheDocument();
  });

  it.each([
    ['manual', workflowDefinition()],
    ['list', workflowDefinition({ triggers: [listTrigger()] })],
    [
      'mixed',
      workflowDefinition({
        triggers: [{ id: 'manual', on: 'manual' }, listTrigger()],
      }),
    ],
  ] as const)(
    'offers the same grouping choices for %s triggers',
    async (_kind, definition) => {
      const requests = await editing({
        detail: workflowDetail({ definition }),
      });
      await pickBlock();
      const form = within(panel());
      const mode = form.getByRole('radiogroup', {
        name: '트리거가 여러 항목을 전달하면',
      });
      expect(mode).not.toHaveAccessibleDescription();
      const group = within(mode);
      expect(form.queryByRole('button', { name: /^[013]건$/ })).toBeNull();
      const each = group.getByRole('radio', { name: '항목별로' });
      const batch = group.getByRole('radio', { name: '한 번에' });
      expect(each).toHaveAccessibleDescription(
        '항목마다 작업을 하나씩 만듭니다.',
      );
      expect(batch).toHaveAccessibleDescription(
        '모든 항목을 묶어 작업 하나를 만듭니다.',
      );
      expect(each).toBeChecked();
      await userEvent.click(batch);
      await lastChecked(requests, {
        taskMode: 'batch',
        triggers: definition.triggers,
      });
      expect(batch).toBeChecked();
      expect(mode).not.toHaveAccessibleDescription();
      await userEvent.click(each);
      await lastChecked(requests, (next) => expect(next).toEqual(definition));
    },
  );

  it('when selecting start block displays input schema and trigger list in settings, no trigger ID input field', async () => {
    await editing();

    await pickBlock();

    const form = within(panel());
    expect(
      form.getByRole('heading', { level: 2, name: '시작' }),
    ).toBeInTheDocument();
    expect(
      form.getByRole('group', { name: '입력 스키마' }),
    ).toBeInTheDocument();
    expect(
      form.getByRole('heading', { level: 3, name: '트리거 목록' }),
    ).toBeInTheDocument();
    expect(form.queryByRole('region', { name: '트리거 직접 입력' })).toBeNull();
    await pickTrigger('트리거 직접 입력');
    const card = within(panel()).getByRole('region', {
      name: '트리거 직접 입력',
    });
    expect(
      within(card).queryByRole('textbox', { name: '트리거 ID' }),
    ).not.toBeInTheDocument();
    expect(
      within(card).getByRole('button', { name: '트리거 직접 입력 삭제' }),
    ).toBeInTheDocument();
    expect(
      form.queryByRole('textbox', { name: '이름' }),
    ).not.toBeInTheDocument();
    const title = within(card).getByRole('textbox', { name: '표시 이름' });
    expect(title.closest('header')).toBeInTheDocument();
    expect(title).toHaveAttribute('placeholder', '직접 입력');
    await userEvent.type(title, 'My tasks');
    const direct = within(card).getByRole('radio', { name: '직접 입력' });
    expect(direct).toHaveAccessibleDescription('실행할 때 값 입력');
    direct.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(
      within(card).getByRole('radio', { name: '목록 선택' }),
    ).toBeChecked();
    await userEvent.keyboard('{ArrowRight}');
    expect(within(card).getByRole('radio', { name: 'Cron' })).toBeChecked();
    expect(title).toHaveValue('My tasks');
    await userEvent.clear(title);
    expect(title).toHaveAttribute('placeholder', 'Cron');
  });

  it('adds, edits, and removes multiple triggers', async () => {
    const requests = await editing();
    await pickBlock();
    const form = screen;

    const usageHint = /구독 사용량.*API 요금/;
    expect(form.queryByText(usageHint)).not.toBeInTheDocument();
    await userEvent.click(form.getByRole('button', { name: '트리거 추가' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Cron' }));
    const cron = within(form.getByRole('region', { name: '트리거 Cron' }));
    expect(
      cron.getByRole('radiogroup', { name: '시작 방식' }),
    ).toHaveAccessibleDescription(usageHint);
    const repeat = cron.getByRole('combobox', { name: '실행 주기' });
    expect(repeat).toHaveValue('weekdays');
    const time = cron.getByLabelText('실행 시각');
    expect(time).toHaveValue('09:00');
    fireEvent.change(time, { target: { value: '17:30' } });
    await userEvent.selectOptions(repeat, '매일');
    await userEvent.selectOptions(repeat, '직접 입력 (cron)');
    expect(cron.getByText(usageHint)).toBeInTheDocument();
    const expression = cron.getByRole('textbox', { name: 'cron 표현식' });
    expect(expression).toHaveValue('30 17 * * *');
    await userEvent.clear(expression);
    await userEvent.type(expression, '0 18 * * *');
    // If no input schema is provided, the input is text and is specified as a fixed value ({ value }).
    expect(cron.getByRole('radio', { name: '고정값' })).toBeChecked();
    await userEvent.type(
      cron.getByRole('textbox', { name: '워크플로 입력값' }),
      'PRs today',
    );

    await userEvent.click(form.getByRole('button', { name: '트리거 추가' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'CLI 호출' }));
    expect(form.queryByText(usageHint)).toBeNull();
    expect(
      within(form.getByRole('region', { name: '트리거 CLI 호출' })).queryByRole(
        'radiogroup',
        { name: '입력 방식' },
      ),
    ).not.toBeInTheDocument();
    // When editing, since the workflow ID is known, it is directly included in
    // the command.
    expect(
      form.getByRole('region', { name: '트리거 CLI 호출' }),
    ).toHaveTextContent('yes-chef trigger pr-review < input.json');
    expect(
      form.getByRole('region', { name: '트리거 CLI 호출' }),
    ).not.toHaveTextContent('처음 저장하면');

    await pickTrigger('트리거 직접 입력');
    await userEvent.click(
      form.getByRole('button', { name: '트리거 직접 입력 삭제' }),
    );

    const checked = await lastChecked(requests, {
      triggers: [
        {
          id: expect.stringMatching(TRIGGER_ID),
          on: 'cron',
          cron: '0 18 * * *',
          input: { value: 'PRs today' },
        },
        { id: expect.stringMatching(TRIGGER_ID), on: 'cli' },
      ],
    });
    expect(checked.triggers[0]!.id).not.toBe(checked.triggers[1]!.id);
  });

  it('removes unavailable items when changing start method and inputs', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({ triggers: [listTrigger()] }),
      }),
    });
    await pickTrigger();
    const card = within(
      screen.getByRole('region', { name: '트리거 새 메시지' }),
    );

    await userEvent.click(card.getByRole('radio', { name: 'Cron' }));
    expect(card.getByRole('radio', { name: '새 항목만' })).toBeChecked();
    await userEvent.click(card.getByRole('radio', { name: '매번 모든 항목' }));
    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]).toEqual({
        ...listTrigger(),
        on: 'cron',
        cron: '0 9 * * 1-5',
        each: 'all',
      }),
    );

    await userEvent.click(card.getByRole('radio', { name: '고정값' }));
    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]).toEqual({
        id: 't4',
        name: '새 메시지',
        on: 'cron',
        cron: '0 9 * * 1-5',
      }),
    );

    await userEvent.click(card.getByRole('button', { name: '변경 취소' }));
    expect(card.getByRole('radio', { name: '매번 모든 항목' })).toBeChecked();
    await userEvent.click(card.getByRole('radio', { name: 'CLI 호출' }));
    expect(
      card.queryByRole('radiogroup', { name: '입력 방식' }),
    ).not.toBeInTheDocument();
    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]).toEqual({
        id: 't4',
        name: '새 메시지',
        on: 'cli',
      }),
    );
  });

  it('leaves both imported profiles empty until explicitly selected and saves as a new workflow', async () => {
    const draft = workflowDefinition({
      name: 'Imported job',
      nodes: [
        {
          id: 'n1',
          name: 'Report',
          type: 'plugin',
          use: 'telegram/send-message',
        },
      ],
      triggers: [
        listTrigger({ id: 'feed', from: { use: 'telegram/new-messages' } }),
      ],
    });
    const requests = setup({ draft, profiles: profileList().slice(0, 1) });
    await screen.findByRole('list', { name: '노드 목록' });
    expect(screen.getByText('Imported job')).toBeInTheDocument();
    expect(sent(requests, 'POST')).toEqual([]);
    await pickNode('Report');
    const field = () => within(panel()).getByLabelText('플러그인 설정 프로필');
    expect(
      await within(panel()).findByRole('option', { name: 'Personal bot' }),
    ).toBeInTheDocument();
    expect(field()).toHaveValue('');
    await userEvent.selectOptions(field(), 'p-1');
    await pickTrigger('트리거 새 메시지');
    expect(field()).toHaveValue('');
    await userEvent.selectOptions(field(), 'p-1');
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(sent(requests, 'POST')).toHaveLength(1));
    expect(sent(requests, 'PUT')).toEqual([]);
    const saved = sent(requests, 'POST')[0]!;
    expect(saved.url).toBe('/api/workflows');
    expect(saved.body).not.toHaveProperty('id');
    expect(saved.body).toMatchObject({
      definition: {
        name: 'Imported job',
        nodes: [{ profile: 'p-1' }],
        triggers: [{ from: { profile: 'p-1' } }],
      },
    });
  });

  it('automatically selects profile per trigger and saves all selections', async () => {
    const triggers = ['a', 'b'].map((id) =>
      listTrigger({ id, from: { use: 'telegram/new-messages' } }),
    );
    const requests = await editing({
      profiles: profileList().slice(0, 1),
      detail: workflowDetail({ definition: workflowDefinition({ triggers }) }),
    });
    const triggersToEdit = screen.getAllByRole('button', {
      name: '트리거 새 메시지',
    });
    for (const button of triggersToEdit) {
      await userEvent.click(button);
      await waitFor(() =>
        expect(
          within(panel()).getByLabelText('플러그인 설정 프로필'),
        ).toHaveValue('p-1'),
      );
    }
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(sent(requests, 'PUT')[0]?.body).toMatchObject({
        definition: {
          triggers: triggers.map(({ id }) => ({
            id,
            from: { profile: 'p-1' },
          })),
        },
      }),
    );
  });

  it('displays source list and permissions but subscription count does not increase with trigger count', async () => {
    const triggers = Array.from({ length: 12 }, (_, i) =>
      listTrigger({
        id: 't' + i,
        from:
          i % 2
            ? { use: 'telegram/new-messages', profile: 'p-1' }
            : { agent: { agent: 'claude', model: 'sonnet', prompt: 'find' } },
      }),
    );
    await editing({
      detail: workflowDetail({ definition: workflowDefinition({ triggers }) }),
    });
    await userEvent.click(
      screen.getAllByRole('button', { name: '트리거 새 메시지' })[1]!,
    );
    await waitFor(() =>
      expect(
        within(panel()).getAllByLabelText('플러그인 설정 프로필'),
      ).toHaveLength(1),
    );
    for (const name of ['agents', 'plugins', 'profiles']) {
      expect(
        client
          .getQueryCache()
          .findAll({ queryKey: [name] })
          .reduce((sum, query) => sum + query.getObserversCount(), 0),
        name,
      ).toBe(1);
    }
  });

  it('selects list: chooses a data source, enters a plugin profile and settings, and populates items in the input', async () => {
    const requests = await editing();
    await pickTrigger();
    const card = within(
      screen.getByRole('region', { name: '트리거 직접 입력' }),
    );

    expect(card.getByRole('radio', { name: '직접 입력' })).toBeChecked();
    await userEvent.click(card.getByRole('radio', { name: '목록 선택' }));
    // The list starts with a fixed list.
    expect(card.getByRole('combobox', { name: '목록 출처' })).toHaveValue(
      'values',
    );
    await userEvent.selectOptions(
      card.getByRole('combobox', { name: '목록 출처' }),
      '데이터 소스',
    );
    const use = card.getByRole('combobox', { name: '데이터 소스' });
    expect(use).toHaveValue('telegram/new-messages');
    expect(
      within(use)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Telegram: 새 메시지']);
    await userEvent.selectOptions(
      await card.findByRole('combobox', { name: '플러그인 설정 프로필' }),
      'Personal bot',
    );
    await userEvent.type(
      card.getByRole('textbox', { name: '채팅방 ID (필수)' }),
      '1234',
    );
    // If a workflow has no input schema, it retains a single value as is.
    await userEvent.type(
      card.getByRole('textbox', { name: '워크플로에 전달할 값' }),
      'item.text',
    );

    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]).toEqual({
        id: 'manual',
        on: 'list',
        from: {
          use: 'telegram/new-messages',
          profile: 'p-1',
          params: { chatId: '1234' },
        },
        input: 'item.text',
      }),
    );
  });

  it('keeps item and data type when editing objects, numbers, or strings with line breaks', async () => {
    const values = [{ url: 'a', toString: 3 }, 3, 'one\ntwo', false];
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          triggers: [{ id: 'one', on: 'list', from: { values } }],
        }),
      }),
    });
    await pickTrigger();
    const box = screen.getByRole('textbox', { name: '목록 항목' });
    expect(box).toHaveValue(JSON.stringify(values, null, 2));
    fireEvent.change(box, { target: { value: '{}' } });
    expect(screen.getByText('JSON 배열을 입력하세요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    const next = [...values, null];
    fireEvent.change(box, { target: { value: JSON.stringify(next) } });
    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]?.from).toEqual({ values: next }),
    );
  });

  it('displays as JSON when list mapping is a fixed value and allows references in deleted positions', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          input: {
            type: 'object',
            properties: { x: { type: 'number' }, y: { type: 'string' } },
          },
          triggers: [
            {
              id: 'one',
              on: 'list',
              from: { values: [1] },
              inputs: { x: { value: 0 }, y: { value: 'a' } },
            },
          ],
        }),
      }),
    });
    await pickTrigger();
    const field = (name: string) => screen.getByRole('textbox', { name });
    expect(field('x')).toHaveValue('0');
    expect(field('y')).toHaveValue('"a"');
    fireEvent.change(field('x'), { target: { value: '2' } });
    fireEvent.change(field('y'), { target: { value: '' } });
    const mapping = field('y');
    fireEvent.change(mapping, { target: { value: 'item' } });
    expect(field('y')).toBe(mapping);
    expect(mapping).toHaveValue('item');
    expect(mapping.parentElement).toHaveTextContent('{item}');
    expect(mapping.parentElement?.querySelector('svg')).toBeInTheDocument();
    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]?.inputs).toEqual({
        x: { value: 2 },
        y: 'item',
      }),
    );
  });

  it('distinguishes a single fixed value from a reference', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          triggers: [
            {
              id: 'one',
              on: 'list',
              from: { values: ['m\nn'] },
              input: { value: false },
            },
          ],
        }),
      }),
    });
    await pickTrigger();
    expect(screen.getByRole('textbox', { name: '목록 항목' })).toHaveValue(
      JSON.stringify(['m\nn'], null, 2),
    );
    const field = screen.getByRole('textbox', { name: '워크플로에 전달할 값' });
    expect(field).toHaveValue('false');
    fireEvent.change(field, { target: { value: 'null' } });
    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]?.input).toEqual({ value: null }),
    );
  });

  it('lists a single fixed value on one line per item, and populates items per property if an input schema exists', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          input: {
            type: 'object',
            properties: { pr: { type: 'string' }, repo: { type: 'string' } },
            required: ['pr'],
          },
          triggers: [
            {
              id: 'daily',
              on: 'cron',
              cron: '0 9 * * *',
              from: { values: [] },
            },
          ],
        }),
      }),
    });
    await pickTrigger();
    const card = within(screen.getByRole('region', { name: '트리거 Cron' }));

    await userEvent.type(
      card.getByRole('textbox', { name: '목록 항목' }),
      'PR-1{Enter}{Enter}PR-2',
    );
    expect(
      card.queryByRole('textbox', { name: '워크플로에 전달할 값' }),
    ).not.toBeInTheDocument();
    await userEvent.selectOptions(
      card.getByRole('combobox', { name: '전달 방식' }),
      '필드별로 지정',
    );
    await userEvent.type(
      card.getByRole('textbox', { name: 'pr (필수)' }),
      'item',
    );

    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]).toEqual({
        id: 'daily',
        on: 'cron',
        cron: '0 9 * * *',
        from: { values: ['PR-1', 'PR-2'] },
        inputs: { pr: 'item' },
      }),
    );
  });

  it('corrects only the selected trigger when a wrong ID is mistakenly entered in the definition', async () => {
    await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          triggers: [
            { id: 't', name: 'First', on: 'manual' },
            { id: 't', name: 'Second', on: 'manual' },
          ],
        }),
      }),
    });

    await pickTrigger('트리거 Second');
    const second = within(
      screen.getByRole('region', { name: '트리거 Second' }),
    );
    await userEvent.type(
      second.getByRole('textbox', { name: '표시 이름' }),
      ' updated',
    );
    expect(
      screen.getByRole('button', { name: '트리거 First' }),
    ).toBeInTheDocument();
    await userEvent.click(
      second.getByRole('button', { name: '트리거 Second updated 삭제' }),
    );
    expect(
      screen.getByRole('region', { name: '트리거 First' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: '트리거 Second updated' }),
    ).toBeNull();
  });

  it('after removing a prior trigger, another trigger takes its place but still shows the fixed list of the removed trigger', async () => {
    await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          triggers: [
            { id: 'a', on: 'list', from: { values: ['x'] } },
            { id: 'b', on: 'list', from: { values: ['y', 'z'] } },
          ],
        }),
      }),
    });

    await pickTrigger();
    // Anonymous direct triggers are distinguished by sequence number.
    await userEvent.click(
      within(panel()).getByRole('button', {
        name: '트리거 목록 선택 1 삭제',
      }),
    );

    expect(
      within(
        screen.getByRole('region', { name: '트리거 목록 선택' }),
      ).getByRole('textbox', { name: '목록 항목' }),
    ).toHaveValue('y\nz');
  });

  it('maintains selected value and prompt even if agent list arrives late', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          triggers: [
            listTrigger(),
            {
              id: 'old',
              on: 'list',
              from: {
                agent: { agent: '', model: 'sonnet', prompt: 'Existing' },
              },
            },
          ],
          nodes: [
            {
              type: 'switch',
              name: '조건',
              id: 'n1',
              left: 'input',
              cases: [{ id: 'match', op: 'empty' }],
            },
          ],
        }),
      }),
      agents: [],
    });
    await pickTrigger();
    const card = within(
      screen.getByRole('region', { name: '트리거 새 메시지' }),
    );
    await userEvent.selectOptions(
      card.getByRole('combobox', { name: '목록 출처' }),
      '에이전트',
    );
    await userEvent.type(
      card.getByRole('textbox', { name: '프롬프트' }),
      'Drafting',
    );
    client.setQueryData(queryKeys.agents, [agentInfo({ id: 'other' })]);
    await waitFor(() =>
      expect(card.getByRole('radio', { name: 'Claude' })).not.toBeChecked(),
    );
    await lastChecked(requests, (definition) =>
      expect(definition.triggers).toMatchObject([
        {
          id: 't4',
          from: { agent: { agent: '', model: '', prompt: 'Drafting' } },
        },
        {
          id: 'old',
          from: { agent: { agent: '', model: 'sonnet', prompt: 'Existing' } },
        },
      ]),
    );
  });

  it('keeps list model, effort and permission but retains only the prompt on agent replacement', async () => {
    const trigger = {
      ...listTrigger(),
      from: { agent: { agent: 'local', model: 'sonnet', prompt: 'Open PRs' } },
    };
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({ triggers: [trigger] }),
      }),
      agents: [
        agentInfo({
          id: 'local',
          name: 'Local',
          models: [
            { id: 'sonnet', label: 'Sonnet' },
            { id: 'opus', label: 'Opus', efforts: ['high'] },
          ],
        }),
        agentInfo({
          id: 'alt',
          name: 'Alternate',
          models: [{ id: 'alt', label: 'Other' }],
          permissionModes: [],
        }),
      ],
    });
    await pickTrigger();
    const card = within(
      screen.getByRole('region', { name: '트리거 새 메시지' }),
    );
    await userEvent.selectOptions(
      card.getByRole('combobox', { name: '모델' }),
      'Opus',
    );
    await userEvent.selectOptions(
      card.getByRole('combobox', { name: '추론 강도' }),
      'high',
    );
    await userEvent.selectOptions(
      card.getByRole('combobox', { name: '권한 모드' }),
      'Auto',
    );
    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]?.from).toEqual({
        agent: {
          agent: 'local',
          prompt: 'Open PRs',
          model: 'opus',
          effort: 'high',
          permission: 'auto',
        },
      }),
    );
    await userEvent.click(card.getByRole('radio', { name: 'Alternate' }));
    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]?.from).toEqual({
        agent: { agent: 'alt', model: '', prompt: 'Open PRs' },
      }),
    );
    expect(
      card.queryByRole('option', { name: 'Opus' }),
    ).not.toBeInTheDocument();
  });

  it('keeps agent and model selections directly made', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          triggers: [listTrigger()],
          nodes: [
            {
              id: 'n1',
              type: 'agent',
              name: 'Review',
              agent: 'codex',
              model: 'sonnet',
              prompt: '',
            },
          ],
        }),
      }),
      agents: [agentInfo(), agentInfo({ id: 'codex', name: 'Codex' })],
    });
    await pickTrigger();
    const card = within(
      screen.getByRole('region', { name: '트리거 새 메시지' }),
    );

    await userEvent.selectOptions(
      card.getByRole('combobox', { name: '목록 출처' }),
      '에이전트',
    );
    const agent = card.getByRole('radio', { name: 'Codex' });
    expect(agent).not.toBeChecked();
    await userEvent.click(agent);
    const model = card.getByRole('combobox', { name: '모델' });
    expect(model).toHaveValue('');
    await userEvent.selectOptions(model, 'sonnet');
    await userEvent.type(
      card.getByRole('textbox', { name: '프롬프트' }),
      'Find open PRs',
    );

    await lastChecked(requests, (definition) =>
      expect(definition.triggers[0]).toEqual({
        id: 't4',
        name: '새 메시지',
        on: 'list',
        from: {
          agent: { agent: 'codex', model: 'sonnet', prompt: 'Find open PRs' },
        },
        input: 'item.text',
      }),
    );
  });

  it('shows list connection issues in the input field', async () => {
    await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          input: {
            type: 'object',
            properties: { pr: { type: 'string' } },
            required: ['pr'],
          },
          triggers: [
            { id: 'daily', on: 'list', from: { values: [] }, inputs: {} },
          ],
        }),
      }),
      check: () => ({
        errors: [
          {
            code: 'fixed-items',
            path: ['from', 'values'],
            message: 'The fixed list is empty. Add at least one value.',
            trigger: 'daily',
          },
        ],
        warnings: [
          {
            path: ['inputs', 'pr'],
            code: 'trigger-input-missing',
            params: { field: 'pr' },
            message: 'Missing required workflow input property: pr',
            trigger: 'daily',
          },
        ],
      }),
    });
    await pickTrigger();
    const card = within(
      screen.getByRole('region', { name: '트리거 목록 선택' }),
    );

    await waitFor(() =>
      expect(
        card.getByRole('textbox', { name: '목록 항목' }),
      ).toHaveAccessibleDescription(
        expect.stringContaining('항목을 하나 이상 추가하세요.'),
      ),
    );
    expect(
      card.getByRole('textbox', { name: 'pr (필수)' }),
    ).toHaveAccessibleDescription(
      expect.stringContaining('워크플로의 필수 입력 “pr”에 값을 연결하세요.'),
    );
  });

  it("shows trigger issues in the trigger's input field and navigates to the trigger block on validation result click", async () => {
    await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          triggers: [
            { id: 'manual', on: 'manual' },
            { id: 'daily', on: 'cron', cron: '99 * * * *' },
          ],
        }),
      }),
      check: () => ({
        errors: [
          {
            code: 'cron',
            path: ['cron'],
            message:
              'Invalid cron expression (99 * * * *): minute must be 0-59',
            trigger: 'daily',
          },
        ],
      }),
    });
    await pickNode('Review');

    // Triggers reference the name of the start method instead of an ID. Clicking opens the settings for that
    // trigger.
    await userEvent.click(
      await screen.findByRole('button', {
        name: '오류, 트리거 Cron: 올바른 Cron 표현식을 입력하세요.',
      }),
    );

    expect(
      within(panel()).getByRole('heading', { level: 2, name: '트리거' }),
    ).toBeInTheDocument();
    const card = screen.getByRole('region', { name: '트리거 Cron' });
    await waitFor(() => expect(card).toHaveFocus());
    expect(
      within(card).getByRole('textbox', { name: 'cron 표현식' }),
    ).toHaveAccessibleDescription(
      expect.stringContaining('올바른 Cron 표현식을 입력하세요.'),
    );
  });

  it('accepts cron values according to input properties and edits arrays as individual rows', async () => {
    const requests = await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          input: {
            type: 'object',
            properties: {
              tags: { type: 'array', items: { type: 'string' } },
              priority: { type: 'integer' },
            },
          },
          triggers: [{ id: 'daily', on: 'cron', cron: '0 9 * * 1-5' }],
        }),
      }),
    });
    await pickTrigger();
    const card = within(screen.getByRole('region', { name: '트리거 Cron' }));
    await userEvent.click(card.getByRole('button', { name: 'tags 항목 추가' }));
    await userEvent.keyboard('Weekly');
    await userEvent.type(card.getByRole('textbox', { name: 'priority' }), '3');
    await userEvent.click(card.getByRole('button', { name: 'JSON으로 편집' }));
    const json = card.getByRole('textbox', { name: '워크플로 입력값' });
    expect(json).toHaveValue(
      JSON.stringify({ tags: ['Weekly'], priority: 3 }, null, 2),
    );
    await userEvent.clear(json);
    await userEvent.type(json, '{{');
    const fields = card.getByRole('button', { name: '속성별로 편집' });
    expect(fields).toBeDisabled();
    await userEvent.clear(json);
    await userEvent.paste('{"tags":["Weekly"],"priority":3}');
    await userEvent.click(fields);
    expect(card.getByRole('textbox', { name: 'priority' })).toHaveValue('3');
    await userEvent.selectOptions(
      card.getByRole('combobox', { name: '실행 주기' }),
      '매시간 정각',
    );
    const checked = await lastChecked(requests, {
      triggers: [
        {
          id: 'daily',
          on: 'cron',
          cron: '0 * * * *',
          input: { value: { tags: ['Weekly'], priority: 3 } },
        },
      ],
    });
    expect(checked.triggers[0]?.input).toEqual({
      value: { tags: ['Weekly'], priority: 3 },
    });
  });

  it("shows fixed input for periodic triggers when it doesn't match the input schema in the skip input field", async () => {
    const message =
      'Scheduled tasks cannot start because the fixed input does not match the workflow input schema: /pr must be string';
    await editing({
      detail: workflowDetail({
        definition: workflowDefinition({
          input: { type: 'object', properties: { pr: { type: 'string' } } },
          triggers: [
            {
              id: 'daily',
              on: 'cron',
              cron: '0 9 * * *',
              input: { value: { pr: 3 } },
            },
          ],
        }),
      }),
      check: () => ({
        errors: [
          {
            code: 'cron-input',
            path: ['input'],
            params: { detail: '/pr must be string' },
            message,
            trigger: 'daily',
          },
        ],
      }),
    });

    await pickTrigger();
    const card = screen.getByRole('region', { name: '트리거 Cron' });
    await waitFor(() =>
      expect(
        within(card).getByRole('textbox', { name: '워크플로 입력값' }),
      ).toHaveAccessibleDescription(expect.stringContaining('/pr must be')),
    );
  });

  it('writes input schema as JSON Schema and shows error for invalid JSON', async () => {
    const requests = await editing();
    await pickBlock();
    await userEvent.click(
      within(panel()).getByRole('radio', { name: 'JSON 객체' }),
    );
    const editor = within(
      await screen.findByRole(
        'dialog',
        { name: '입력 스키마 구조 편집' },
        { timeout: 5000 },
      ),
    );
    await userEvent.click(
      editor.getByRole('button', { name: 'JSON으로 편집' }),
    );
    const input = editor.getByRole('textbox', { name: '입력 스키마 JSON' });

    await userEvent.clear(input);
    await userEvent.paste('{"type": "object"');
    expect(input).toHaveAccessibleDescription(
      expect.stringContaining('JSON 형식이 올바르지 않습니다'),
    );

    await userEvent.paste('}');
    await userEvent.click(editor.getByRole('button', { name: '적용' }));
    await lastChecked(requests, { input: { type: 'object' } });
    expect(within(panel()).getByText('입력 예시')).toBeInTheDocument();
    expect(
      within(panel()).queryByRole('button', { name: 'JSON으로 편집' }),
    ).not.toBeInTheDocument();
  });

  it('shows warning for missing triggers and input schema issues, then selects start block and navigates to its input field', async () => {
    await editing({
      detail: workflowDetail({
        definition: workflowDefinition({ triggers: [] }),
      }),
      check: () => ({
        errors: [
          {
            path: ['input'],
            code: 'schema-invalid',
            params: { detail: 'Invalid type.' },
            message: 'input: Invalid JSON Schema (Invalid type.).',
          },
        ],
        warnings: [
          {
            code: 'no-trigger',
            path: ['triggers'],
            message: 'Add a trigger before creating tasks.',
          },
        ],
      }),
    });
    const block = screen.getByRole('button', {
      name: '시작 블록, 트리거 0개',
    });
    await waitFor(() => expect(block).toHaveAttribute('data-mark', 'error'));

    await userEvent.click(
      screen.getByRole('button', {
        name: '경고, 워크플로: 작업을 만들려면 트리거를 추가하세요.',
      }),
    );
    const list = within(panel()).getByRole('heading', {
      level: 3,
      name: '트리거 목록',
    });
    await waitFor(() => expect(list).toHaveFocus());
    expect(panel()).toHaveTextContent('작업을 생성하려면 트리거를 추가하세요.');

    await pickNode('Review');
    await userEvent.click(
      screen.getByRole('button', {
        name: '오류, 워크플로: JSON 스키마가 올바르지 않습니다. (Invalid type.)',
      }),
    );
    await waitFor(() =>
      expect(
        within(panel()).getByRole('group', { name: '입력 스키마' }),
      ).toContainElement(document.activeElement as HTMLElement),
    );
  });
});

describe('WorkflowEditorScreen: graph', () => {
  it('returns node settings panel and highlights faulty node', async () => {
    stubFlowDom();
    setup({
      id: 'pr-review',
      check: () => ({
        errors: [
          {
            code: 'unknown-agent',
            path: ['agent'],
            params: { agent: 'gpt' },
            message: 'Agent unavailable: gpt',
            node: 'n1',
          },
        ],
      }),
    });
    await waitForGraph(3);

    const node = await screen.findByRole('group', {
      name: '에이전트 노드 Review, 오류 있음',
    });
    node.focus();
    fireEvent.click(node);

    expect(
      within(panel()).getByRole('heading', { level: 2, name: 'Review' }),
    ).toBeInTheDocument();
  });

  it('keeps added node to the right of the rightmost node and assigns position to other nodes', async () => {
    stubFlowDom();
    const requests = setup({ id: 'pr-review' });
    await waitForGraph(3);

    await addNode('에이전트');

    await lastChecked(requests, (definition) =>
      expect(definition.nodes.map((node) => node.ui)).toEqual([
        { x: 0, y: 0 },
        { x: NODE_WIDTH + COLUMN_GAP, y: 0 },
      ]),
    );
  });

  it('places selected node after its output and opens its settings panel', async () => {
    stubFlowDom();
    const requests = setup({ id: 'pr-review' });
    await waitForGraph(3);

    await userEvent.click(
      screen.getByRole('button', { name: 'Review 다음에 노드 추가' }),
    );
    await userEvent.click(
      await screen.findByRole('option', { name: '메시지 전송' }),
    );

    const added = await lastChecked(requests, (definition) =>
      expect(definition.nodes).toHaveLength(2),
    );
    const nodeId = added.nodes[1]!.id;
    expect(nodeId).toMatch(NODE_ID.plugin);
    expect(added.edges).toEqual([{ from: 'n1', to: nodeId }]);
    expect(added.nodes[1]).toMatchObject({
      name: '메시지 전송',
      use: 'telegram/send-message',
      ui: { x: NODE_WIDTH + COLUMN_GAP, y: 0 },
    });
    expect(
      within(panel()).getByRole('heading', { level: 2, name: '메시지 전송' }),
    ).toBeInTheDocument();
  });

  it('keeps remaining nodes in current positions when node is removed from settings', async () => {
    stubFlowDom();
    const requests = setup({
      id: 'pr-review',
      detail: workflowDetail({
        definition: workflowDefinition({
          start: 'dev',
          nodes: [
            {
              id: 'dev',
              type: 'agent',
              name: 'Development',
              agent: 'claude',
              model: 'sonnet',
              prompt: '',
            },
            {
              id: 'review',
              type: 'agent',
              name: 'Review',
              agent: 'claude',
              model: 'sonnet',
              prompt: '',
            },
            {
              id: 'fix',
              type: 'agent',
              name: '반영',
              agent: 'claude',
              model: 'sonnet',
              prompt: '',
            },
          ],
          edges: [
            { from: 'dev', to: 'review' },
            { from: 'review', to: 'fix' },
          ],
        }),
      }),
    });
    await waitForGraph(5);
    const review = screen.getByRole('group', { name: '에이전트 노드 Review' });
    review.focus();
    fireEvent.click(review);

    await userEvent.click(
      within(panel()).getByRole('button', { name: '노드 삭제' }),
    );

    await lastChecked(requests, (definition) =>
      expect(definition.nodes.map((node) => [node.id, node.ui])).toEqual([
        ['dev', { x: 0, y: 0 }],
        ['fix', { x: (NODE_WIDTH + COLUMN_GAP) * 2, y: 0 }],
      ]),
    );
  });
});
