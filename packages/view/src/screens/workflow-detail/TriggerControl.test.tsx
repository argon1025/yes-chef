import { indexPlugins } from '../../plugins/model';
import type { QueryClient } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TriggerDefinition } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  listState,
  listTrigger,
  pluginList,
  workflowDefinition,
} from '../../test/records';
import { triggerNodes } from '../../workflow';
import { useWorkflowTriggers } from './TriggerControl';

function Cards(props: Parameters<typeof useWorkflowTriggers>[0]) {
  const { renderTrigger, dialog, control } = useWorkflowTriggers(props);
  return (
    <>
      {control}
      {props.definition &&
        triggerNodes(props.definition).map(({ id }) => (
          <div key={id} role="group" aria-label={id}>
            {renderTrigger(id)}
          </div>
        ))}
      {dialog}
    </>
  );
}

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

const manual: TriggerDefinition = { id: 'manual', on: 'manual' };
const list: TriggerDefinition = {
  id: 'prs',
  on: 'list',
  name: 'My PRs',
  from: { agent: { agent: 'claude', model: 'sonnet', prompt: 'Find PRs' } },
};
const cli: TriggerDefinition = { id: 'cli', on: 'cli' };
const cron: TriggerDefinition = {
  id: 'nightly',
  on: 'cron',
  name: 'Nightly',
  cron: '0 3 * * *',
};
const cronList: TriggerDefinition = {
  id: 'reviews',
  on: 'cron',
  name: 'Review request',
  cron: '*/5 * * * *',
  from: { values: ['PR-1', 'PR-2'] },
};

function setup(triggers: TriggerDefinition[]) {
  const requests = stubFetch({
    'GET /api/tasks?workflow=pr-review': [],
    'GET /api/workflows/pr-review/cron': [],
    'GET /api/workflows/pr-review/triggers/prs/list': listState(),
    'GET /api/workflows/pr-review/triggers/reviews/list': listState(),
    'GET /api/workflows/pr-review/triggers/t4/list': listState(),
  });
  renderWithClient(
    <Cards
      plugins={indexPlugins(pluginList())}
      workflowId="pr-review"
      definition={workflowDefinition({ triggers })}
    />,
    client,
  );
  return requests;
}

