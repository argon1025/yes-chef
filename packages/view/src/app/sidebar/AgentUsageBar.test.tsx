import type { AgentUsage } from '@yes-chef/core/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { I18nProvider } from '../../i18n';
import { apiError, stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { AgentUsageBar } from './AgentUsageBar';

const claude = 'GET /api/agents/claude/usage';
const codex = 'GET /api/agents/codex/usage';
const reset = '2026-12-26T06:00:00.000Z';
const weekly: AgentUsage = {
  plan: 'self_serve_business_prolite',
  windows: [{ minutes: 10_080, usedPercent: 12, resetsAt: reset }],
};
const both: AgentUsage = {
  plan: 'team',
  windows: [
    { minutes: 300, usedPercent: 0, resetsAt: null },
    { minutes: 10_080, usedPercent: 27, resetsAt: reset },
    { minutes: 10_080, usedPercent: 99, resetsAt: reset, model: 'Fable' },
  ],
};

it('aligns available account limits by duration and keeps model-specific limits in the details', async () => {
  const user = userEvent.setup();
  const read = vi.fn().mockResolvedValueOnce(both).mockResolvedValue(null);
  stubFetch({ [claude]: read, [codex]: weekly });
  renderWithClient(<AgentUsageBar compact={false} />, createQueryClient());
  const trigger = await screen.findByRole('button', {
    name: '사용량, 남은 한도, Claude · 5시간 100% · 주간 73%, Codex · 주간 88%',
  });
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(within(trigger).getByText('—')).toBeVisible();
  expect(trigger).not.toHaveTextContent('%');
  expect(trigger).toHaveAttribute('title', '사용량 상세 보기');
  expect(trigger.querySelectorAll('.w-usage-meter')).toHaveLength(3);
  expect(screen.queryByText('Fable')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(trigger);
  const panel = within(screen.getByRole('dialog', { name: '사용량' }));
  expect(panel.getByText(/Self Serve Business Prolite/)).toBeVisible();
  expect(panel.getByText(/Team/)).toBeVisible();
  expect(panel.getByText('Fable')).toBeVisible();
  expect(panel.getByText('1%')).toBeVisible();
  expect(panel.getByText('88%')).toBeVisible();
  expect(panel.getAllByTitle(/초기화/)).toHaveLength(3);
  await user.click(panel.getByRole('button', { name: '사용량 새로고침' }));
  await waitFor(() =>
    expect(trigger).toHaveAccessibleName('사용량, 남은 한도, Codex · 주간 88%'),
  );
  expect(screen.queryByText('Claude')).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  await user.keyboard('{Escape}');
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

it('keeps only provider marks and remaining bars in the narrow sidebar', async () => {
  stubFetch({ [claude]: both, [codex]: weekly });
  renderWithClient(<AgentUsageBar compact />, createQueryClient());
  const trigger = await screen.findByRole('button', {
    name: /Claude · 5시간 100% · 주간 73%, Codex · 주간 88%/,
  });
  expect(trigger.textContent).toBe('');
  expect(trigger.querySelectorAll('[data-agent-icon]')).toHaveLength(2);
  const bars = trigger.querySelectorAll<HTMLElement>('.w-usage-meter > span');
  expect(Array.from(bars, (bar) => bar.style.width)).toEqual([
    '100%',
    '73%',
    '88%',
  ]);
  await userEvent.click(trigger);
  expect(screen.getByText('Fable')).toBeVisible();
  await userEvent.click(trigger);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows only the detected provider while another request is pending or fails', async () => {
  const pending = Promise.withResolvers<Response>();
  stubFetch({ [claude]: () => pending.promise, [codex]: weekly });
  const client = createQueryClient();
  renderWithClient(
    <I18nProvider language="en">
      <AgentUsageBar compact={false} />
    </I18nProvider>,
    client,
  );
  const trigger = await screen.findByRole('button', {
    name: 'Usage, Remaining, Codex · Weekly 88%',
  });
  pending.resolve(apiError('INTERNAL', 'Disconnected', 500));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(trigger).toHaveAccessibleName('Usage, Remaining, Codex · Weekly 88%');
  await userEvent.click(trigger);
  expect(screen.queryByText('Claude')).toBeNull();
  expect(screen.queryByText('Disconnected')).toBeNull();
});

it('omits the whole section when neither provider has account limits', async () => {
  const client = createQueryClient();
  stubFetch({ [claude]: null, [codex]: null });
  const view = renderWithClient(<AgentUsageBar compact={false} />, client);
  expect(view.container).toBeEmptyDOMElement();
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(view.container).toBeEmptyDOMElement();
  view.rerender(<AgentUsageBar compact />);
  expect(view.container).toBeEmptyDOMElement();
});

it('keeps an exhausted account visible without adding a missing provider', async () => {
  stubFetch({
    [claude]: { windows: [{ minutes: 300, usedPercent: 100, resetsAt: null }] },
    [codex]: null,
  });
  renderWithClient(<AgentUsageBar compact={false} />, createQueryClient());
  const trigger = await screen.findByRole('button', {
    name: '사용량, 남은 한도, Claude · 5시간 0%',
  });
  expect(trigger).not.toHaveTextContent('%');
  expect(trigger.querySelector('.w-usage-meter > span')).toHaveStyle({
    width: '0%',
  });
  expect(screen.queryByText('Codex')).toBeNull();
  await userEvent.click(trigger);
  expect(screen.getByText('0%')).toBeVisible();
});
