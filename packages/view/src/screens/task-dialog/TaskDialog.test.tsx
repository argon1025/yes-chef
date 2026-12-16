import type { QueryClient } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  RunRecord,
  TaskDetail,
  TaskEvent,
  WorkflowDetail,
} from '@yes-chef/core/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLayoutApis } from '../../a2ui/test-dom';
import { ASK_MESSAGES } from '../../a2ui/test-messages';
import { queryKeys } from '../../api/keys';
import { applyStreamEvent } from '../../api/sync';
import { createQueryClient } from '../../api/query-client';
import { json, stubFetch, type FakeRequest } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentRun,
  pluginList,
  pollingRun,
  profileList,
  reviewDefinition,
  task,
  taskDetail,
  taskEvent,
  workflowDefinition,
} from '../../test/records';
import { TaskDialog } from './TaskDialog';

const WORKFLOW: WorkflowDetail = {
  id: 'pr-review',
  definition: {
    version: 1,
    name: 'PR review',
    triggers: [],
    start: 'n1',
    nodes: [],
    edges: [],
  },
  errors: [],
  warnings: [],
};

const r1 = { run: 'r1', node: 'n1', session: 'abcdef1234567890' };

const START = taskEvent(
  1,
  { kind: 'node-start', type: 'agent', name: 'Review' },
  {
    run: 'r1',
    node: 'n1',
  },
);
const PROMPT = taskEvent(
  2,
  {
    kind: 'prompt',
    text: '워크플로 PR review의 Review 노드입니다.\n입력: PR 123',
  },
  r1,
);

let client: QueryClient;
let requests: FakeRequest[];

function setup({
  detail = taskDetail({
    status: 'action-required',
    reason: 'question',
    current: agentRun({ session: r1.session }),
  }),
  events = [START, PROMPT],
  handlers = {},
}: {
  detail?: TaskDetail;
  events?: TaskEvent[];
  handlers?: Parameters<typeof stubFetch>[0];
} = {}) {
  requests = stubFetch({
    'GET /api/tasks/t1': detail,
    'GET /api/tasks/t1/events': events,
    'GET /api/workflows/pr-review': WORKFLOW,
    ...handlers,
  });
  const onClose = vi.fn();
  renderWithClient(<TaskDialog taskId="t1" onClose={onClose} />, client);
  return { onClose };
}

const posted = (path: string) =>
  requests.filter(
    (request) => request.method === 'POST' && request.url === path,
  );

/** List of records for the selected step */
const log = () => screen.findByRole('log', { name: '대화와 진행 기록' });
const chooseStep = async (name: RegExp) =>
  userEvent.click(
    await within(
      await screen.findByRole('navigation', { name: '실행 단계' }),
    ).findByRole('button', { name }),
  );

function completed(patch: Partial<RunRecord> = {}): RunRecord {
  return {
    ...agentRun(),
    status: 'done',
    endedAt: '2026-12-11T00:00:04.000Z',
    ...patch,
  };
}

beforeEach(() => {
  client = createQueryClient();
  stubLayoutApis();
});

