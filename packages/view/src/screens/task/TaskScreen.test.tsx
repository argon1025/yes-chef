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
  CompositionRequest,
  TaskDetail,
  TaskEvent,
  WorkflowDefinition,
} from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { queryKeys } from '../../api/keys';
import { applyStreamEvent } from '../../api/sync';
import { createQueryClient } from '../../api/query-client';
import { apiError, json, stubFetch, type FakeRequest } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentRun,
  config,
  pluginList,
  pollingRun,
  profileList,
  reviewDefinition,
  task,
  taskDetail,
  taskEvent,
  workflowDefinition,
} from '../../test/records';
import { TaskScreen } from './TaskScreen';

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
  definition = workflowDefinition({ nodes: [], triggers: [] }),
  handlers = {},
}: {
  detail?: TaskDetail;
  events?: TaskEvent[];
  definition?: WorkflowDefinition;
  handlers?: Parameters<typeof stubFetch>[0];
} = {}) {
  requests = stubFetch({
    'GET /api/tasks/t1': detail,
    'GET /api/tasks/t1/events': events,
    ...handlers,
  });
  window.location.hash = '#/workflows/pr-review/tasks/t1';
  renderWithClient(
    <TaskScreen definition={definition} taskId="t1" onClose={() => {}} />,
    client,
  );
}

async function managementItem(name: string) {
  await userEvent.click(
    await screen.findByRole('button', { name: '작업 관리' }),
  );
  return screen.getByRole('menuitem', { name });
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
  // The app loads preferences before the screen requests localized plugins.
  client.setQueryData(queryKeys.config, config());
});

