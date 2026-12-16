import { Preferences } from './app/Preferences';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { queryKeys } from './api/keys';
import { createQueryClient } from './api/query-client';
import { TASK_REASONS, TASK_STATUSES } from './test/statuses';
import { createT } from './i18n';
import { config } from './test/records';
import {
  REASON_TONE,
  STATUS_TONE,
  StatusBadge,
  stateLabel,
  stateTone,
} from './status';

const badge = () =>
  screen.getByText((_, element) => Boolean(element?.matches('[data-status]')));

describe('StatusBadge', () => {
  it.each(TASK_STATUSES)(
    'displays the name and color of status %s',
    (status) => {
      render(<StatusBadge status={status} />);

      expect(badge()).toHaveAttribute('data-status', status);
      expect(badge()).toHaveAttribute('data-tone', STATUS_TONE[status]);
    },
  );

  it('paints with reason color and shows both state and reason names together', () => {
    render(<StatusBadge status="stopped" reason="error" />);

    expect(badge()).toHaveAttribute('data-reason', 'error');
    expect(badge()).toHaveAttribute('data-tone', 'red');
    expect(badge()).toHaveTextContent('중단 · 실행 오류');
  });

  it('shows name in current language', () => {
    const client = createQueryClient();
    client.setQueryData(queryKeys.config, config({ language: 'en' }));

    render(
      <QueryClientProvider client={client}>
        <Preferences>
          <StatusBadge status="action-required" reason="approval" />
        </Preferences>
      </QueryClientProvider>,
    );

    expect(
      screen.getByText('Action required · Tool approval'),
    ).toBeInTheDocument();
  });
});

describe('stateTone', () => {
  // Set the old color to the color of the current task.
  it.each([
    ['question', 'amber'],
    ['approval', 'amber'],
    ['review', 'amber'],
    ['error', 'red'],
    ['undeclared', 'red'],
    ['interrupted', 'grey'],
    ['done', 'green'],
    ['failed', 'red'],
    ['closed', 'grey'],
  ] as const)('reason %s is %s', (reason, tone) => {
    expect(REASON_TONE[reason]).toBe(tone);
  });

  it('shows state color when no reason', () => {
    expect(stateTone({ status: 'running' })).toBe(STATUS_TONE.running);
    expect(stateTone({ status: 'finished', reason: 'closed' })).toBe('grey');
  });

  it('all reasons have a color', () => {
    for (const reason of TASK_REASONS)
      expect(REASON_TONE[reason]).toBeDefined();
  });
});

describe('stateLabel', () => {
  it('labels a resumable interruption as paused', () => {
    const paused = { status: 'stopped', reason: 'interrupted' } as const;
    expect(stateLabel(createT('ko'), paused)).toBe('일시정지');
    expect(stateLabel(createT('en'), paused)).toBe('Paused');
  });

  it('shows only state name when no reason', () => {
    expect(stateLabel(createT('ko'), { status: 'running' })).toBe('실행 중');
    expect(
      stateLabel(createT('en'), { status: 'finished', reason: 'closed' }),
    ).toBe('Finished · Closed by user');
  });
});