describe('TaskDialog: head', () => {
  it('returns task title, status, workflow name, current node name and type', async () => {
    setup();

    const dialog = await screen.findByRole('dialog', { name: 'PR 123' });
    expect(
      within(dialog).getByText('사용자 응답 대기 · 질문'),
    ).toBeInTheDocument();
    expect(await within(dialog).findByText('PR review')).toBeInTheDocument();
    const node = within(dialog).getByRole('heading', {
      level: 3,
      name: 'Review',
    });
    expect(node.parentElement).toHaveTextContent('에이전트');
    expect(within(dialog).queryByRole('tab')).toBeNull();
  });

  it('keeps paused task showing reason', async () => {
    setup({
      detail: taskDetail({
        status: 'stopped',
        reason: 'error',
        error: {
          code: 'TURN_FAILED',
          message: 'The agent could not finish. Usage limit',
          params: { detail: 'Usage limit' },
        },
        current: agentRun(),
      }),
    });

    const label = await screen.findByText('사유');
    expect(label.parentElement).toHaveAttribute('data-tone', 'red');
    const reason = label.nextElementSibling;
    expect(reason).toHaveTextContent('요청에 실패했습니다. (Usage limit)');
  });

  it('keeps no task showing error and close button', async () => {
    const { onClose } = setup({
      handlers: {
        'GET /api/tasks/t1': json(
          {
            error: {
              code: 'NOT_FOUND',
              reason: 'TEST_ERROR',
              message: '작업 t1이 없습니다.',
            },
          },
          404,
        ),
      },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '작업 t1이 없습니다.',
    );
    const closes = screen.getAllByRole('button', { name: '닫기' });
    await userEvent.click(closes.at(-1)!);
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps withdrawn content and shows as no task when workflow and task are deleted while open', async () => {
    let deleted = false;
    const { onClose } = setup({
      handlers: {
        'GET /api/tasks/t1': () =>
          deleted
            ? json(
                {
                  error: {
                    code: 'NOT_FOUND',
                    reason: 'TEST_ERROR',
                    message: '작업 t1이 없습니다.',
                  },
                },
                404,
              )
            : taskDetail({
                status: 'stopped',
                reason: 'error',
                current: agentRun(),
              }),
      },
    });
    await screen.findByRole('dialog', { name: 'PR 123' });
    expect(
      screen.getByRole('button', { name: '노드 재실행' }),
    ).toBeInTheDocument();

    // The workflow engine only notifies `workflows` when a workflow is deleted
    deleted = true;
    act(() => applyStreamEvent(client, { type: 'workflows' }));

    const dialog = await screen.findByRole('dialog', { name: '작업 대화' });
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      '작업 t1이 없습니다.',
    );
    expect(
      within(dialog).queryByRole('button', { name: '노드 재실행' }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(dialog).getAllByRole('button', { name: '닫기' }).at(-1)!,
    );
    expect(onClose).toHaveBeenCalled();
  });
});

describe('TaskDialog: record', () => {
  it('returns step selection reading one execution at a time reusing session without ID', async () => {
    setup({
      events: [
        START,
        PROMPT,
        taskEvent(
          3,
          {
            kind: 'node-start',
            type: 'agent',
            name: 'Report',
            sessionMode: 'continue',
          },
          {
            run: 'r2',
            node: 'n2',
          },
        ),
        taskEvent(
          4,
          { kind: 'text', parts: [{ type: 'text', text: 'Write report' }] },
          {
            run: 'r2',
          },
        ),
      ],
    });

    await screen.findByText('에이전트에게 보낸 메시지');
    expect(screen.queryByText('Write report')).toBeNull();
    expect(screen.queryByText(/abcdef12/)).toBeNull();
    await chooseStep(/^Report/);
    expect(
      screen.getByRole('heading', { level: 3, name: 'Report' }),
    ).toBeInTheDocument();
    expect(screen.getByText('세션 재사용')).toBeInTheDocument();
    expect(await log()).toHaveTextContent('Write report');
    expect(screen.queryByText('에이전트에게 보낸 메시지')).toBeNull();
  });

  it('keeps agent message as collapsed then expanded', async () => {
    setup();

    const summary = await screen.findByText('에이전트에게 보낸 메시지');
    const details = summary.closest('details')!;
    expect(details).not.toHaveAttribute('open');

    await userEvent.click(summary);

    expect(details).toHaveAttribute('open');
    expect(details).toHaveTextContent('입력: PR 123');
  });

  it('keeps status record showing status and reason name in reason color, and left text beside it', async () => {
    setup({
      events: [
        START,
        taskEvent(
          2,
          {
            kind: 'status',
            status: 'stopped',
            reason: 'error',
            error: { code: 'EXTERNAL', message: 'Usage limit' },
          },
          r1,
        ),
      ],
    });

    const list = await log();
    expect(await within(list).findByText('중단 · 실행 오류')).toHaveAttribute(
      'data-tone',
      'red',
    );
    expect(within(list).getByText('Usage limit')).toBeInTheDocument();
  });

  it('keeps user message showing if display exists', async () => {
    setup({
      events: [
        START,
        taskEvent(
          2,
          { kind: 'user', text: '{"version":"1.0"}', display: '승인' },
          r1,
        ),
        taskEvent(3, { kind: 'user', text: 'Plain text' }, r1),
      ],
    });

    const list = await log();
    expect(await within(list).findByText('승인')).toBeInTheDocument();
    expect(within(list).getByText('Plain text')).toBeInTheDocument();
    expect(
      within(list).queryByText('{"version":"1.0"}'),
    ).not.toBeInTheDocument();
  });

  it('returns agent text in Markdown and links in new window', async () => {
    setup({
      events: [
        START,
        taskEvent(
          2,
          {
            kind: 'text',
            parts: [
              { type: 'text', text: '**끝** [PR](https://example.com/pr/1)' },
            ],
          },
          r1,
        ),
      ],
    });

    expect(await screen.findByText('끝')).toContainHTML('<strong>끝</strong>');
    const link = screen.getByRole('link', { name: 'PR' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
  });

  it('keeps unrendered A2UI block as collapsed notification with original text', async () => {
    setup({
      events: [
        START,
        taskEvent(
          2,
          {
            kind: 'text',
            parts: [
              {
                type: 'a2ui-error',
                raw: '<a2ui>root = Nope()</a2ui>',
                error: 'Nope is missing',
              },
            ],
          },
          r1,
        ),
      ],
    });

    const summary = await screen.findByText('화면을 표시할 수 없습니다');
    const details = summary.closest('details')!;
    expect(details).not.toHaveAttribute('open');
    expect(details).toHaveTextContent('Nope is missing');
    expect(details).toHaveTextContent('<a2ui>root = Nope()</a2ui>');
  });

  it('keeps tool usage as a single line and expands input on click', async () => {
    setup({
      events: [
        START,
        taskEvent(
          2,
          {
            kind: 'tool',
            name: 'Bash',
            input: { command: 'pnpm test' },
            startsSubagent: false,
          },
          r1,
        ),
      ],
    });

    const name = await screen.findByText('Bash');
    const details = name.closest('details')!;
    expect(details).toHaveTextContent('pnpm test');
    await userEvent.click(name);
    expect(details).toHaveAttribute('open');
    expect(details.querySelector('pre')).toHaveTextContent(
      '"command": "pnpm test"',
    );
  });

  it('keeps subagent progress as a single line and updates it when new state arrives', async () => {
    const snapshot = {
      id: 'a1',
      parentId: null,
      title: 'Code review',
      kind: 'general-purpose',
      model: null,
      tokens: null,
      toolUses: null,
      durationMs: null,
    };
    setup({
      events: [
        START,
        taskEvent(
          2,
          { kind: 'subagent', agent: { ...snapshot, status: 'running' } },
          r1,
        ),
      ],
    });
    const line = (await screen.findByText('Code review')).closest('li')!;
    expect(line).toHaveTextContent('실행 중');

    act(() =>
      client.setQueryData<TaskEvent[]>(
        queryKeys.tasks.events('t1'),
        (events) => [
          ...events!,
          taskEvent(
            3,
            {
              kind: 'subagent',
              agent: {
                ...snapshot,
                status: 'done',
                toolUses: 4,
                durationMs: 12_000,
              },
            },
            r1,
          ),
        ],
      ),
    );

    await waitFor(() => expect(line).toHaveTextContent('완료'));
    expect(screen.getAllByText('Code review')).toHaveLength(1);
    expect(line).toHaveTextContent('도구 호출 4회');
    expect(line).toHaveTextContent('12초');
  });

  it('returns node icon, node name, selected plugin profile name, input, and success', async () => {
    setup({
      detail: taskDetail({
        status: 'running',
        current: agentRun({ type: 'plugin', nodeName: 'Report' }),
      }),
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'plugin', name: 'Report' },
          { run: 'r1' },
        ),
        taskEvent(
          2,
          {
            kind: 'plugin-start',
            use: 'telegram/send-message',
            input: { chatId: '1234', text: 'Review 끝' },
            profile: 'p-2',
          },
          { run: 'r1' },
        ),
        taskEvent(3, { kind: 'plugin-end', ok: true }, { run: 'r1' }),
      ],
      handlers: {
        'GET /api/plugins': pluginList(),
        'GET /api/profiles': profileList(),
      },
    });

    const line = (await screen.findByText(/메시지 전송 실행/)).closest(
      'details',
    )!;
    expect(line).toHaveTextContent('플러그인 설정 프로필 Team bot');
    expect(line.querySelector('img')).toHaveAttribute(
      'src',
      '/api/plugins/telegram/icon?node=send-message',
    );
    const input = within(line).getByText('입력').closest('details')!;
    expect(input).toHaveTextContent('"chatId": "1234"');
    expect(screen.getByText('플러그인 실행 성공')).toBeInTheDocument();
    // The type of the current node is also a plugin
    const node = screen.getByRole('heading', { name: 'Report' });
    expect(node.parentElement).toHaveTextContent('Report플러그인');
  });

  it('keeps node value and plugin profile ID when plugin or profile is not found', async () => {
    setup({
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'plugin', name: '이슈' },
          { run: 'r1' },
        ),
        taskEvent(
          2,
          {
            kind: 'plugin-start',
            use: 'jira/create-issue',
            input: {},
            profile: 'p-9',
          },
          { run: 'r1' },
        ),
      ],
    });

    const line = (await screen.findByText(/jira\/create-issue 실행/)).closest(
      'details',
    )!;
    expect(line).toHaveTextContent('플러그인 설정 프로필 p-9');
  });

  it('keeps plugin node in confirmation interval and polling state as a single line', async () => {
    setup({
      detail: taskDetail({
        status: 'running',
        current: pollingRun({
          nodeName: '묻기',
          state: { chatId: '42', messageId: 900 },
        }),
      }),
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'plugin', name: '묻기' },
          { run: 'r1' },
        ),
        taskEvent(
          2,
          {
            kind: 'plugin-wait',
            state: { chatId: '42', messageId: 900 },
            intervalSeconds: 2,
          },
          { run: 'r1' },
        ),
      ],
    });

    const line = (await screen.findByText('응답 확인 시작 · 2초 간격')).closest(
      'li',
    )!;
    const state = within(line).getByText('폴링 상태').closest('details')!;
    expect(state).toHaveTextContent('"messageId": 900');
    expect(
      screen.getByRole('button', { name: '작업 일시정지' }),
    ).toHaveAccessibleDescription(/응답 확인을 멈추고/);
    expect(
      screen.getByRole('button', { name: '묻기 실행 중' }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: '작업 일시정지' }),
    );
    const confirm = screen.getByRole('dialog', {
      name: '‘묻기’ 단계에서 작업을 일시정지할까요?',
    });
    expect(
      within(confirm).getByRole('button', { name: '작업 일시정지' }),
    ).toBeInTheDocument();
  });

  it('returns error when plugin node fails', async () => {
    setup({
      detail: taskDetail({
        status: 'stopped',
        reason: 'error',
        current: agentRun({ type: 'plugin' }),
      }),
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'plugin', name: 'Report' },
          { run: 'r1' },
        ),
        taskEvent(
          2,
          {
            kind: 'plugin-end',
            ok: false,
            error: { code: 'EXTERNAL', message: 'Invalid bot token' },
          },
          { run: 'r1' },
        ),
      ],
    });

    const line = (await screen.findByText('플러그인 실행 실패')).closest('li')!;
    expect(line).toHaveTextContent('Invalid bot token');
  });

  it('keeps updated title when task title is changed', async () => {
    setup({
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'plugin', name: '제목' },
          { run: 'r1' },
        ),
        taskEvent(
          2,
          {
            kind: 'title',
            title: 'PR 123 task',
            previous: 'PR review 2026-12-13 15:52',
          },
          { run: 'r1' },
        ),
      ],
    });

    const line = (
      await screen.findByText('작업 제목 변경 · PR 123 task')
    ).closest('li')!;
    expect(line).not.toHaveTextContent('2026-12-13 15:52');
  });

  it('shows source and item count for bulk actions on selected list', async () => {
    const source = {
      id: 't4',
      on: 'manual' as const,
      selection: { mode: 'batch' as const, ids: ['m-1', 'm-2'] },
    };
    setup({
      detail: taskDetail({ trigger: source, current: null }),
      events: [taskEvent(1, { kind: 'task-created', trigger: source })],
    });
    expect(
      await screen.findByText('작업 생성 · 목록 선택 · 2건 일괄'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /작업 입력.*목록 선택 · 2건 일괄/ }),
    ).toBeInTheDocument();
  });

  it('shows created from list selection trigger', async () => {
    setup({
      detail: taskDetail({
        trigger: {
          id: 't4',
          on: 'manual',
          selection: { mode: 'each', ids: ['m-1'] },
        },
        current: null,
      }),
      events: [
        taskEvent(1, {
          kind: 'task-created',
          trigger: {
            id: 't4',
            on: 'manual',
            selection: { mode: 'each', ids: ['m-1'] },
          },
        }),
      ],
    });

    expect(
      await screen.findByText('작업 생성 · 목록 선택'),
    ).toBeInTheDocument();
  });

  it('attaches new record to conversation', async () => {
    setup();
    await log();

    act(() =>
      client.setQueryData<TaskEvent[]>(
        queryKeys.tasks.events('t1'),
        (events) => [
          ...events!,
          taskEvent(
            3,
            { kind: 'text', parts: [{ type: 'text', text: 'New reply' }] },
            r1,
          ),
        ],
      ),
    );

    expect(await screen.findByText('New reply')).toBeInTheDocument();
  });
});