describe('TaskScreen: head', () => {
  it('opens task status and step metadata from the task title', async () => {
    setup();

    await screen.findByRole('heading', { level: 1, name: 'PR 123' });
    const info = within(
      screen.getByRole('complementary', { name: '작업 상세' }),
    );
    const title = info.getByRole('button', { name: 'PR 123' });
    expect(title).toHaveAttribute('aria-expanded', 'false');
    expect(info.queryByText('답변 필요')).toBeNull();
    expect(info.queryByText('현재 단계')).toBeNull();
    await userEvent.click(title);
    expect(title).toHaveAttribute('aria-expanded', 'true');
    expect(info.getByText('답변 필요')).toBeVisible();
    expect(info.getByText('현재 단계').nextElementSibling).toHaveTextContent(
      'Review',
    );
    expect(info.getByText('에이전트')).toBeVisible();
    expect(screen.queryByRole('tab')).toBeNull();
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
    const reason = label.parentElement;
    expect(reason).toHaveTextContent('요청에 실패했습니다. (Usage limit)');
  });

  it('shows a missing task error in place', async () => {
    setup({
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
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('keeps withdrawn content and shows as no task when workflow and task are deleted while open', async () => {
    let deleted = false;
    setup({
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
    await screen.findByRole('heading', { level: 1, name: 'PR 123' });
    expect(await managementItem('노드 재실행')).toBeVisible();

    // The workflow engine only notifies `workflows` when a workflow is deleted
    deleted = true;
    act(() => applyStreamEvent(client, { type: 'workflows' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '작업 t1이 없습니다.',
    );
    expect(
      screen.queryByRole('menuitem', { name: '노드 재실행' }),
    ).not.toBeInTheDocument();
  });
});

describe('TaskScreen: record', () => {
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
          { kind: 'text', text: 'Write report' },
          {
            run: 'r2',
          },
        ),
      ],
    });

    await screen.findByText('프롬프트');
    expect(screen.queryByText('Write report')).toBeNull();
    expect(screen.queryByText(/abcdef12/)).toBeNull();
    await chooseStep(/^Report/);
    await userEvent.click(screen.getByRole('button', { name: 'PR 123' }));
    expect(screen.getByText('Report', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText(/세션 재사용/)).toBeInTheDocument();
    expect(await log()).toHaveTextContent('Write report');
    expect(screen.queryByText('프롬프트')).toBeNull();
  });

  it('keeps the first successful result in round one after a failed attempt', async () => {
    setup({
      detail: {
        ...taskDetail({
          status: 'finished',
          reason: 'done',
          current: agentRun({ done: true }),
        }),
        runs: [
          completed({
            run: 'failed',
            status: 'failed',
            round: { loop: 'gate', number: 1 },
          }),
          completed({ result: 'Draft', round: { loop: 'gate', number: 1 } }),
        ],
      },
    });
    expect(
      await screen.findByRole('button', { name: 'Review 완료 · 1회차' }),
    ).toBeVisible();
    expect(screen.queryByText('2회차')).toBeNull();
  });

  it('renders the sent Markdown and copies the exact prompt without duplicating earlier results', async () => {
    const round = { loop: 'choose', number: 3 };
    const text = [
      'Write a **release note**',
      '',
      '## Feedback',
      'Shorten the opening',
      '',
      '- Retain `date`',
      '- Include one link',
    ].join('\n');
    setup({
      detail: {
        ...taskDetail({
          status: 'finished',
          reason: 'done',
          current: agentRun({ done: true, round }),
        }),
        runs: [
          completed({ run: 'initial', result: 'Draft' }),
          completed({
            run: 'r0',
            result: 'Previous wording',
            round: { ...round, number: 2 },
          }),
          completed({ round, result: 'Short wording' }),
        ],
      },
      events: [START, taskEvent(2, { kind: 'prompt', text }, r1)],
    });
    expect(await screen.findByText('프롬프트')).toBeVisible();
    const prompt = within(await log());
    expect(
      prompt.getByText('release note', { selector: 'strong' }),
    ).toBeVisible();
    expect(
      prompt.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['Feedback']);
    expect(prompt.getByText('date', { selector: 'code' })).toBeVisible();
    expect(prompt.getByText('Shorten the opening')).toBeVisible();
    const user = userEvent.setup();
    await user.click(prompt.getByRole('button', { name: '프롬프트 복사' }));
    expect(await navigator.clipboard.readText()).toBe(text);
    expect(screen.getByText('작업 결과')).toBeVisible();
    expect(screen.getByText('Short wording')).toBeVisible();
    expect(screen.queryByText(/이전 결과 ·/)).toBeNull();
    expect(await log()).not.toHaveTextContent(/Previous wording|Warmer|Draft/);
  });

  it('shows the Markdown prompt on first selection and lets the user collapse it', async () => {
    setup();
    const summary = await screen.findByText('프롬프트');
    const details = summary.closest('details')!;
    expect(details).toHaveAttribute('open');
    expect(details).toHaveTextContent('입력: PR 123');
    await userEvent.click(summary);
    expect(details).not.toHaveAttribute('open');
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

  it('returns agent text in Markdown and links in new window', async () => {
    setup({
      events: [
        START,
        taskEvent(
          2,
          {
            kind: 'text',
            text: '**끝** [PR](https://example.com/pr/1)',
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

  it('groups tool calls across routine status changes, preserving interrupts and individual states', async () => {
    const call = (seq: number) =>
      taskEvent(
        seq,
        {
          kind: 'tool',
          name: 'yes_chef',
          input: { args: ['agents'], stdin: 'hidden input' },
          startsSubagent: false,
        },
        r1,
      );
    setup({
      events: [
        START,
        PROMPT,
        call(3),
        taskEvent(4, { kind: 'status', status: 'running' }, r1),
        taskEvent(
          5,
          { kind: 'status', status: 'action-required', reason: 'approval' },
          r1,
        ),
        taskEvent(6, { kind: 'status', status: 'running' }, r1),
        call(7),
        taskEvent(8, { kind: 'human', action: 'interrupt' }, r1),
        call(9),
      ],
    });
    const list = await log();
    const tools = await within(list).findByText('도구 호출 2회');
    expect(tools.closest('summary')).toHaveTextContent('에이전트·모델 조회');
    expect(tools.closest('details')).not.toHaveTextContent('hidden input');
    expect(within(list).getAllByText('yes_chef')).toHaveLength(1);
    await userEvent.click(tools);
    await waitFor(() =>
      expect(within(list).getAllByText('yes_chef')).toHaveLength(3),
    );
    await userEvent.click(within(list).getByText('상태 변경 및 실행 기록 4건'));
    const changes = within(list).getByText('상태 변경 3회');
    expect(changes.closest('details')).not.toHaveAttribute('open');
    await userEvent.click(changes);
    await waitFor(() =>
      expect(changes.closest('details')!.querySelectorAll('li')).toHaveLength(
        3,
      ),
    );
  });

  it('presents repeat question and resume cycles as one group and keeps the declarations inside', async () => {
    const cycle = (seq: number) => [
      taskEvent(seq, { kind: 'declared', state: 'ask' }, r1),
      taskEvent(
        seq + 1,
        { kind: 'status', status: 'action-required', reason: 'question' },
        r1,
      ),
      taskEvent(seq + 2, { kind: 'user', text: 'Next' }, r1),
      taskEvent(seq + 3, { kind: 'status', status: 'running' }, r1),
    ];
    setup({ events: [START, PROMPT, ...cycle(3), ...cycle(7)] });
    const list = await log();
    await userEvent.click(
      await within(list).findByText('상태 변경 및 실행 기록 6건'),
    );
    const group = within(list).getByText('상태 변경 4회');
    expect(within(list).queryByText('에이전트의 질문 선언')).toBeNull();
    await userEvent.click(group);
    expect(
      await within(list).findAllByText('에이전트의 질문 선언'),
    ).toHaveLength(2);
    expect(within(list).getAllByText('Next')).toHaveLength(2);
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
        'GET /api/plugins?language=ko': pluginList(),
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
    const input = within(line).getByText('실행 정보').closest('details')!;
    expect(input).toHaveTextContent('"chatId": "1234"');
    expect(screen.getByText('플러그인 실행 성공')).toBeInTheDocument();
    // The type of the current node is also a plugin
    await userEvent.click(screen.getByRole('button', { name: 'PR 123' }));
    const summary = screen
      .getByText('Report', { selector: 'dd' })
      .closest('dl')!;
    expect(
      within(summary).getByText('플러그인', { selector: 'dd' }),
    ).toBeVisible();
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
    const interrupt = await managementItem('작업 일시정지');
    expect(interrupt).toHaveAccessibleDescription(/응답 확인을 멈추고/);
    expect(within(interrupt).getByText(/응답 확인을 멈추고/)).toBeVisible();
    expect(
      screen.getByRole('button', { name: '묻기 실행 중' }),
    ).toBeInTheDocument();
    await userEvent.click(interrupt);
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
      on: 'list' as const,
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
      screen.getByRole('button', { name: /작업 요청.*목록 선택 · 2건 일괄/ }),
    ).toBeInTheDocument();
    const heading = screen.getByRole('heading', {
      level: 2,
      name: '작업 요청',
    });
    expect(heading.closest('header')).toHaveTextContent('목록 선택 · 2건 일괄');
    expect(heading).toAppearBefore(await log());
    expect(within(await log()).getByText('입력 내용')).toBeVisible();
  });

  it('shows created from list selection trigger', async () => {
    setup({
      detail: taskDetail({
        trigger: {
          id: 't4',
          on: 'list',
          selection: { mode: 'each', ids: ['m-1'] },
        },
        current: null,
      }),
      events: [
        taskEvent(1, {
          kind: 'task-created',
          trigger: {
            id: 't4',
            on: 'list',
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
          taskEvent(3, { kind: 'text', text: 'New reply' }, r1),
        ],
      ),
    );

    expect(await screen.findByText('New reply')).toBeInTheDocument();
  });
});

describe('shows message in TaskScreen', () => {
  it('keeps the sent message status across tool activity until there is agent text', async () => {
    const events = [
      START,
      PROMPT,
      taskEvent(
        3,
        { kind: 'user', text: 'What does the error look like?' },
        r1,
      ),
      taskEvent(
        4,
        {
          kind: 'tool',
          name: 'Bash',
          input: { command: 'npm test' },
          startsSubagent: false,
        },
        r1,
      ),
    ];
    setup({ detail: taskDetail({ current: agentRun() }), events });
    const waiting = await screen.findByText(
      '메시지 전송됨 · 에이전트 응답 대기 중',
    );
    expect(waiting).toBeVisible();
    expect(screen.getByRole('timer')).toBeVisible();
    expect(screen.getByRole('textbox', { name: '메시지' })).toBeEnabled();
    act(() =>
      applyStreamEvent(client, {
        type: 'task-event',
        taskId: 't1',
        event: taskEvent(
          5,
          {
            kind: 'text',
            text: 'Checking the login form.',
          },
          r1,
        ),
      }),
    );
    expect(await screen.findByText('Checking the login form.')).toBeVisible();
    expect(waiting).not.toBeInTheDocument();
  });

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
        run: 'r1',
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

  const question = taskEvent(
    3,
    { kind: 'text', text: 'Which option?\n1. Approve\n2. Reject' },
    r1,
  );

  it('copies the entire original question and sends a plain choice only on submit', async () => {
    const user = userEvent.setup();
    const message = 'Which scope?\n- Everything\n- Mine';
    setup({
      events: [
        START,
        PROMPT,
        taskEvent(3, { kind: 'text', text: message }, r1),
      ],
      handlers: { 'POST /api/tasks/t1/message': task({ status: 'running' }) },
    });
    const choice = await screen.findByRole('radio', { name: 'Mine' });
    await user.click(screen.getByRole('button', { name: '답변 복사' }));
    expect(await navigator.clipboard.readText()).toBe(message);
    await user.click(choice);
    expect(posted('/api/tasks/t1/message')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: '답변 보내기' }));
    await waitFor(() =>
      expect(posted('/api/tasks/t1/message')[0]?.body).toEqual({
        run: 'r1',
        text: 'Mine',
      }),
    );
  });

  it('keeps an answered question as plain text', async () => {
    setup({
      events: [
        START,
        PROMPT,
        question,
        taskEvent(4, { kind: 'user', text: 'I will wait.' }, r1),
      ],
    });
    expect(await screen.findByText('Approve')).toBeVisible();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('keeps recovered output readable without accepting another message after completion', async () => {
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
        question,
        taskEvent(4, { kind: 'text', text: 'Review complete' }, r1),
        taskEvent(5, { kind: 'node-end', status: 'done' }, r1),
      ],
    });

    expect(await screen.findByText('Approve')).toBeVisible();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('prevents another submission while waiting for the server and the message event', async () => {
    const reply = Promise.withResolvers<Response>();
    setup({
      events: [START, PROMPT, question],
      handlers: { 'POST /api/tasks/t1/message': () => reply.promise },
    });
    await userEvent.click(
      await screen.findByRole('radio', { name: 'Approve' }),
    );
    const button = screen.getByRole('button', { name: '답변 보내기' });
    await userEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    await userEvent.click(button);
    expect(posted('/api/tasks/t1/message')).toHaveLength(1);

    await act(async () => {
      reply.resolve(
        json(
          task({
            status: 'action-required',
            reason: 'question',
            current: agentRun({ session: r1.session }),
          }),
        ),
      );
      await reply.promise;
    });
    expect(button).toBeDisabled();
  });

  it('enables retry on failed response and displays rationale', async () => {
    setup({
      events: [START, PROMPT, question],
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
    await userEvent.click(
      await screen.findByRole('radio', { name: 'Approve' }),
    );
    const button = screen.getByRole('button', { name: '답변 보내기' });

    await userEvent.click(button);

    expect(
      await screen.findByText('Cannot send right now.'),
    ).toBeInTheDocument();
    expect(button).toBeEnabled();
  });
});

describe('returns approval in TaskScreen', () => {
  it('keeps a rejected answer in the question card with the composer hidden', async () => {
    const approval = {
      id: 'q2',
      tool: 'requestUserInput',
      questions: [
        {
          header: 'Format',
          question: 'Which format?',
          options: [],
          allowCustom: true,
        },
      ],
    };
    setup({
      detail: taskDetail({
        status: 'action-required',
        reason: 'approval',
        current: agentRun({ approval }),
      }),
      handlers: {
        'POST /api/tasks/t1/approval': apiError(
          'CONFLICT',
          'Question expired.',
          409,
        ),
      },
    });
    const card = within(
      await screen.findByRole('region', { name: '에이전트 질문' }),
    );
    expect(
      screen.queryByRole('textbox', { name: '메시지' }),
    ).not.toBeInTheDocument();
    const field = card.getByRole('textbox');
    await userEvent.type(field, 'CSV');
    await userEvent.click(card.getByRole('button', { name: '답변 보내기' }));
    expect(await screen.findByText('Question expired.')).toBeInTheDocument();
    expect(posted('/api/tasks/t1/approval')[0]?.body).toEqual({
      id: 'q2',
      answers: [['CSV']],
    });
    expect(posted('/api/tasks/t1/message')).toHaveLength(0);
    expect(field).toHaveValue('CSV');
  });

  it('only allows secret answers through the protected question field', async () => {
    const approval = {
      id: 'secret',
      tool: 'requestUserInput',
      questions: [
        {
          header: 'Secret',
          question: 'Token?',
          options: [],
          allowCustom: true,
          isSecret: true,
        },
      ],
    };
    setup({
      detail: taskDetail({
        status: 'action-required',
        reason: 'approval',
        current: agentRun({ approval }),
      }),
    });
    expect(await screen.findByLabelText('직접 입력')).toHaveAttribute(
      'type',
      'password',
    );
    expect(
      screen.queryByRole('textbox', { name: '메시지' }),
    ).not.toBeInTheDocument();
  });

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
      detail: taskDetail({ current: agentRun() }),
      handlers: {
        'POST /api/tasks/t1/approval': task({
          current: agentRun(),
          updatedAt: '2026-12-11T00:00:03.000Z',
        }),
      },
    });
    await userEvent.type(
      await screen.findByRole('textbox', { name: '메시지' }),
      'Unsent',
    );
    act(() =>
      applyStreamEvent(client, {
        type: 'task',
        task: task({
          status: 'action-required',
          reason: 'approval',
          current: agentRun({ approval }),
          updatedAt: '2026-12-11T00:00:01.000Z',
        }),
      }),
    );
    const card = within(
      await screen.findByRole('region', { name: '에이전트 질문' }),
    );
    expect(card.getByRole('radio', { name: 'JSON' })).not.toBeChecked();
    expect(
      screen.queryByRole('textbox', { name: '메시지' }),
    ).not.toBeInTheDocument();
    expect(card.queryByRole('textbox')).not.toBeInTheDocument();
    await userEvent.click(card.getByRole('button', { name: '건너뛰기' }));
    expect(await screen.findByRole('textbox', { name: '메시지' })).toHaveValue(
      'Unsent',
    );
    expect(posted('/api/tasks/t1/message')).toHaveLength(0);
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
    expect(screen.getByRole('textbox', { name: '메시지' })).toBeEnabled();
    expect(card).toHaveTextContent('Bash');
    expect(within(card).getByText('command', { selector: 'dt' })).toBeVisible();
    await userEvent.click(
      within(card).getByRole('button', { name: 'JSON 원문' }),
    );
    expect(card).toHaveTextContent('"command": "rm -rf dist"');
    expect(within(card).getByRole('button', { name: '거절' })).toBeVisible();
    expect(posted('/api/tasks/t1/approval')).toHaveLength(0);

    await userEvent.click(within(card).getByRole('button', { name: '거절' }));

    await waitFor(() =>
      expect(posted('/api/tasks/t1/approval')[0]?.body).toEqual({
        id: 'p1',
        allow: false,
      }),
    );
  });
});

describe('returns task control in TaskScreen', () => {
  it.each([
    [reviewDefinition(), '‘Is it mine’ 단계로 이동합니다.'],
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
        definition,
      });
      const proceed = await managementItem('확인 후 진행');
      await waitFor(() => expect(proceed).toHaveAccessibleDescription(hint));
    },
  );

  it('notifies on node reexecution, does not request on cancel, requests once on confirmation', async () => {
    setup({
      definition: workflowDefinition(),
      handlers: {
        'POST /api/tasks/t1/rerun': task({ current: agentRun({ run: 'r2' }) }),
      },
    });
    const restart = await managementItem('노드 재실행');
    expect(restart).toHaveAccessibleDescription(
      '앞 단계는 유지하고 현재 노드를 다시 실행합니다.',
    );
    await userEvent.click(restart);
    const confirm = screen.getByRole('dialog', { name: /Review.*다시 실행/ });
    expect(
      await within(confirm).findByText(/새 세션에서 시작/),
    ).toBeInTheDocument();
    expect(confirm).toHaveTextContent('앞 단계와 기존 기록은 유지');
    expect(confirm).toHaveTextContent('외부 요청');
    await userEvent.keyboard('{Escape}');
    expect(confirm).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '작업 관리' })).toHaveFocus(),
    );
    expect(posted('/api/tasks/t1/rerun')).toHaveLength(0);
    await userEvent.click(await managementItem('노드 재실행'));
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
      definition: workflowDefinition(),
      handlers: {},
    });
    const rerun = await managementItem('노드 재실행');
    expect(rerun).toHaveAccessibleDescription('첫 번째 노드부터 실행합니다.');
    await userEvent.click(rerun);
    expect(
      await screen.findByRole('dialog', { name: /Review.*다시 실행/ }),
    ).toBeInTheDocument();
    expect(posted('/api/tasks/t1/rerun')).toHaveLength(0);
  });

  it('when run changes during confirmation, closes the previous node confirmation and does not request again', async () => {
    setup();
    await userEvent.click(await managementItem('노드 재실행'));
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
    expect(
      await screen.findByRole('button', { name: /^Report / }),
    ).toHaveAttribute('aria-current', 'step');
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
    const resume = await managementItem('작업 재개');
    expect(resume).toHaveAccessibleDescription(/처음부터 실행/);
    expect(screen.queryByRole('menuitem', { name: '노드 재실행' })).toBeNull();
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
    const resume = await managementItem('작업 재개');
    expect(resume).toHaveAccessibleDescription(/응답만 확인/);
    await userEvent.keyboard('{Escape}');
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
    await userEvent.click(await managementItem('작업 재개'));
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

    expect(
      within(await log()).queryByRole('button', { name: '노드 재실행' }),
    ).toBeNull();
    const finish = await managementItem('작업 종료');
    expect(finish).toHaveAccessibleDescription(/재개할 수 없습니다/);
    expect(within(finish).getByText(/재개할 수 없습니다/)).toBeVisible();
    const actions = within(screen.getByRole('menu', { name: '작업 관리' }));
    expect(
      actions
        .getAllByRole('menuitem')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual(['확인 후 진행', '노드 재실행', '작업 종료']);
    await userEvent.click(
      actions.getByRole('menuitem', { name: '확인 후 진행' }),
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
    await userEvent.click(await managementItem('작업 일시정지'));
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
    expect(screen.getByText('사유').parentElement).toHaveTextContent(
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
    await userEvent.click(await managementItem('작업 일시정지'));
    const pause = screen.getByRole('dialog', { name: /작업을 일시정지할까요/ });
    await userEvent.type(within(pause).getByRole('textbox'), 'Discard');
    await userEvent.click(within(pause).getByRole('button', { name: '취소' }));
    expect(posted('/api/tasks/t1/interrupt')).toHaveLength(0);
    await userEvent.click(await managementItem('작업 종료'));
    const close = screen.getByRole('dialog', { name: '작업을 종료할까요?' });
    expect(within(close).getByRole('textbox')).toHaveValue('');
    await userEvent.click(within(close).getByRole('button', { name: '취소' }));
    await userEvent.click(await managementItem('작업 일시정지'));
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

    await userEvent.click(await managementItem('작업 종료'));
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

    const resume = await managementItem('작업 재개');
    expect(resume).toHaveAccessibleDescription(
      '기존 세션에서 작업을 이어갑니다.',
    );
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

    await screen.findByRole('heading', { level: 1, name: 'PR 123' });
    expect(
      screen.queryByRole('button', { name: '작업 관리' }),
    ).not.toBeInTheDocument();
  });
});

describe('TaskScreen: input and output per run', () => {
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
      completed({
        round: { loop: 'check', number: 1 },
        result: '## Summary\n**No issues**',
      }),
      completed({
        ...second,
        round: { loop: 'check', number: 2 },
        result: { score: 3 },
      }),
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

  it('uses one JSON toggle and one copy action for a batch, preserving item order and zero values', async () => {
    const input = [
      { id: 2, priority: 0 },
      { id: 1, priority: 1 },
    ];
    setup({
      detail: { ...finished, task: { ...finished.task, input } },
      events,
    });
    await chooseStep(/^작업 요청/);
    const body = within(await log());
    const labels = await body.findAllByText('id', { selector: 'dt' });
    expect(
      labels.map((label) => label.nextElementSibling?.textContent),
    ).toEqual(['2', '1']);
    expect(body.getByText('0')).toBeVisible();
    expect(body.queryByRole('button', { name: '코드 복사' })).toBeNull();
    expect(body.getByRole('button', { name: '입력 내용 복사' })).toBeVisible();
    const raw = body.getByRole('button', { name: 'JSON 원문' });
    await userEvent.click(raw);
    expect(
      document.getElementById(raw.getAttribute('aria-controls')!)?.textContent,
    ).toBe(JSON.stringify(input, null, 2));
  });

  it('opens sent files in the task and restores the original item on Escape', async () => {
    const attachments = ['first.png', 'second.png'].map((filename) => ({
      filename,
      path: 'input/' + filename,
      mediaType: 'image/png',
      size: 12,
    }));
    setup({
      detail: { ...finished, task: { ...finished.task, attachments } },
      events,
    });
    await chooseStep(/^작업 요청/);
    const user = userEvent.setup();
    const opener = await screen.findByRole('button', {
      name: 'first.png 미리보기',
    });
    await user.click(opener);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: '첨부 파일' })).toBeVisible();
    const second = screen.getByRole('button', { name: 'second.png 열기' });
    await user.click(second);
    expect(second).toHaveAttribute('aria-current', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.getByText('입력 내용')).toBeVisible();
  });

  it("opens the last run first and displays the previous round's Markdown, new JSON output, and original task input separately", async () => {
    setup({ detail: finished, events });
    await screen.findByText('Score it too');
    const heading = () =>
      screen.getByRole('heading', { level: 2, name: 'Review' });
    expect(heading()).toAppearBefore(await log());
    expect(heading().closest('header')).toHaveTextContent('2회차');
    expect(await log()).toHaveTextContent('"score": 3');
    expect(screen.getByText('추가 요청')).toBeInTheDocument();
    expect(screen.queryByText('No issues')).toBeNull();
    expect(
      screen.queryByRole('button', { name: '새 기록으로 이동' }),
    ).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();

    await chooseStep(/^Review 완료 · 1회차$/);
    expect(heading().closest('header')).toHaveTextContent('1회차');
    expect(screen.getByText('No issues')).toContainHTML(
      '<strong>No issues</strong>',
    );
    expect(await log()).not.toHaveTextContent('Score it');
    expect(await log()).not.toHaveTextContent('score');
    await chooseStep(/^작업 요청/);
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
    await chooseStep(/^Review 완료 · 1회차$/);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(await managementItem('작업 일시정지')).toBeEnabled();
    expect(screen.getByRole('menu')).toHaveAccessibleDescription(
      '현재 단계 · Review',
    );
    await userEvent.keyboard('{Escape}');
    expect(screen.getByText('No issues')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: '현재 단계로 돌아가기' }),
    );
    expect(screen.getByRole('textbox')).toHaveValue('Drafting');
    expect(await managementItem('작업 일시정지')).toBeVisible();
  });

  it('keeps consecutive follow-ups and their last reply accessible after advancing through other steps', async () => {
    setup({
      detail: finished,
      events: [
        START,
        PROMPT,
        taskEvent(3, { kind: 'user', text: 'Earlier question' }, r1),
        taskEvent(4, { kind: 'text', text: 'Old progress' }, r1),
        taskEvent(5, { kind: 'user', text: 'Which error appears?' }, r1),
        taskEvent(
          6,
          { kind: 'tool', name: 'Read', input: {}, startsSubagent: false },
          r1,
        ),
        taskEvent(7, { kind: 'user', text: 'What color is it?' }, r1),
        taskEvent(8, { kind: 'text', text: 'Checking now' }, r1),
        taskEvent(
          9,
          {
            kind: 'text',
            text: 'A red alert appears.',
          },
          r1,
        ),
        taskEvent(10, { kind: 'node-end', status: 'done' }, r1),
        taskEvent(
          11,
          { kind: 'node-start', type: 'agent', name: 'Next step' },
          second,
        ),
        taskEvent(
          12,
          {
            kind: 'text',
            text: 'Next step complete',
          },
          second,
        ),
      ],
    });
    const link = await screen.findByText('이전 단계 답변 보기 · Review');
    await userEvent.click(link);
    const replies = within(link.closest('details')!);
    expect(await replies.findByText('Which error appears?')).toBeVisible();
    expect(replies.getByText('What color is it?')).toBeVisible();
    expect(replies.queryByText('Earlier question')).toBeNull();
    expect(replies.queryByText('Checking now')).toBeNull();
    expect(replies.getByText('A red alert appears.')).toBeVisible();
    expect(replies.queryByText('Old progress')).toBeNull();
    expect(replies.queryByText('Next step complete')).toBeNull();
    expect(await log()).toHaveTextContent('Next step complete');
  });

  it('shows the answered question with the reply if the user only used the question card', async () => {
    setup({
      detail: finished,
      events: [
        START,
        PROMPT,
        taskEvent(
          3,
          {
            kind: 'approval-request',
            id: 'screen',
            tool: 'AskUserQuestion',
            questions: [
              {
                header: 'Screen',
                question: 'Which screen?',
                options: [],
                allowCustom: true,
              },
            ],
          },
          r1,
        ),
        taskEvent(
          4,
          {
            kind: 'approval-answer',
            id: 'screen',
            allow: true,
            answers: [['Login']],
          },
          r1,
        ),
        taskEvent(
          5,
          {
            kind: 'text',
            text: 'The alert is above the form.',
          },
          r1,
        ),
        taskEvent(6, { kind: 'node-end', status: 'done' }, r1),
        taskEvent(
          7,
          { kind: 'node-start', type: 'agent', name: 'Next step' },
          second,
        ),
      ],
    });
    const link = await screen.findByText('이전 단계 답변 보기 · Review');
    await userEvent.click(link);
    const replies = within(link.closest('details')!);
    expect(await replies.findByText('Which screen?')).toBeVisible();
    expect(replies.getByText('Login')).toBeVisible();
    expect(replies.getByText('The alert is above the form.')).toBeVisible();
    expect(replies.queryByRole('textbox')).toBeNull();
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
        taskEvent(6, { kind: 'text', text: 'Review complete' }, second),
        taskEvent(
          7,
          { kind: 'declared', state: 'done', result: 'Review complete' },
          second,
        ),
        taskEvent(8, { kind: 'node-end', status: 'done' }, second),
      ],
    });
    await screen.findByText('상태 변경 및 실행 기록 2건');
    const [message, output] = screen.getAllByText('Review complete');
    expect(output).toBeVisible();
    expect(message).not.toBeVisible();
    await userEvent.click(screen.getByText('실행 과정 1건'));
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
        .some((element) => element.closest('details:not([open])') === null),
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
    expect(
      await screen.findByRole('button', { name: /^Report / }),
    ).toHaveAttribute('aria-current', 'step');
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
    await screen.findByText('프롬프트');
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
    expect(
      screen.getByRole('button', { name: /Report 실행 중/ }),
    ).toHaveAttribute('aria-current', 'step');
  });

  it('opens the exact step selected by the recorded branch even if the live graph changed', async () => {
    const definition = workflowDefinition();
    const next = { run: 'r4', node: 'rewrite', session: r1.session };
    const switchRun = { run: 'r3', node: 'route' };
    definition.nodes.push(
      {
        id: 'ask',
        name: 'Get feedback',
        type: 'compose',
        question: 'Approve or revise?',
      },
      {
        id: 'route',
        type: 'switch',
        name: 'Choose',
        left: 'ask',
        cases: [{ id: 'accept', value: 'Approve' }],
      },
      {
        id: 'rewrite',
        type: 'agent',
        name: 'Rewrite',
        agent: 'claude',
        model: 'sonnet',
        prompt: 'Please revise',
      },
      { id: 'done', type: 'end', name: 'Publish', outcome: 'done' },
    );
    definition.edges = [
      { from: 'n1', to: 'ask' },
      { from: 'ask', to: 'route' },
      { from: 'route', when: 'accept', to: 'done' },
      { from: 'route', when: 'default', to: 'rewrite' },
    ];
    setup({
      detail: {
        ...taskDetail({
          status: 'finished',
          reason: 'done',
          current: agentRun({ ...next, done: true }),
        }),
        definition,
        runs: [
          completed({ ...r1, result: 'Draft' }),
          completed({
            run: 'r2',
            node: 'ask',
            type: 'compose',
            nodeName: 'Get feedback',
            result: 'Shorter',
          }),
          completed({ ...switchRun, nodeName: 'Choose', type: 'switch' }),
          completed({
            ...next,
            result: 'Revised draft',
            nodeName: 'Rewrite',
          }),
        ],
      },
      events: [
        START,
        PROMPT,
        taskEvent(
          3,
          { kind: 'node-start', type: 'switch', name: 'Choose' },
          switchRun,
        ),
        taskEvent(
          4,
          { kind: 'switch', left: 'Shorter', branch: 'default' },
          switchRun,
        ),
        taskEvent(
          5,
          {
            kind: 'node-start',
            type: 'agent',
            name: 'Rewrite',
            sessionMode: 'new',
          },
          next,
        ),
        taskEvent(6, { kind: 'prompt', text: 'Please revise' }, next),
      ],
    });
    await screen.findByText('Please revise');
    await chooseStep(/^Choose/);
    const decision = within(await log());
    expect(decision.getByText('Get feedback · 결과 선택')).toBeVisible();
    expect(decision.getByText('"Shorter"')).toBeVisible();
    expect(decision.getByText('같음 (=) "Approve"')).toBeVisible();
    expect(decision.getByText('Publish')).toBeVisible();
    const target = decision.getByRole('button', {
      name: 'Rewrite 보기',
    });
    expect(target.closest('li')).toHaveAttribute('data-selected');
    await userEvent.click(target);
    expect(await screen.findByText('Please revise')).toBeVisible();
    expect(screen.getByText('Revised draft')).toBeVisible();
    expect(screen.queryByText(/세션 재사용/)).toBeNull();
  });

  it.each([
    [undefined, '값 없음'],
    [null, 'null'],
    [false, 'false'],
    [0, '0'],
    ['0', '"0"'],
    ['', '""'],
  ] as const)(
    'preserves the type of a recorded branch value %j',
    async (left, value) => {
      const current = completed({ type: 'switch', nodeName: 'Route' });
      setup({
        detail: {
          ...taskDetail({ status: 'finished', reason: 'done', current }),
          runs: [current],
        },
        events: [
          taskEvent(
            1,
            { kind: 'node-start', type: 'switch', name: 'Route' },
            r1,
          ),
          taskEvent(2, { kind: 'switch', left, branch: 'default' }, r1),
        ],
      });
      const body = within(await log());
      expect(await body.findByText(value, { selector: 'pre' })).toBeVisible();
      expect(body.getByText('그 외')).toBeVisible();
    },
  );

  it('displays comparison value and false branch and distinguishes completion from plugin with no output', async () => {
    const condition = completed({ type: 'switch', nodeName: '필터' });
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
        taskEvent(1, { kind: 'node-start', type: 'switch', name: '필터' }, r1),
        taskEvent(2, { kind: 'switch', left: 0, branch: 'default' }, r1),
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
      await screen.findByText('별도 결과 없이 완료했습니다.'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('log')).toHaveTextContent('Dispatch'),
    );
    await chooseStep(/^필터/);
    expect(await log()).toHaveTextContent('0');
    expect(await log()).toHaveTextContent('선택한 경로');
    expect(await log()).toHaveTextContent('그 외');
    expect(screen.queryByText('별도 결과 없이 완료했습니다.')).toBeNull();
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
    await chooseStep(/^Review 완료 · 1회차$/);
    expect(screen.getByText('No issues')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '다시 시도' }),
    ).toBeInTheDocument();
  });
});

