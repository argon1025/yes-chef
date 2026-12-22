import type { QueryClient } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskRecord, WorkflowDetail } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { queryKeys } from '../../api/keys';
import { remeasure, stubFlowDom, waitForGraph } from '../../graph/testing';
import { json, stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentRun,
  reviewDefinition,
  task,
  workflowDetail,
} from '../../test/records';
import { WorkflowDetailScreen } from './WorkflowDetailScreen';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

const DETAIL = 'GET /api/workflows/pr-review';
const TASKS = 'GET /api/tasks?workflow=pr-review';

function setup({
  detail = workflowDetail({ definition: reviewDefinition() }),
  tasks = [],
  handlers = {},
}: {
  detail?: WorkflowDetail | (() => unknown);
  tasks?: TaskRecord[] | (() => unknown);
  handlers?: Record<string, unknown>;
} = {}) {
  const requests = stubFetch({ [DETAIL]: detail, [TASKS]: tasks, ...handlers });
  renderWithClient(
    <WorkflowDetailScreen id="pr-review" renderTask={() => null} />,
    client,
  );
  return requests;
}

/** In jsdom, the graph is rendered as a list of nodes */
const nodeList = () => screen.findByRole('list', { name: '노드 목록' });

/** From the node list, draw a line for each node. The list of tasks under each node is also included in that line */
const nodeItem = async (name: string) =>
  within(await nodeList())
    .getByRole('button', { name })
    .closest('li') as HTMLElement;

/** Tasks residing on a node */
function at(node: string, patch: Partial<TaskRecord> = {}): TaskRecord {
  return task({ current: agentRun({ node }), ...patch });
}