describe('shows message in TaskDialog', () => {
  it('sends on Enter but not on Shift+Enter or combined Korean Enter', async () => {
    setup({
      handlers: { 'POST /api/tasks/t1/message': task({ status: 'running' }) },
    });
    const box = await screen.findByRole('textbox', { name: '메시지' });

    await userEvent.type(box, 'First line{Shift>}{Enter}{/Shift}Second line');
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(posted('/api/tasks/t1/message')).toHaveLength(0);

    await userEvent.keyboard('{Enter}');

    await waitFor(() =>
      expect(posted('/api/tasks/t1/message')[0]?.body).toEqual({
        text: 'First line\nSecond line',
      }),
    );
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('displays reason when send fails and retains written text', async () => {
    setup({
      handlers: {
        'POST /api/tasks/t1/message': json(
          {
            error: {
              code: 'CONFLICT',
              reason: 'TEST_ERROR',
              message: 'Cannot send right now.',
            },
          },
          409,
        ),
      },
    });
    const box = await screen.findByRole('textbox', { name: '메시지' });

    await userEvent.type(box, 'Please fix it');
    await userEvent.click(screen.getByRole('button', { name: '보내기' }));

    expect(
      await screen.findByText('Cannot send right now.'),
    ).toBeInTheDocument();
    expect(box).toHaveValue('Please fix it');
  });

  it('shows reason why message cannot be sent in plugin node', async () => {
    setup({
      detail: taskDetail({
        status: 'running',
        current: agentRun({ type: 'plugin', nodeName: 'Report' }),
      }),
      events: [],
    });

    expect(
      await screen.findByText('플러그인 노드에는 메시지를 보낼 수 없습니다.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('textbox', { name: '메시지' }),
    ).not.toBeInTheDocument();
  });

  const SURFACE = taskEvent(
    3,
    {
      kind: 'text',
      parts: [
        {
          type: 'a2ui',
          surfaceId: 'main',
          messages: ASK_MESSAGES,
          hasAction: true,
        },
      ],
    },
    r1,
  );

  // The Timeline delays loading A2uiView in the first A2UI response. It is assumed that no other test loads
  // earlier. In full parallel execution, a button test took longer than 5 seconds. however, when run independently
  // or with four workers, it passed within the same time limit.
  const approvalButton = () =>
    screen.findByRole('button', { name: 'Approve' }, { timeout: 5000 });

  it('sends action as message when A2UI button is pressed', async () => {
    setup({
      events: [START, PROMPT, SURFACE],
      handlers: { 'POST /api/tasks/t1/message': task({ status: 'running' }) },
    });

    await userEvent.click(await approvalButton());

    await waitFor(() =>
      expect(posted('/api/tasks/t1/message')).toHaveLength(1),
    );
    const body = posted('/api/tasks/t1/message')[0]!.body as {
      text: string;
      display: string;
    };
    expect(body.display).toBe('Approve');
    expect(JSON.parse(body.text)).toMatchObject({
      version: '1.0',
      action: {
        name: 'approve',
        surfaceId: 'main',
        sourceComponentId: 'approveBtn',
        context: { step: 'plan' },
      },
    });
  });

  it("keeps last turn's A2UI screen visible but unclickable", async () => {
    setup({
      events: [
        START,
        PROMPT,
        SURFACE,
        taskEvent(4, { kind: 'user', text: 'I will wait.' }, r1),
      ],
    });

    const button = await approvalButton();
    expect(button.closest('[inert]')).not.toBeNull();
  });

  it('keeps interactive surfaces expanded when chat and output overlap during completion review', async () => {
    setup({
      detail: {
        ...taskDetail({
          status: 'action-required',
          reason: 'review',
          current: agentRun({ session: r1.session, done: true }),
        }),
        runs: [completed({ result: 'Review complete' })],
      },
      events: [
        START,
        PROMPT,
        SURFACE,
        taskEvent(
          4,
          { kind: 'text', parts: [{ type: 'text', text: 'Review complete' }] },
          r1,
        ),
        taskEvent(5, { kind: 'node-end', status: 'done' }, r1),
      ],
    });

    const button = await approvalButton();
    expect(button).toBeVisible();
    expect(button.closest('[inert]')).toBeNull();
    expect(screen.queryByText('대화 및 도구 사용 보기')).toBeNull();
  });

  it('keeps screen locked until response is recorded', async () => {
    setup({
      events: [START, PROMPT, SURFACE],
      handlers: {
        'POST /api/tasks/t1/message': task({
          status: 'running',
          current: agentRun({ session: r1.session }),
        }),
      },
    });
    const button = await approvalButton();
    expect(button).not.toHaveAttribute('inert');

    await userEvent.click(button);

    await waitFor(() =>
      expect(posted('/api/tasks/t1/message')).toHaveLength(1),
    );
    await waitFor(() => expect(button).toHaveAttribute('inert'));
  });

  it('enables retry on failed response and displays rationale', async () => {
    setup({
      events: [START, PROMPT, SURFACE],
      handlers: {
        'POST /api/tasks/t1/message': json(
          {
            error: {
              code: 'CONFLICT',
              reason: 'TEST_ERROR',
              message: 'Cannot send right now.',
            },
          },
          409,
        ),
      },
    });
    const button = await approvalButton();

    await userEvent.click(button);

    expect(
      await screen.findByText('Cannot send right now.'),
    ).toBeInTheDocument();
    expect(button).not.toHaveAttribute('inert');
  });
});

describe('returns approval in TaskDialog', () => {
  it('displays codex-selective questions and allows explicit skip for no direct input', async () => {
    const approval = {
      id: 'q1',
      tool: 'requestUserInput',
      questions: [
        {
          header: '형식',
          question: 'Save in which format?',
          options: [{ label: 'JSON', description: 'Data' }],
          allowCustom: false,
        },
      ],
    };
    setup({
      detail: taskDetail({
        status: 'action-required',
        reason: 'approval',
        current: agentRun({ approval }),
      }),
      events: [
        START,
        taskEvent(2, { kind: 'approval-request', ...approval }, r1),
      ],
      handlers: { 'POST /api/tasks/t1/approval': task({ status: 'running' }) },
    });
    const card = within(
      await screen.findByRole('region', { name: '에이전트 질문' }),
    );
    expect(card.getByRole('radio', { name: 'JSON' })).not.toBeChecked();
    expect(card.queryByRole('textbox')).not.toBeInTheDocument();
    await userEvent.click(card.getByRole('button', { name: '건너뛰기' }));
    await waitFor(() =>
      expect(posted('/api/tasks/t1/approval')[0]?.body).toEqual({
        id: 'q1',
        allow: false,
      }),
    );
  });
  it('shows tools and input when awaiting approval and allows approval or rejection', async () => {
    setup({
      detail: taskDetail({
        status: 'action-required',
        reason: 'approval',
        current: agentRun({
          approval: {
            id: 'p1',
            tool: 'Bash',
            input: { command: 'rm -rf dist' },
          },
        }),
      }),
      events: [
        START,
        taskEvent(
          2,
          {
            kind: 'approval-request',
            id: 'p1',
            tool: 'Bash',
            input: { command: 'rm -rf dist' },
          },
          r1,
        ),
      ],
      handlers: { 'POST /api/tasks/t1/approval': task({ status: 'running' }) },
    });

    const card = await screen.findByRole('region', { name: '도구 사용 승인' });
    expect(card).toHaveTextContent('Bash');
    expect(card).toHaveTextContent('"command": "rm -rf dist"');

    await userEvent.click(within(card).getByRole('button', { name: '거절' }));

    await waitFor(() =>
      expect(posted('/api/tasks/t1/approval')[0]?.body).toEqual({
        id: 'p1',
        allow: false,
      }),
    );
  });
});

describe('returns task control in TaskDialog', () => {
  it.each([
    [reviewDefinition(), '다음 단계 · Is it mine'],
    [workflowDefinition(), '마지막 단계입니다. 작업을 완료합니다.'],
  ] as const)(
    'shows target for confirmation or completion based on current definition (%s)',
    async (definition, hint) => {
      setup({
        detail: taskDetail({
          status: 'action-required',
          reason: 'review',
          current: agentRun({ done: true }),
        }),
        handlers: {
          'GET /api/workflows/pr-review': { ...WORKFLOW, definition },
        },
      });
      const proceed = await screen.findByRole('button', {
        name: '확인 후 진행',
      });
      await waitFor(() => expect(proceed).toHaveAccessibleDescription(hint));
    },
  );

  it('notifies on node reexecution, does not request on cancel, requests once on confirmation', async () => {
    setup({
      handlers: {
        'GET /api/workflows/pr-review': {
          ...WORKFLOW,
          definition: workflowDefinition(),
        },
        'POST /api/tasks/t1/rerun': task({ current: agentRun({ run: 'r2' }) }),
      },
    });
    const restart = await screen.findByRole('button', { name: '노드 재실행' });
    await userEvent.click(restart);
    const confirm = screen.getByRole('dialog', { name: /Review.*다시 실행/ });
    expect(
      await within(confirm).findByText(/새 세션에서 시작/),
    ).toBeInTheDocument();
    expect(confirm).toHaveTextContent('앞 단계와 기존 기록은 유지');
    expect(confirm).toHaveTextContent('외부 요청');
    await userEvent.keyboard('{Escape}');
    expect(confirm).not.toBeInTheDocument();
    expect(restart).toHaveFocus();
    expect(posted('/api/tasks/t1/rerun')).toHaveLength(0);
    await userEvent.click(restart);
    const dialog = screen.getByRole('dialog', { name: /Review.*다시 실행/ });
    await userEvent.click(
      within(dialog).getByRole('button', { name: '노드 재실행' }),
    );
    await waitFor(() => expect(posted('/api/tasks/t1/rerun')).toHaveLength(1));
    expect(posted('/api/tasks/t1/close')).toHaveLength(0);
  });

  it('resumes a paused task and returns the first node name of the workflow', async () => {
    setup({
      detail: taskDetail({ status: 'stopped', reason: 'error', current: null }),
      events: [],
      handlers: {
        'GET /api/workflows/pr-review': {
          ...WORKFLOW,
          definition: workflowDefinition(),
        },
      },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: '노드 재실행' }),
    );
    expect(
      await screen.findByRole('dialog', { name: /Review.*다시 실행/ }),
    ).toBeInTheDocument();
    expect(posted('/api/tasks/t1/rerun')).toHaveLength(0);
  });

  it('when run changes during confirmation, closes the previous node confirmation and does not request again', async () => {
    setup();
    await userEvent.click(
      await screen.findByRole('button', { name: '노드 재실행' }),
    );
    expect(
      screen.getByRole('dialog', { name: /Review.*다시 실행/ }),
    ).toBeInTheDocument();
    act(() =>
      client.setQueryData(
        queryKeys.tasks.detail('t1'),
        taskDetail({
          status: 'action-required',
          reason: 'question',
          current: agentRun({ run: 'r2', node: 'n2', nodeName: 'Report' }),
        }),
      ),
    );
    await screen.findByRole('heading', { name: 'Report' });
    expect(screen.queryByRole('dialog', { name: /다시 실행/ })).toBeNull();
    expect(posted('/api/tasks/t1/rerun')).toHaveLength(0);
  });

  it('when no follow-up info is available, keeps the notice that resuming starts from the beginning and requests it', async () => {
    setup({
      detail: taskDetail({
        status: 'stopped',
        reason: 'interrupted',
        current: agentRun({ type: 'plugin' }),
      }),
      handlers: {
        'POST /api/tasks/t1/resume': task({ current: agentRun({ run: 'r2' }) }),
      },
    });
    const resume = await screen.findByRole('button', { name: '작업 재개' });
    expect(resume).toHaveAccessibleDescription(/처음부터 실행/);
    expect(screen.queryByRole('button', { name: '노드 재실행' })).toBeNull();
    await userEvent.click(resume);
    expect(posted('/api/tasks/t1/resume')).toHaveLength(0);
    const confirm = screen.getByRole('dialog', { name: /다시 실행/ });
    expect(confirm).toHaveTextContent('저장된 진행 정보가 없습니다');
    await userEvent.click(
      within(confirm).getByRole('button', { name: '처음부터 실행' }),
    );
    await waitFor(() => expect(posted('/api/tasks/t1/resume')).toHaveLength(1));
  });

  it('shows the pause note and resumes polling without sending a new request', async () => {
    setup({
      detail: taskDetail({
        status: 'stopped',
        reason: 'interrupted',
        current: pollingRun(),
      }),
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'plugin', name: 'Wait' },
          { run: 'r1' },
        ),
        taskEvent(2, { kind: 'status', status: 'running' }, { run: 'r1' }),
        taskEvent(3, { kind: 'human', action: 'interrupt' }, { run: 'r1' }),
        taskEvent(
          4,
          {
            kind: 'status',
            status: 'stopped',
            reason: 'interrupted',
            error: {
              code: 'INTERRUPTED_BY_USER',
              message: 'The user paused the task.',
            },
            statusMemo: 'Check schedule',
          },
          { run: 'r1' },
        ),
      ],
      handlers: {
        'POST /api/tasks/t1/resume': task({
          status: 'running',
          current: pollingRun(),
        }),
      },
    });
    const resume = await screen.findByRole('button', { name: '작업 재개' });
    expect(resume).toHaveAccessibleDescription(/응답만 확인/);
    const history = await log();
    await userEvent.click(
      await within(history).findByText('상태 변경 및 실행 기록 3건'),
    );
    expect(history).toHaveTextContent('사용자 동작: 작업 일시정지');
    expect(within(history).getByText('일시정지')).toBeVisible();
    expect(
      within(history).getByText(
        '사용자가 작업을 일시정지했습니다. (사유: Check schedule)',
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole('textbox', { name: '일시정지 메모 (선택)' }),
    ).toBeNull();
    await userEvent.click(resume);
    await waitFor(() => expect(posted('/api/tasks/t1/resume')).toHaveLength(1));
  });
  it('shows the correct action button based on state and requests the action when clicked', async () => {
    setup({
      detail: taskDetail({
        status: 'action-required',
        reason: 'review',
        current: agentRun({ done: true }),
      }),
      handlers: { 'POST /api/tasks/t1/proceed': task({ status: 'running' }) },
    });

    const actions = await screen.findByRole('group', { name: '작업 제어' });
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['확인 후 진행', '노드 재실행', '작업 종료']);

    await userEvent.click(
      within(actions).getByRole('button', { name: '확인 후 진행' }),
    );

    await waitFor(() =>
      expect(posted('/api/tasks/t1/proceed')).toHaveLength(1),
    );
  });

  it('pauses an agent only after confirmation and saves the note in one request', async () => {
    const current = agentRun({ session: 'session' });
    setup({
      detail: taskDetail({ status: 'running', current }),
      handlers: {
        'POST /api/tasks/t1/interrupt': task({
          status: 'stopped',
          reason: 'interrupted',
          statusMemo: 'Check schedule',
          error: {
            code: 'INTERRUPTED_BY_USER',
            message: 'The user paused the task.',
          },
          current,
        }),
      },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: '작업 일시정지' }),
    );
    const confirm = screen.getByRole('dialog', {
      name: /작업을 일시정지할까요/,
    });
    const note = within(confirm).getByRole('textbox', {
      name: '일시정지 메모 (선택)',
    });
    await userEvent.type(note, '  Check schedule  ');
    expect(posted('/api/tasks/t1/interrupt')).toHaveLength(0);
    await userEvent.click(
      within(confirm).getByRole('button', { name: '작업 일시정지' }),
    );
    expect(await screen.findByText('Check schedule')).toBeVisible();
    expect(screen.getByText('사유').nextElementSibling).toHaveTextContent(
      'Check schedule',
    );
    expect(screen.queryByText('사용자가 작업을 일시정지했습니다.')).toBeNull();
    expect(
      screen.queryByRole('textbox', { name: '일시정지 메모 (선택)' }),
    ).toBeNull();
    expect(requests.filter((r) => r.method === 'POST')).toEqual([
      {
        method: 'POST',
        url: '/api/tasks/t1/interrupt',
        body: { memo: 'Check schedule' },
      },
    ]);
  });

  it('discards a cancelled pause note and allows pausing without a note', async () => {
    const current = pollingRun();
    setup({
      detail: taskDetail({ status: 'running', current }),
      handlers: {
        'POST /api/tasks/t1/interrupt': task({
          status: 'stopped',
          reason: 'interrupted',
          current,
        }),
      },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: '작업 일시정지' }),
    );
    const pause = screen.getByRole('dialog', { name: /작업을 일시정지할까요/ });
    await userEvent.type(within(pause).getByRole('textbox'), 'Discard');
    await userEvent.click(within(pause).getByRole('button', { name: '취소' }));
    expect(posted('/api/tasks/t1/interrupt')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: '작업 종료' }));
    const close = screen.getByRole('dialog', { name: '작업을 종료할까요?' });
    expect(within(close).getByRole('textbox')).toHaveValue('');
    await userEvent.click(within(close).getByRole('button', { name: '취소' }));
    await userEvent.click(
      screen.getByRole('button', { name: '작업 일시정지' }),
    );
    const again = screen.getByRole('dialog', { name: /작업을 일시정지할까요/ });
    expect(within(again).getByRole('textbox')).toHaveValue('');
    await userEvent.click(
      within(again).getByRole('button', { name: '작업 일시정지' }),
    );
    await waitFor(() =>
      expect(posted('/api/tasks/t1/interrupt')).toHaveLength(1),
    );
    expect(posted('/api/tasks/t1/interrupt')[0]!.body).toBeUndefined();
  });

  it('requests task completion after confirmation', async () => {
    setup({
      handlers: {
        'POST /api/tasks/t1/close': task({
          status: 'finished',
          reason: 'closed',
        }),
      },
    });

    await userEvent.click(
      await screen.findByRole('button', { name: '작업 종료' }),
    );
    const confirm = screen.getByRole('dialog', { name: '작업을 종료할까요?' });
    expect(confirm).toHaveTextContent('남은 단계를 건너뜁니다');
    expect(confirm).toHaveTextContent('작업을 재개할 수 없습니다');
    expect(posted('/api/tasks/t1/close')).toHaveLength(0);

    await userEvent.click(
      within(confirm).getByRole('button', { name: '작업 종료' }),
    );

    await waitFor(() => expect(posted('/api/tasks/t1/close')).toHaveLength(1));
    expect(
      screen.queryByRole('dialog', { name: '작업을 종료할까요?' }),
    ).not.toBeInTheDocument();
  });

  it('shows the reason when action fails', async () => {
    setup({
      detail: taskDetail({
        status: 'stopped',
        reason: 'interrupted',
        current: agentRun({ session: 'same-session' }),
      }),
      handlers: {
        'POST /api/tasks/t1/resume': json(
          {
            error: {
              code: 'CONFLICT',
              reason: 'TEST_ERROR',
              message: '이어 갈 수 없습니다.',
            },
          },
          409,
        ),
      },
    });

    const resume = await screen.findByRole('button', { name: '작업 재개' });
    expect(resume).toHaveAccessibleDescription('기존 세션에서 이어서 실행');
    await userEvent.click(resume);

    expect(await screen.findByText('이어 갈 수 없습니다.')).toBeInTheDocument();
  });

  it('has no action buttons for completed tasks', async () => {
    setup({
      detail: taskDetail({
        status: 'finished',
        reason: 'closed',
        current: agentRun(),
      }),
    });

    await screen.findByRole('dialog', { name: 'PR 123' });
    expect(
      screen.queryByRole('group', { name: '작업 제어' }),
    ).not.toBeInTheDocument();
  });
});