describe('TaskScreen: user input', () => {
  function question(
    composition: CompositionRequest,
    definition?: WorkflowDefinition,
    runs: RunRecord[] = [],
  ) {
    const current = {
      run: 'r1',
      node: 'ask',
      nodeName: 'Review',
      type: 'compose' as const,
      startedAt: START.at,
      composition,
    };
    setup({
      detail: {
        ...taskDetail({
          status: 'action-required',
          reason: 'question',
          current,
        }),
        runs,
        definition,
      },
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'compose', name: 'Review' },
          { run: 'r1', node: 'ask' },
        ),
        taskEvent(
          2,
          { kind: 'compose', question: composition.question },
          { run: 'r1', node: 'ask' },
        ),
      ],
      handlers: {
        'POST /api/tasks/t1/compose': task({
          status: 'finished',
          reason: 'done',
        }),
      },
    });
  }

  it('replaces the step body with previous results and returns to the same task without submitting', async () => {
    question(
      { question: 'Choose a headline', schema: { type: 'string' } },
      undefined,
      [
        completed({
          run: 'prior',
          node: 'pick',
          nodeName: 'Draft',
          result: 'Headline',
        }),
      ],
    );
    const choose = await screen.findByRole('button', {
      name: '선택하기',
    });
    expect(choose).not.toHaveAttribute('aria-haspopup');
    const input = screen.getByRole('textbox', { name: '결과 선택' });
    await userEvent.type(input, 'Edited');
    await userEvent.click(choose);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByRole('heading', { name: '이전 결과에서 선택' }),
    ).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Review' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Draft 완료/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: '결과 확정' })).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: '작업으로 돌아가기' }),
    );
    expect(screen.getByRole('heading', { name: 'Review' })).toBeVisible();
    expect(input).toHaveValue('Edited');
    expect(choose).toHaveFocus();
    await userEvent.click(choose);
    await userEvent.click(
      screen.getByRole('button', { name: 'Draft → 결과 선택' }),
    );
    expect(input).toHaveValue('Headline');
    expect(posted('/api/tasks/t1/compose')).toHaveLength(0);
  });

  it('shows collapsible Markdown instructions before the editable result without loading remote images', async () => {
    question({
      question: [
        '## Review this release?',
        '',
        '[Pull request](https://example.org/pr/39)',
        '',
        '```sh',
        'pnpm test',
        '```',
        '',
        '![Build status](https://example.org/status.png)',
      ].join('\n'),
      schema: { type: 'string', enum: ['Yes', 'No'] },
    });
    const form = within(
      await screen.findByRole('region', { name: '결과 선택' }),
    );
    const guide = screen.getByText('선택 안내');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Review' }),
    ).toAppearBefore(guide);
    const title = screen.getByRole('heading', { name: 'Review this release?' });
    expect(guide).toAppearBefore(title);
    expect(title).toAppearBefore(
      form.getByText('결과 선택', { selector: 'strong' }),
    );
    expect(screen.getByRole('link', { name: 'Pull request' })).toHaveAttribute(
      'href',
      'https://example.org/pr/39',
    );
    expect(screen.getByRole('button', { name: '코드 복사' })).toBeVisible();
    const choice = form.getByRole('button', { name: 'Yes' });
    expect(screen.getByText('Build status')).toAppearBefore(choice);
    expect(screen.queryByRole('img')).toBeNull();
    await userEvent.click(choice);
    await userEvent.click(guide);
    expect(title).not.toBeVisible();
    expect(choice).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '결과 확정' })).toBeEnabled();
  });

  it('renders recorded composition instructions as Markdown and copies the original source', async () => {
    const step = { run: 'r1', node: 'ask' };
    const source = 'Review **this release**?';
    const record = completed({ ...step, type: 'compose', result: 'Yes' });
    setup({
      detail: {
        ...taskDetail({ status: 'finished', reason: 'done', current: record }),
        runs: [record],
      },
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'compose', name: 'Review' },
          step,
        ),
        taskEvent(2, { kind: 'compose', question: source }, step),
      ],
    });
    const history = within(await log());
    expect(
      await history.findByText('this release', { selector: 'strong' }),
    ).toBeVisible();
    const user = userEvent.setup();
    await user.click(history.getByRole('button', { name: '선택 안내 복사' }));
    expect(await navigator.clipboard.readText()).toBe(source);
  });

  it('keeps field labels and file pointers in the result and switches to the original JSON from the header', async () => {
    const user = userEvent.setup();
    const step = { run: 'r1', node: 'pick' };
    const file = {
      id: 'f1',
      name: 'Cover',
      path: 'output/cover.jpg',
      filename: 'cover.jpg',
      mediaType: 'image/jpeg',
      size: 13,
      pointer: '/art~1main~0/0',
    };
    const result = {
      'art/main~': [{ id: 'f1', name: 'Cover', path: 'output/cover.jpg' }],
      caption: 'Morning',
      extra: false,
    };
    const record = completed({
      ...step,
      type: 'compose',
      result,
      files: [file],
    });
    setup({
      detail: {
        ...taskDetail({ status: 'finished', reason: 'done', current: record }),
        definition: workflowDefinition({
          start: step.node,
          nodes: [
            {
              id: step.node,
              type: 'compose',
              name: 'Select',
              question: 'Pick one',
              output: {
                type: 'object',
                properties: {
                  caption: { type: 'string', title: 'Headline' },
                  'art/main~': { type: 'array', title: 'Art' },
                },
              },
            },
          ],
        }),
        runs: [record],
      },
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'compose', name: 'Select' },
          step,
        ),
        taskEvent(2, { kind: 'compose', question: 'Pick one' }, step),
      ],
    });
    const title = await screen.findByText('Headline', { selector: 'dt' });
    const art = screen.getByText('Art', { selector: 'dt' });
    expect(title).toAppearBefore(art);
    expect(art).toAppearBefore(screen.getByText('extra', { selector: 'dt' }));
    expect(
      within(art.nextElementSibling as HTMLElement).getByRole('button', {
        name: /Cover.*미리보기/,
      }),
    ).toBeVisible();
    const raw = screen.getByRole('button', { name: 'JSON 원문' });
    const copy = screen.getByRole('button', { name: '결과 선택 복사' });
    expect(raw.nextElementSibling).toBe(copy);
    expect(raw).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('JSON 원문')).toBeNull();
    await user.click(raw);
    expect(raw).toHaveAttribute('aria-pressed', 'true');
    const source = document.getElementById(raw.getAttribute('aria-controls')!)!;
    expect(source).toBeVisible();
    expect(source.textContent).toBe(JSON.stringify(result, null, 2));
    expect(title).not.toBeVisible();
    await user.click(copy);
    expect(await navigator.clipboard.readText()).toBe(
      JSON.stringify(result, null, 2),
    );
    await user.click(raw);
    expect(title).toBeVisible();
    expect(source).not.toBeVisible();
    const details = title.closest('details')!;
    await user.click(within(details).getByText('결과 선택'));
    expect(details).not.toHaveAttribute('open');
    await user.click(raw);
    expect(source).toBeVisible();
  });

  it('names the next step from the pinned workflow and only submits on confirmation', async () => {
    question(
      {
        question: 'Proceed?',
        schema: { type: 'string', enum: ['Yes', 'No'] },
      },
      workflowDefinition({
        start: 'ask',
        nodes: [
          { id: 'ask', type: 'compose', name: 'Review', question: 'Proceed?' },
          {
            id: 'finish',
            type: 'end',
            name: 'Prepare release',
            outcome: 'done',
            result: 'ask',
          },
        ],
        edges: [{ from: 'ask', to: 'finish' }],
      }),
    );
    const submit = await screen.findByRole('button', { name: '확정하고 전달' });
    expect(screen.getByText('Prepare release')).toBeVisible();
    expect(submit).toBeDisabled();
    expect(screen.getAllByText('Proceed?')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(posted('/api/tasks/t1/compose')).toHaveLength(0);
    await userEvent.click(submit);
    await waitFor(() =>
      expect(posted('/api/tasks/t1/compose')[0]?.body).toEqual({
        run: 'r1',
        draft: { value: 'Yes' },
      }),
    );
    expect(posted('/api/tasks/t1/message')).toHaveLength(0);
  });

  it('keeps the review guide and execution history separate from the persistent step heading', async () => {
    const step = { run: 'v1', node: 'inspect' };
    const round = { loop: 'inspect', number: 1 };
    const source =
      'Check **the cover**.\n\n![Cover](https://example.org/cover.jpg)';
    const current = {
      ...step,
      nodeName: 'Review cover',
      round,
      startedAt: START.at,
      type: 'review' as const,
      review: { question: source, start: 'make' },
    };
    setup({
      detail: {
        ...taskDetail({
          status: 'action-required',
          reason: 'question',
          current,
        }),
        runs: [
          completed({ node: 'make', run: 'r1', round, result: 'Cover design' }),
        ],
      },
      events: [
        taskEvent(
          1,
          { kind: 'node-start', type: 'review', name: current.nodeName },
          step,
        ),
        taskEvent(2, { kind: 'review', question: source }, step),
        taskEvent(
          3,
          { kind: 'status', status: 'action-required', reason: 'question' },
          step,
        ),
      ],
    });
    const title = await screen.findByRole('heading', {
      name: current.nodeName,
      level: 2,
    });
    const viewer = screen.getByRole('region', { name: '미리보기' });
    const guide = screen.getByText('검토 안내');
    const phrase = screen.getByText('the cover', { selector: 'strong' });
    expect(title.closest('header')).toHaveTextContent('1회차');
    expect(title.closest('header')).not.toContainElement(guide);
    expect(title).toAppearBefore(guide);
    expect(phrase).toAppearBefore(viewer);
    expect(viewer).toAppearBefore(
      await screen.findByText('상태 변경 및 실행 기록 1건'),
    );
    expect(screen.queryByRole('img')).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '검토 안내 복사' }));
    expect(await navigator.clipboard.readText()).toBe(source);
    await user.click(guide);
    expect(phrase).not.toBeVisible();
    expect(viewer).toBeVisible();
    expect(screen.getByRole('button', { name: '검토 완료' })).toBeEnabled();
  });

  it('reviews each round inside task details and keeps the live draft separate from the read-only history', async () => {
    const round = { loop: 'inspect', number: 1 };
    const next = { ...round, number: 2 };
    const run: RunRecord = {
      run: 'r1',
      node: 'make',
      nodeName: 'Make',
      type: 'agent',
      status: 'done',
      startedAt: START.at,
      endedAt: START.at,
      round,
      result: { title: 'First value', caption: 'Old caption' },
    };
    const current = {
      run: 'v2',
      node: 'inspect',
      nodeName: 'Check',
      type: 'review' as const,
      round: next,
      startedAt: START.at,
      review: { question: 'Check these results', start: 'make' },
    };
    setup({
      detail: {
        ...taskDetail({
          status: 'action-required',
          reason: 'question',
          current,
        }),
        runs: [
          run,
          {
            ...run,
            run: 'v1',
            node: 'inspect',
            nodeName: 'Check',
            type: 'review',
            result: undefined,
            repeat: {
              targets: [
                {
                  ref: { runID: 'r1', path: '/caption' },
                  message: 'Earlier feedback',
                  location: { kind: 'text', start: 0, end: 3, quote: 'Old' },
                },
              ],
            },
          },
          {
            ...run,
            run: 'r2',
            round: next,
            result: { caption: 'New caption', title: 'New title' },
          },
        ],
      },
      events: [],
    });
    const field = () => screen.getByRole('textbox', { name: '코멘트 작성' });
    const whole = () =>
      userEvent.click(
        screen.getByRole('button', { name: '항목에 코멘트 남기기' }),
      );
    await screen.findByText('Check these results');
    expect(
      screen.getByRole('complementary', { name: '작업 상세' }),
    ).toBeVisible();
    expect(screen.getByRole('navigation', { name: '실행 단계' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '검토 화면 열기' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'title 열기' }));
    await whole();
    await userEvent.type(field(), 'A comment{Enter}');
    await whole();
    await userEvent.type(field(), 'Still writing');
    await chooseStep(/^Check 완료 · 1회차/);
    const heading = screen.getByRole('heading', { name: 'Check', level: 2 });
    expect(heading.closest('header')).toHaveTextContent('1회차');
    expect(screen.queryByText('검토 안내')).toBeNull();
    const old = screen.getByText('Old', { selector: 'mark' });
    expect(old).toBeVisible();
    const preview = () =>
      within(screen.getByRole('region', { name: '미리보기' }));
    expect(preview().queryByText('Earlier feedback')).toBeNull();
    await userEvent.click(old);
    expect(preview().getByText('Earlier feedback')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(
      screen.queryByRole('button', { name: '항목에 코멘트 남기기' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: '검토 완료' })).toBeNull();
    expect(screen.queryByRole('button', { name: '코멘트 1 삭제' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(preview().queryByText('Earlier feedback')).toBeNull();
    expect(window.location.hash).toBe('#/workflows/pr-review/tasks/t1');
    await userEvent.click(
      screen.getByRole('button', { name: '현재 단계로 돌아가기' }),
    );
    expect(screen.getByRole('button', { name: 'title 열기' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(field()).toHaveValue('Still writing');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: '코멘트 작성' })).toBeNull();
    const instruction = screen.getByRole('textbox', { name: '요청 내용' });
    await userEvent.type(instruction, 'Keep this draft{Escape}');
    expect(instruction).not.toHaveFocus();
    expect(instruction).toHaveValue('Keep this draft');
    expect(window.location.hash).toBe('#/workflows/pr-review/tasks/t1');
    await userEvent.click(
      screen.getByRole('button', { name: 'title · A comment' }),
    );
    expect(preview().getByText('A comment')).toBeVisible();
    expect(posted('/api/tasks/t1/review')).toHaveLength(0);
  });

  it('leaves the active field on Escape before leaving the unfinished composition', async () => {
    question({ question: 'Comments?', schema: { type: 'string' } });
    const input = await screen.findByRole('textbox', { name: '결과 선택' });
    await userEvent.type(input, 'Keep this answer');
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 229 });
    expect(input).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(input).not.toHaveFocus();
    expect(input).toHaveValue('Keep this answer');
    expect(window.location.hash).toBe('#/workflows/pr-review/tasks/t1');
    expect(posted('/api/tasks/t1/compose')).toHaveLength(0);
  });

  it('retains a modified answer while reviewing the task input', async () => {
    question({
      question: 'Comments?',
      schema: { type: 'string', pattern: '\\S' },
      draft: { value: 'Draft' },
    });
    const input = await screen.findByDisplayValue('Draft');
    fireEvent.change(input, { target: { value: '  ' } });
    expect(screen.getByRole('button', { name: '결과 확정' })).toBeDisabled();
    fireEvent.change(input, { target: { value: 'Updated' } });
    await chooseStep(/^작업 요청/);
    await userEvent.click(
      screen.getByRole('button', { name: '현재 단계로 돌아가기' }),
    );
    expect(screen.getByDisplayValue('Updated')).toBeInTheDocument();
  });
});
