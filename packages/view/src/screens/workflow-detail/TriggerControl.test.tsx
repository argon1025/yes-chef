import { indexPlugins } from '../../plugins/model';
import type { QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, within } from '@testing-library/react';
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
import { TriggerControl } from './TriggerControl';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

const manual: TriggerDefinition = { id: 'manual', on: 'manual' };
const list: TriggerDefinition = {
  id: 'prs',
  on: 'manual',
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
  stubFetch({
    'GET /api/tasks?workflow=pr-review': [],
    'GET /api/workflows/pr-review/triggers/prs/list': listState(),
    'GET /api/workflows/pr-review/triggers/reviews/list': listState(),
    'GET /api/workflows/pr-review/triggers/t4/list': listState(),
  });
  renderWithClient(
    <TriggerControl
      plugins={indexPlugins(pluginList())}
      workflowId="pr-review"
      definition={workflowDefinition({ triggers })}
    />,
    client,
  );
  return screen.getByRole('button', {
    name: /^(트리거|직접 트리거|목록 선택)$/,
  });
}

describe('TriggerControl', () => {
  it("refreshes the open window's name and preserves input values when receiving workflow again", async () => {
    const control = (name: string) => (
      <TriggerControl
        plugins={indexPlugins(pluginList())}
        workflowId="pr-review"
        definition={workflowDefinition({ triggers: [{ ...manual, name }] })}
      />
    );
    const { rerender } = renderWithClient(control('Previous name'), client);
    await userEvent.click(screen.getByRole('button', { name: '직접 트리거' }));
    const textbox = screen.getByRole('textbox');
    await userEvent.type(textbox, 'Keep this input');
    rerender(control('New name'));
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      '직접 입력 · New name',
    );
    expect(screen.getByRole('textbox')).toHaveValue('Keep this input');
  });

  it.each([
    ['삭제', [cli]],
    ['호출 방식 변경', [{ ...cli, id: manual.id }]],
    ['목록으로 변경', [{ ...list, id: manual.id }]],
    ['모든 트리거 삭제', []],
  ] as const)(
    'keeps previous window open after %s of the running trigger',
    async (_, next) => {
      const control = (triggers: readonly TriggerDefinition[]) => (
        <TriggerControl
          plugins={indexPlugins(pluginList())}
          workflowId="pr-review"
          definition={workflowDefinition({ triggers: [...triggers] })}
        />
      );
      const { rerender } = renderWithClient(control([manual]), client);
      await userEvent.click(
        screen.getByRole('button', { name: '직접 트리거' }),
      );
      expect(screen.getByRole('dialog')).toHaveAccessibleName('직접 입력');
      rerender(control(next));
      expect(screen.queryByRole('dialog')).toBeNull();
      rerender(control([manual]));
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it('shows the trigger type and name and copies the command and cron expression', async () => {
    const user = userEvent.setup();
    const button = setup([cron, manual, cli, list]);
    expect(button).toHaveAttribute('aria-expanded', 'false');

    await user.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('dialog', { name: '트리거' });
    expect(
      within(panel)
        .getAllByRole('button')
        .map((item) => item.getAttribute('aria-label') ?? item.textContent),
    ).toEqual(['직접 입력', '목록 선택 My PRs', 'cron 표현식 복사', '복사']);
    // Focus on the initial selection
    expect(
      within(panel).getByRole('button', { name: '직접 입력' }),
    ).toHaveFocus();
    expect(panel).toHaveTextContent('Cron Nightly');
    expect(within(panel).getByText('0 3 * * *')).toBeInTheDocument();
    // A trigger without a name only sees the type instead of an ID
    expect(panel).toHaveTextContent('CLI 호출');
    expect(panel).not.toHaveTextContent('CLI 호출 cli');
    expect(
      within(panel).getByText('yes-chef trigger pr-review'),
    ).toBeInTheDocument();

    await user.click(
      within(panel).getByRole('button', { name: 'cron 표현식 복사' }),
    );
    expect(await navigator.clipboard.readText()).toBe('0 3 * * *');
    await user.click(within(panel).getByRole('button', { name: '복사' }));

    expect(await navigator.clipboard.readText()).toBe(
      'yes-chef trigger pr-review',
    );
    expect(
      within(panel).getByRole('button', { name: '복사했습니다' }),
    ).toBeInTheDocument();
  });

  it("closes the list and opens the trigger's window when selecting a trigger, returns focus to button on close", async () => {
    const button = setup([manual, list]);
    await userEvent.click(button);

    await userEvent.click(
      screen.getByRole('button', { name: '목록 선택 My PRs' }),
    );

    expect(
      screen.queryByRole('dialog', { name: '트리거' }),
    ).not.toBeInTheDocument();
    const dialog = screen.getByRole('dialog', {
      name: '목록 선택 · My PRs',
    });
    await userEvent.click(within(dialog).getByRole('button', { name: '닫기' }));

    expect(
      screen.queryByRole('dialog', { name: /목록 선택/ }),
    ).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('shows period for Cron list and allows selection to execute', async () => {
    const button = setup([cronList]);

    await userEvent.click(button);

    const panel = screen.getByRole('dialog', { name: '트리거' });
    expect(panel).toHaveTextContent('Cron Review request');
    expect(within(panel).getByText('*/5 * * * *')).toBeInTheDocument();
    await userEvent.click(
      within(panel).getByRole('button', { name: '목록 선택 Review request' }),
    );

    expect(
      screen.getByRole('dialog', { name: '목록 선택 · Review request' }),
    ).toBeInTheDocument();
  });

  it('returns a display name and source list with the data source name and plugin icon', async () => {
    const button = setup([manual, listTrigger({ name: undefined })]);

    await userEvent.click(button);

    const row = await screen.findByRole('button', {
      name: '목록 선택 새 메시지',
    });
    expect(row.querySelector('img')).toHaveAttribute(
      'src',
      '/api/plugins/telegram/icon',
    );
    // Do not attach an icon if there is a separate name or the list source is not a data source
    expect(
      screen
        .getByRole('button', { name: '직접 입력' })
        .querySelector('img, svg'),
    ).toBeNull();

    await userEvent.click(row);

    expect(
      screen.getByRole('dialog', { name: '목록 선택 · 새 메시지' }),
    ).toBeInTheDocument();
  });

  it('returns a single input trigger and opens the window immediately on click', async () => {
    const button = setup([manual]);
    expect(button).toHaveAccessibleName('직접 트리거');
    expect(button).not.toHaveAttribute('aria-expanded');

    await userEvent.click(button);

    expect(
      screen.getByRole('dialog', { name: '직접 입력' }),
    ).toBeInTheDocument();
  });

  it('keeps only the reason and how to trigger visible when no trigger is present', async () => {
    const button = setup([cli, cron]);

    await userEvent.click(button);

    const panel = screen.getByRole('dialog', { name: '트리거' });
    expect(panel).toHaveTextContent(
      '직접 입력이나 목록 선택으로 실행할 수 있는 트리거가 없습니다.',
    );
    expect(within(panel).getAllByRole('button')).toHaveLength(2); // Copy command and cron expression
    expect(
      within(panel).getByText('yes-chef trigger pr-review'),
    ).toBeInTheDocument();
    expect(within(panel).getByText('0 3 * * *')).toBeInTheDocument();
  });

  it('keeps the reason visible when no trigger is present and disables the button', () => {
    const button = setup([]);

    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(
      '트리거가 없어 작업을 만들 수 없습니다.',
    );
  });

  it('keeps the list closed on Escape and returns focus to the button, closes on outside click', async () => {
    const button = setup([manual, cli]);

    await userEvent.click(button);
    await userEvent.keyboard('{Escape}');

    expect(
      screen.queryByRole('dialog', { name: '트리거' }),
    ).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    await userEvent.click(button);
    fireEvent.pointerDown(document.body);

    expect(
      screen.queryByRole('dialog', { name: '트리거' }),
    ).not.toBeInTheDocument();
  });
});