describe('TaskDialog: input and output per run', () => {
  const second = { run: 'r2', node: 'n1' };
  const finished: TaskDetail = {
    task: task({
      status: 'finished',
      reason: 'done',
      input: { pr: 'PR-123' },
      current: agentRun({ ...second, done: true }),
    }),
    results: { n1: { name: 'Review', result: { score: 3 } } },
    runs: [
      completed({ result: '## Summary\n**No issues**' }),
      completed({ ...second, result: { score: 3 } }),
    ],
  };
  const events = [
    START,
    PROMPT,
    taskEvent(3, { kind: 'node-end', status: 'done' }, r1),
    taskEvent(
      4,
      {
        kind: 'node-start',
        type: 'agent',
        name: 'Review',
        sessionMode: 'continue',
      },
      second,
    ),
    taskEvent(5, { kind: 'user', text: 'Score it too' }, second),
    taskEvent(6, { kind: 'node-end', status: 'done' }, second),
  ];

  it("opens the last run first and displays the previous round's Markdown, new JSON output, and original task input separately", async () => {
    setup({ detail: finished, events });
    await screen.findByText('Score it too');
    expect(await log()).toHaveTextContent('"score": 3');
    expect(screen.getByText('추가 요청')).toBeInTheDocument();
    expect(screen.queryByText('No issues')).toBeNull();
    expect(
      screen.queryByRole('button', { name: '새 기록으로 이동' }),
    ).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();

    await chooseStep(/^Review 완료$/);
    expect(screen.getByText('No issues')).toContainHTML(
      '<strong>No issues</strong>',
    );
    expect(await log()).not.toHaveTextContent('Score it');
    expect(await log()).not.toHaveTextContent('score');
    await chooseStep(/^작업 입력/);
    expect(await log()).toHaveTextContent('"pr": "PR-123"');
    await userEvent.click(
      screen.getByRole('button', { name: '마지막 단계로 이동' }),
    );
    expect(await log()).toHaveTextContent('"score": 3');
  });

  it('keeps previous turn read-only and maintains draft when navigating to current turn', async () => {
    setup({
      detail: {
        ...finished,
        task: task({ current: agentRun(second) }),
        runs: [finished.runs[0]!],
      },
      events: events.slice(0, -1),
    });
    await userEvent.type(await screen.findByRole('textbox'), 'Drafting');
    await chooseStep(/^Review 완료$/);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('group', { name: '작업 제어' })).toBeNull();
    expect(screen.getByText('No issues')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: '현재 단계로 돌아가기' }),
    );
    expect(screen.getByRole('textbox')).toHaveValue('Drafting');
    expect(
      screen.getByRole('button', { name: '작업 일시정지' }),
    ).toBeInTheDocument();
  });

  it('keeps output expanded on repeated conversation completion and retains full conversation and execution history', async () => {
    setup({
      detail: {
        ...finished,
        runs: [completed({ ...second, result: 'Review complete' })],
      },
      events: [
        events[3]!,
        events[4]!,
        taskEvent(
          6,
          { kind: 'text', parts: [{ type: 'text', text: 'Review complete' }] },
          second,
        ),
        taskEvent(
          7,
          { kind: 'declared', state: 'done', result: 'Review complete' },
          second,
        ),
        taskEvent(8, { kind: 'node-end', status: 'done' }, second),
      ],
    });
    const history = await screen.findByText('대화 및 도구 사용 보기');
    expect(history.closest('details')).not.toHaveAttribute('open');
    const [message, output] = screen.getAllByText('Review complete');
    expect(message).not.toBeVisible();
    expect(output).toBeVisible();
    await userEvent.click(history);
    expect(message).toBeVisible();
    expect(
      screen.getByText('상태 변경 및 실행 기록 2건').closest('details'),
    ).not.toHaveAttribute('open');
  });

  it('shows the failure saved in the run even if its event log is unavailable', async () => {
    setup({
      detail: {
        ...finished,
        runs: [
          completed({
            status: 'failed',
            error: { code: 'PLUGIN_ERROR', message: 'Connection timeout' },
          }),
          finished.runs[1]!,
        ],
      },
      events: [START, PROMPT, ...events.slice(3)],
    });
    await screen.findByText('Score it too');
    await chooseStep(/^Review 실패/);
    expect(
      screen
        .getAllByText('Connection timeout')
        .some((element) => element.closest('details') === null),
    ).toBe(true);
    expect(await log()).not.toHaveTextContent('score');
  });

  it('must explicitly retrieve previous answer from prior step to send when next node starts automatically', async () => {
    setup();
    await userEvent.type(
      await screen.findByRole('textbox'),
      'Reply to the first step',
    );
    act(() =>
      client.setQueryData(
        queryKeys.tasks.detail('t1'),
        taskDetail({
          current: agentRun({
            session: 's2',
            node: 'n2',
            run: 'r2',
            nodeName: 'Report',
          }),
        }),
      ),
    );
    await screen.findByRole('heading', { name: 'Report' });
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('');
    expect(screen.getByRole('button', { name: '보내기' })).toBeDisabled();
    await userEvent.click(
      screen.getByRole('button', { name: '초안 불러오기' }),
    );
    expect(input).toHaveValue('Reply to the first step');
    expect(posted('/api/tasks/t1/message')).toHaveLength(0);
  });

  it('retrieves result again on execution completion and appends to conversation while retaining selection during step reading', async () => {
    let detail = taskDetail({ current: agentRun() });
    setup({ handlers: { 'GET /api/tasks/t1': () => detail } });
    await screen.findByText('에이전트에게 보낸 메시지');
    detail = { ...detail, runs: [completed({ result: 'First output' })] };
    act(() =>
      applyStreamEvent(client, {
        type: 'task-event',
        taskId: 't1',
        event: events[2]!,
      }),
    );
    expect(await screen.findByText('First output')).toBeInTheDocument();
    act(() =>
      client.setQueryData(queryKeys.tasks.detail('t1'), {
        ...detail,
        task: task({ current: agentRun(second) }),
      }),
    );
    await waitFor(() => expect(screen.queryByText('First output')).toBeNull());
    await chooseStep(/^Review 완료$/);
    act(() =>
      client.setQueryData(queryKeys.tasks.detail('t1'), {
        ...detail,
        task: task({
          current: agentRun({ run: 'r3', nodeName: 'Report', node: 'n2' }),
        }),
      }),
    );
    await screen.findByRole('button', { name: /Report 실행 중/ });
    expect(screen.getByText('First output')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: '현재 단계로 돌아가기' }),
    );
    expect(screen.getByRole('heading', { name: 'Report' })).toBeInTheDocument();
  });

  it('displays comparison value and false branch and distinguishes completion from plugin with no output', async () => {
    const condition = completed({ type: 'condition', nodeName: '필터' });
    const plugin = completed({
      type: 'plugin',
      nodeName: '알림',
      node: 'n2',
      run: 'r2',
    });
    setup({
      detail: {
        task: task({ status: 'finished', reason: 'done', current: plugin }),
        results: {},
        runs: [condition, plugin],
      },
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'condition', name: '필터' },
          r1,
        ),
        taskEvent(
          2,
          { kind: 'condition', left: 0, op: 'gt', right: 1, result: false },
          r1,
        ),
        taskEvent(
          3,
          { kind: 'node-start', type: 'plugin', name: '알림' },
          { run: 'r2' },
        ),
        taskEvent(
          4,
          {
            kind: 'plugin-start',
            use: 'telegram/send-message',
            input: { message: 'Dispatch' },
          },
          { run: 'r2' },
        ),
      ],
    });
    expect(
      await screen.findByText('별도 출력 없이 완료했습니다.'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('log')).toHaveTextContent('Dispatch'),
    );
    await chooseStep(/^필터/);
    expect(await log()).toHaveTextContent('0');
    expect(await log()).toHaveTextContent('분기 결과');
    expect(await log()).toHaveTextContent('거짓');
    expect(screen.queryByText('별도 출력 없이 완료했습니다.')).toBeNull();
  });

  it('shows execution output even when conversation history is unreadable and allows re-request', async () => {
    setup({
      detail: finished,
      handlers: {
        'GET /api/tasks/t1/events': json(
          {
            error: {
              code: 'INTERNAL',
              reason: 'TEST_ERROR',
              message: 'Could not read history',
            },
          },
          500,
        ),
      },
    });
    await screen.findByRole('alert');
    expect(await log()).toHaveTextContent('"score": 3');
    await chooseStep(/^Review 완료$/);
    expect(screen.getByText('No issues')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '다시 시도' }),
    ).toBeInTheDocument();
  });
});