describe('keeps the header visible in WorkflowDetailScreen', () => {
  it('keeps workflow name and ID, trigger, and edit link visible with no notification if no issues', async () => {
    setup();

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'PR review',
    });
    expect(heading).toHaveTextContent('PR review pr-review');
    expect(screen.getByRole('link', { name: '수정' })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/edit',
    );
    expect(
      screen.getByRole('button', { name: '직접 트리거' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /오류|경고/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps the workflow summary and controls in place when the task list is toggled by keyboard', async () => {
    setup();
    const toggle = await screen.findByRole('button', { name: '작업 목록' });
    const title = screen.getByRole('heading', { name: 'PR review' });
    const trigger = screen.getByRole('button', { name: '직접 트리거' });
    const edit = screen.getByRole('link', { name: '수정' });
    const summary = 'pr-review · 노드 4개 · 트리거 1개';
    expect(title).toHaveTextContent(summary);
    expect(toggle).toHaveAttribute('title', '작업 목록 펼치기');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    toggle.focus();
    await userEvent.keyboard('{Enter}');
    const panel = screen.getByRole('complementary', { name: '작업 목록' });
    expect(toggle).toHaveAttribute('aria-controls', panel.id);
    expect(toggle).toHaveAttribute('title', '작업 목록 접기');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(title).toHaveTextContent(summary);
    expect(panel).toBeVisible();
    await userEvent.keyboard(' ');
    expect(panel).not.toBeVisible();
    expect(toggle).toHaveFocus();
    expect(title).toHaveTextContent(summary);
    expect(trigger).toBeVisible();
    expect(edit).toBeVisible();
  });

  it('keeps definition error and warning counts visible, expands to show node and content, also displays in graph', async () => {
    setup({
      detail: workflowDetail({
        definition: reviewDefinition(),
        errors: [
          {
            code: 'unknown-agent',
            path: ['agent'],
            params: { agent: 'x' },
            message: 'Unregistered agent: x',
            node: 'n3',
          },
        ],
        warnings: [
          {
            path: ['inputs', 'text'],
            code: 'ref-maybe-missing',
            params: { ref: 'Fix' },
            message: 'Value may be missing',
            node: 'n4',
          },
          {
            code: 'no-trigger',
            path: ['triggers'],
            message: 'Add a trigger before creating tasks.',
          },
        ],
      }),
    });

    const toggle = await screen.findByRole('button', {
      name: '오류 1개, 경고 2개',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.getByText(/오류가 있는 노드를 실행하면 작업이 중단될 수 있습니다/),
    ).toBeInTheDocument();

    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const items = within(
      screen.getByRole('list', { name: '오류 1개, 경고 2개' }),
    ).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent(
      '오류노드 Fix등록되지 않은 에이전트입니다. x',
    );
    expect(items[1]).toHaveTextContent(
      '경고노드 Report일부 경로에서 참조한 노드를 건너뛰면 작업이 중단됩니다. Fix',
    );
    expect(items[2]).toHaveTextContent(
      '경고작업을 만들려면 트리거를 추가하세요.',
    );

    const nodes = within(await nodeList()).getAllByRole('listitem');
    expect(nodes.map((node) => node.getAttribute('data-mark'))).toEqual([
      null,
      null,
      'error',
      'warning',
    ]);
    // The warning about the absence of a trigger is shown in the start block.
    expect(
      screen.getByRole('button', { name: '시작 블록, 트리거 1개' }),
    ).toHaveAttribute('data-mark', 'warning');
  });

  it('returns trigger name instead of ID, or the start method name if no trigger is present', async () => {
    setup({
      detail: workflowDetail({
        definition: reviewDefinition({
          triggers: [
            { id: 'trigger_k3f9x2ab', on: 'cron', cron: '99 * * * *' },
          ],
        }),
        errors: [
          {
            code: 'cron',
            path: ['cron'],
            message: 'Invalid cron expression.',
            trigger: 'trigger_k3f9x2ab',
          },
        ],
      }),
    });

    await userEvent.click(
      await screen.findByRole('button', { name: '오류 1개' }),
    );

    const item = within(
      screen.getByRole('list', { name: '오류 1개' }),
    ).getByRole('listitem');
    expect(item).toHaveTextContent('트리거 Cron');
    expect(item).not.toHaveTextContent('trigger_k3f9x2ab');
  });
});

describe('returns trigger', () => {
  it('links the new task from the first node after closing the input dialog', async () => {
    setup({
      handlers: {
        'POST /api/workflows/pr-review/tasks': task({
          id: 'new',
          title: 'PR 77',
          current: agentRun({ node: 'n1' }),
        }),
      },
    });
    await nodeList();

    await userEvent.click(screen.getByRole('button', { name: '직접 트리거' }));
    const dialog = screen.getByRole('dialog', { name: '직접 입력' });
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: '입력' }),
      'PR 77',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: '작업 만들기' }),
    );

    expect(
      await within(await nodeItem('Review')).findByRole('link', {
        name: 'PR 77, 실행 중',
      }),
    ).toHaveAttribute('href', '#/workflows/pr-review/tasks/new');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('returns node-by-node task', () => {
  it("keeps matching the first list even when tasks change, maintains user's selected scale", async () => {
    stubFlowDom({
      size: (element) =>
        element.classList.contains('react-flow__node')
          ? {
              width: 280,
              height: element.querySelector('.wd-activity') ? 520 : 164,
            }
          : { width: 1280, height: 400 },
    });
    const request = Promise.withResolvers<TaskRecord[]>();
    setup({ detail: workflowDetail(), tasks: () => request.promise });
    await waitForGraph(3);
    const controls = () =>
      within(screen.getByRole('group', { name: '그래프 조작' }));
    await controls().findByText('100%');
    const tasks = Array.from({ length: 10 }, (_, i) =>
      at('n1', { id: 'task' + i, title: 'PR ' + i }),
    );
    await act(async () => request.resolve(tasks));
    await screen.findByRole('list', { name: 'Review 작업' });
    await remeasure();
    // Excluding 36px from the top and bottom of a 400px screen, nodes and lists are aligned to 520px.
    await waitFor(() =>
      expect(controls().getByText('63%')).toBeInTheDocument(),
    );
    fireEvent.click(controls().getByRole('button', { name: '축소' }));
    await waitFor(() => expect(controls().queryByText('63%')).toBeNull());
    const zoom = controls().getByText(/^[0-9]+%$/).textContent;
    act(() =>
      client.setQueryData(queryKeys.tasks.list({ workflow: 'pr-review' }), []),
    );
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'Review 작업' })).toBeNull(),
    );
    await remeasure();
    expect(controls().getByText(/^[0-9]+%$/).textContent).toBe(zoom);
  });

  it('previews three tasks with attention first and links to all tasks on the node', async () => {
    const active = Array.from({ length: 11 }, (_, i) =>
      at('n1', { id: 'run' + i, title: '실행 ' + i }),
    );
    setup({
      tasks: [
        ...active,
        at('n1', {
          id: 'q',
          title: 'Which branch?',
          status: 'action-required',
          reason: 'question',
          updatedAt: '2021-01-01T00:00:00.000Z',
        }),
        at('n1', {
          id: 'err',
          title: 'Authentication error',
          status: 'stopped',
          reason: 'error',
        }),
        at('n2', {
          id: 'e',
          title: 'Condition error',
          status: 'stopped',
          reason: 'error',
        }),
        at('n4', {
          id: 'done',
          title: 'Completed task',
          status: 'finished',
          reason: 'done',
        }),
      ],
    });
    const list = await screen.findByRole('list', { name: 'Review 작업' });
    const node = await nodeItem('Review');
    expect(node).toContainElement(list);
    const rows = within(list).getAllByRole('link');
    expect(rows).toHaveLength(4);
    expect(rows[3]).toHaveAttribute(
      'href',
      '#/workflows/pr-review/tasks?node=n1',
    );
    expect(rows[3]).toHaveTextContent('외 10개');
    expect(rows[0]).toHaveAccessibleName(
      'Which branch?, 사용자 응답 대기 · 질문',
    );
    expect(rows[0]).toHaveAttribute('href', '#/workflows/pr-review/tasks/q');
    expect(rows[1]).toHaveTextContent('Authentication error');
    expect(rows[2]).toHaveTextContent('실행 중');
    expect(list).toHaveAttribute('data-signal', 'amber');
    expect(
      within(node).queryByText(/진행 중 [0-9]|확인 필요 [0-9]/),
    ).toBeNull();
    expect(within(list).queryByRole('button')).toBeNull();
    const stopped = await nodeItem('Is it mine');
    expect(within(stopped).getByRole('list')).toHaveAttribute(
      'data-signal',
      'red',
    );
    expect(within(stopped).getByRole('link')).toHaveAttribute(
      'data-tone',
      'red',
    );
    expect(within(await nodeItem('Fix')).queryByRole('list')).toBeNull();
    expect(within(await nodeItem('Report')).queryByRole('list')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '작업 목록' }));
    expect(
      screen.getByRole('option', { name: '실행 중 (11)' }),
    ).toBeInTheDocument();
  });

  it('keeps opening task directly without modal, links go straight to task', async () => {
    stubFlowDom();
    setup({
      tasks: [at('n2', { id: 'e', status: 'stopped', reason: 'error' })],
    });
    await screen.findByRole('list', { name: 'Is it mine 작업' });
    await waitForGraph(6);
    const node = screen.getByRole('group', { name: /Is it mine/ });
    const row = await within(node).findByRole('link', { name: /실행 오류/ });
    expect(row.closest('.yc-node-below')).not.toBeNull();
    node.focus();
    fireEvent.click(within(node).getByText('Is it mine'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(row);
    await waitFor(() =>
      expect(window.location.hash).toBe('#/workflows/pr-review/tasks/e'),
    );
    expect(node.closest('.react-flow__node')).not.toHaveClass('selected');
  });

  it('keeps opening different tasks with same title, idle nodes do not glow', async () => {
    setup({
      tasks: [
        at('n1', { id: 'task_xxxx1111', title: 'Research', status: 'queued' }),
        at('n1', {
          id: 'task_xxxx2222',
          title: 'Research',
          status: 'queued',
        }),
        at('n3', { id: 'task_xxxx3333', title: 'Research' }),
      ],
    });
    const list = await screen.findByRole('list', { name: 'Review 작업' });
    const node = await nodeItem('Review');
    const rows = within(list).getAllByRole('link');
    expect(rows.map((row) => row.getAttribute('href'))).toEqual([
      '#/workflows/pr-review/tasks/task_xxxx1111',
      '#/workflows/pr-review/tasks/task_xxxx2222',
    ]);
    expect(list).not.toHaveAttribute('data-signal');
    expect(list).not.toHaveTextContent(/#|task_/);
    expect(node.querySelector('.w-spin')).toBeNull();
    const next = within(await nodeItem('Fix')).getByRole('list');
    expect(next).toHaveAttribute('data-signal', 'blue');
    expect(next.querySelector('.w-spin')).toBeInTheDocument();
  });

  it('shows the graph and active cards together with queued tasks also on the start node', async () => {
    setup({
      tasks: [
        at('n1'),
        task({ id: 'q', title: 'Waiting', status: 'queued' }),
        task({
          id: 'f',
          title: 'Finished',
          status: 'finished',
          reason: 'done',
        }),
      ],
    });
    const toggle = await screen.findByRole('button', { name: '작업 목록' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      document.getElementById(toggle.getAttribute('aria-controls')!),
    ).toBeEmptyDOMElement();
    expect(screen.queryByRole('link', { name: '진행 중인 작업' })).toBeNull();
    await userEvent.click(toggle);
    const sidebar = within(
      screen.getByRole('complementary', { name: '작업 목록' }),
    );
    const active = sidebar.getByRole('link', { name: '진행 중인 작업' });
    expect(active).toHaveAttribute('href', '#/workflows/pr-review/tasks');
    expect(active).toHaveTextContent(/진행 중인 작업\s*2/);
    expect(sidebar.getByRole('link', { name: '히스토리' })).toHaveTextContent(
      /히스토리\s*1/,
    );
    expect(active).toHaveAttribute('aria-current', 'page');
    expect(sidebar.queryByRole('link', { name: '상세' })).toBeNull();
    const cards = within(sidebar.getByRole('list', { name: '진행 중인 작업' }));
    expect(cards.getAllByRole('link')).toHaveLength(2);
    expect(cards.getByRole('link', { name: 'Waiting' })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/tasks/q',
    );
    expect(cards.getByRole('link', { name: 'PR 123' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(screen.queryByRole('link', { name: '워크플로 그래프' })).toBeNull();
    expect(await nodeList()).toBeVisible();
    const queued = await screen.findByRole('list', { name: '시작 작업' });
    expect(
      within(queued).getByRole('link', { name: /Waiting/ }),
    ).toHaveAttribute('href', '#/workflows/pr-review/tasks/q');
    expect(screen.queryByText('Finished')).toBeNull();
  });

  it('keeps one running task in view when a node has several pending replies', async () => {
    setup({
      tasks: [
        at('n1', { id: 'run', title: 'Running' }),
        ...[1, 2, 3].map((n) =>
          at('n1', {
            id: 'q' + n,
            title: 'Question ' + n,
            status: 'action-required',
            reason: 'question',
          }),
        ),
      ],
    });
    const list = within(
      await screen.findByRole('list', { name: 'Review 작업' }),
    );
    expect(list.getAllByRole('link', { name: /^Question/ })).toHaveLength(2);
    expect(list.getByRole('link', { name: /Running/ })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/tasks/run',
    );
  });

  it("keeps the departure node from appearing and updates the arrival node's border and list", async () => {
    setup({ tasks: [at('n1', { id: 't1', title: 'PR-12' })] });
    await screen.findByRole('list', { name: 'Review 작업' });

    act(() =>
      client.setQueryData(queryKeys.tasks.list({ workflow: 'pr-review' }), [
        task({
          id: 't1',
          title: 'PR-12',
          status: 'action-required',
          reason: 'question',
          current: agentRun({ node: 'n3', nodeName: 'Fix' }),
        }),
      ]),
    );

    expect(
      await within(await nodeItem('Fix')).findByRole('list'),
    ).toHaveAttribute('data-signal', 'amber');
    expect(within(await nodeItem('Review')).queryByRole('link')).toBeNull();
    const moved = within(await nodeItem('Fix')).getByRole('link', {
      name: /PR-12/,
    });
    expect(moved.querySelector('.w-spin')).toBeNull();
    expect(moved).toHaveAttribute('data-tone', 'amber');
    await userEvent.click(screen.getByRole('button', { name: '작업 목록' }));
    expect(
      within(screen.getByRole('list', { name: '진행 중인 작업' })).getByText(
        '답변 필요',
      ),
    ).toBeInTheDocument();
  });

  it('returns a read-only start block connected to the first node', async () => {
    stubFlowDom();
    setup({
      detail: workflowDetail({
        definition: reviewDefinition({
          triggers: [
            { id: 'manual', on: 'manual' },
            { id: 'nightly', on: 'cron', name: 'Nightly', cron: '0 3 * * *' },
          ],
        }),
      }),
    });
    await waitForGraph(7);

    const block = screen.getByRole('group', {
      name: '시작 블록, 트리거 2개',
    });
    expect(block).toHaveTextContent('항목당 작업 1개');
    expect(
      screen.getByRole('group', { name: '직접 트리거' }),
    ).toHaveTextContent('직접 입력');
    expect(
      screen.getByRole('group', { name: '트리거 Nightly' }),
    ).toHaveTextContent('Nightly0 3 * * *');
    expect(
      screen.getByRole('img', { name: 'Nightly에서 시작까지' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: '시작에서 Review까지' }),
    ).toBeInTheDocument();
    expect(block.querySelector('.react-flow__handle.source')).not.toHaveClass(
      'connectable',
    );
    expect(
      screen.queryByRole('button', { name: '시작 노드 추가' }),
    ).not.toBeInTheDocument();
    // The trigger execution control in the detail view remains unchanged.
    expect(screen.getByRole('button', { name: '트리거' })).toBeInTheDocument();
  });
});

describe('WorkflowDetailScreen: load', () => {
  it('shows loading indicator while loading workflow', () => {
    setup({ detail: () => new Promise(() => {}) });

    expect(
      screen.getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('displays "not found" for missing workflow and shows only a path to the main view', async () => {
    setup({
      detail: () =>
        json(
          {
            error: {
              code: 'NOT_FOUND',
              reason: 'TEST_ERROR',
              message: 'Workflow not found: pr-review',
            },
          },
          404,
        ),
    });

    expect(
      await screen.findByRole('heading', {
        name: '워크플로를 찾을 수 없습니다',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '대시보드로' })).toHaveAttribute(
      'href',
      '#/',
    );
    expect(
      screen.queryByRole('link', { name: '수정' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '트리거' }),
    ).not.toBeInTheDocument();
  });

  it('shows error only when unable to read definition file', async () => {
    setup({
      detail: () =>
        json(
          {
            error: {
              code: 'INVALID',
              reason: 'TEST_ERROR',
              message: 'Could not read JSON',
            },
          },
          422,
        ),
      tasks: [at('n1', { title: 'PR-12' })],
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('정의 파일을 읽을 수 없습니다');
    expect(alert).toHaveTextContent('Could not read JSON');
    expect(
      screen.queryByRole('link', { name: '수정' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '트리거' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('PR-12')).not.toBeInTheDocument();
  });

  it('shows error when unable to load workflow and allows retry', async () => {
    let fail = true;
    setup({
      detail: () =>
        fail
          ? json(
              {
                error: {
                  code: 'INTERNAL',
                  reason: 'TEST_ERROR',
                  message: 'Disk error',
                },
              },
              500,
            )
          : workflowDetail({ definition: reviewDefinition() }),
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('Disk error');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));

    expect(await nodeList()).toBeInTheDocument();
  });

  it('keeps the graph unchanged and shows error when unable to load task list, allowing retry', async () => {
    let fail = true;
    setup({
      tasks: () =>
        fail
          ? json(
              {
                error: {
                  code: 'INTERNAL',
                  reason: 'TEST_ERROR',
                  message: 'Could not read task',
                },
              },
              500,
            )
          : [at('n1', { title: 'PR-12' })],
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '작업 목록을 불러오지 못했습니다. (Could not read task)',
    );
    expect(await nodeList()).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));

    expect(
      await within(await nodeItem('Review')).findByRole('link', {
        name: /^PR-12/,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the graph available while waiting for task counts', async () => {
    setup({ tasks: () => new Promise(() => {}) });
    expect(await nodeList()).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /^(진행 중인 작업|히스토리)/ }),
    ).toBeNull();
  });
});