describe('trigger cards', () => {
  it('renders a distinct CLI command for each named CLI entry', async () => {
    setup([
      { ...cli, id: 'review', name: 'Review' },
      { ...cli, id: 'deploy', name: 'Deploy' },
    ]);
    for (const id of ['review', 'deploy'])
      expect(
        screen.getByText('yes-chef trigger pr-review --trigger ' + id),
      ).toBeVisible();
    expect(screen.getByRole('button', { name: '바로 실행' })).toBeDisabled();
  });

  it("refreshes the open window's name and preserves input values when receiving workflow again", async () => {
    const control = (name: string) => (
      <Cards
        plugins={indexPlugins(pluginList())}
        workflowId="pr-review"
        definition={workflowDefinition({ triggers: [{ ...manual, name }] })}
      />
    );
    const { rerender } = renderWithClient(control('Previous name'), client);
    await userEvent.click(
      screen.getByRole('button', { name: '입력해서 시작' }),
    );
    const textbox = screen.getByRole('textbox');
    await userEvent.type(textbox, 'Keep this input');
    rerender(control('New name'));
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'New name · 직접 입력',
    );
    expect(screen.getByRole('textbox')).toHaveValue('Keep this input');
  });

  it.each([
    ['삭제', [cli]],
    ['호출 방식 변경', [{ ...cli, id: manual.id }]],
    ['목록으로 변경', [{ ...list, id: manual.id }]],
    ['모든 트리거 삭제', []],
  ] as const)(
    'closes the active window after %s of the running trigger',
    async (_, next) => {
      const control = (triggers: readonly TriggerDefinition[]) => (
        <Cards
          plugins={indexPlugins(pluginList())}
          workflowId="pr-review"
          definition={workflowDefinition({ triggers: [...triggers] })}
        />
      );
      const { rerender } = renderWithClient(control([manual]), client);
      await userEvent.click(
        screen.getByRole('button', { name: '입력해서 시작' }),
      );
      expect(screen.getByRole('dialog')).toHaveAccessibleName('직접 입력');
      rerender(control(next));
      expect(screen.queryByRole('dialog')).toBeNull();
      rerender(control([manual]));
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it('renders exactly one action per trigger, no picker for scheduled sources, and a copyable command', async () => {
    const user = userEvent.setup();
    setup([cron, manual, list, cli, cronList]);
    expect(screen.getByRole('button', { name: '바로 실행' })).toBeEnabled();
    expect(
      screen.getAllByRole('button', { name: '목록에서 시작' }),
    ).toHaveLength(1);
    expect(
      within(
        screen.getByRole('group', { name: '@trigger:reviews' }),
      ).queryByRole('button', { name: '목록에서 시작' }),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'CLI 명령어 복사' }));
    expect(await navigator.clipboard.readText()).toBe(
      'yes-chef trigger pr-review',
    );
  });

  it('uses distinct titles and IDs when several lists and manual inputs are present', async () => {
    const user = userEvent.setup();
    const requests = setup([
      manual,
      { ...manual, id: 'two' },
      list,
      { ...list, id: 'reviews' },
      listTrigger({ name: undefined }),
    ]);
    const buttons = screen.getAllByRole('button', { name: '목록에서 시작' });
    expect(buttons).toHaveLength(3);
    expect(buttons[1]).toHaveAccessibleDescription('My PRs 2 · 목록 선택');
    await user.click(buttons[1]!);
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'My PRs 2 · 목록 선택',
    );
    expect(requests.map((r) => r.url)).toContain(
      '/api/workflows/pr-review/triggers/reviews/list',
    );
    expect(requests.map((r) => r.url)).not.toContain(
      '/api/workflows/pr-review/triggers/prs/list',
    );
    await user.keyboard('{Escape}');
    expect(buttons[1]).toHaveFocus();
    await user.click(buttons[2]!);
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      '새 메시지 · 목록 선택',
    );
    await user.keyboard('{Escape}');
    await user.click(
      screen.getAllByRole('button', { name: '입력해서 시작' })[1]!,
    );
    expect(screen.getByRole('dialog')).toHaveAccessibleName('직접 입력 2');
    expect(requests.some((r) => r.url.endsWith('/cron'))).toBe(false);
  });

  it('shows names above their action and excludes scheduled lists and CLI from the header', async () => {
    const user = userEvent.setup();
    setup([
      { ...manual, name: 'PR 번호' },
      { ...manual, id: 'task', name: '이슈 번호' },
      list,
      listTrigger({ name: '팀 PR' }),
      cronList,
      cli,
    ]);
    const button = screen.getByRole('button', { name: '바로 실행' });
    await user.click(button);
    const menu = screen.getByRole('menu', { name: '바로 실행' });
    const rows = within(menu).getAllByRole('menuitem');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'PR 번호',
      '이슈 번호',
      'My PRs',
      '팀 PR',
    ]);
    expect(rows[0]).toHaveFocus();
    expect(rows[0]).toHaveAccessibleDescription('직접 입력');
    expect(rows[3]).toHaveAccessibleDescription('목록 선택');
    expect(menu).not.toHaveTextContent(/CLI|Cron|Review request/);
    await user.keyboard('{End}{Enter}');
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      '팀 PR · 목록 선택',
    );
    await user.keyboard('{Escape}');
    expect(button).toHaveFocus();
    await user.click(button);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      '이슈 번호 · 직접 입력',
    );
  });

  it('does not expose any manual entry for scheduled sources or CLI', () => {
    setup([cli, cron, cronList]);
    expect(screen.getByRole('button', { name: '바로 실행' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '목록에서 시작' })).toBeNull();
  });

  it('opens the sole picker directly from the header', async () => {
    setup([list, cli, cronList]);
    const button = screen.getByRole('button', { name: '바로 실행' });
    await userEvent.click(button);
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'My PRs · 목록 선택',
    );
  });
});