describe('TaskDialog: user input', () => {
  function question(inputRequest: {
    question: string;
    options?: string[];
    initial?: string;
  }) {
    const current = {
      run: 'r1',
      node: 'ask',
      nodeName: 'Review',
      type: 'user-input' as const,
      startedAt: START.at,
      inputRequest,
    };
    setup({
      detail: taskDetail({
        status: 'action-required',
        reason: 'question',
        current,
      }),
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'user-input', name: 'Review' },
          { run: 'r1', node: 'ask' },
        ),
        taskEvent(
          2,
          { kind: 'user-input', question: inputRequest.question },
          { run: 'r1', node: 'ask' },
        ),
      ],
      handlers: {
        'POST /api/tasks/t1/input': task({
          status: 'finished',
          reason: 'done',
        }),
      },
    });
  }

  it('submits one selected value for the current run', async () => {
    question({ question: 'Proceed?', options: ['Yes', 'No'] });
    const submit = await screen.findByRole('button', { name: '답변 제출' });
    expect(submit).toBeDisabled();
    expect(screen.getAllByText('Proceed?')).toHaveLength(1);
    await userEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    await userEvent.click(submit);
    await waitFor(() =>
      expect(posted('/api/tasks/t1/input')[0]?.body).toEqual({
        run: 'r1',
        value: 'Yes',
      }),
    );
    expect(posted('/api/tasks/t1/message')).toHaveLength(0);
  });

  it('retains a modified answer while reviewing the task input', async () => {
    question({ question: 'Comments?', initial: 'Draft' });
    const input = await screen.findByDisplayValue('Draft');
    fireEvent.change(input, { target: { value: '  ' } });
    expect(screen.getByRole('button', { name: '답변 제출' })).toBeDisabled();
    fireEvent.change(input, { target: { value: 'Updated' } });
    await chooseStep(/^작업 입력/);
    await userEvent.click(
      screen.getByRole('button', { name: '현재 단계로 돌아가기' }),
    );
    expect(screen.getByDisplayValue('Updated')).toBeInTheDocument();
  });
});
