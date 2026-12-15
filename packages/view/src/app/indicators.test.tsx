import { act, screen } from '@testing-library/react';
import type { UpdateInfo } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/query-client';
import { useStreamStatus } from '../api/stream';
import { stubFetch } from '../test/fetch';
import { renderWithClient } from '../test/query';
import { ConnectionIndicator, UpdateIndicator } from './indicators';

describe('ConnectionIndicator', () => {
  beforeEach(() => useStreamStatus.setState({ status: 'connecting' }));

  it("reveals the stream's connection status by name", () => {
    renderWithClient(<ConnectionIndicator />, createQueryClient());
    expect(screen.getByRole('status', { name: '연결 중' })).toBeInTheDocument();

    act(() => useStreamStatus.setState({ status: 'connected' }));
    expect(screen.getByRole('status', { name: '연결됨' })).toBeInTheDocument();

    act(() => useStreamStatus.setState({ status: 'reconnecting' }));
    expect(
      screen.getByRole('status', { name: '재연결 중' }),
    ).toBeInTheDocument();
  });

  it('explains that the screen might not be up to date when the connection is lost', () => {
    useStreamStatus.setState({ status: 'reconnecting' });

    renderWithClient(<ConnectionIndicator />, createQueryClient());

    expect(screen.getByRole('status')).toHaveAttribute(
      'title',
      expect.stringContaining('최신 정보가 표시되지 않을 수 있습니다'),
    );
  });
});

describe('UpdateIndicator', () => {
  const info = (patch: Partial<UpdateInfo>): UpdateInfo => ({
    current: '0.1.0',
    latest: '0.1.0',
    available: false,
    url: null,
    checkedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  });

  it('returns nothing when no new version available', async () => {
    stubFetch({ 'GET /api/update': info({}) });

    const { container } = renderWithClient(
      <UpdateIndicator />,
      createQueryClient(),
    );

    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it('returns download link to destination when new version available', async () => {
    stubFetch({
      'GET /api/update': info({
        latest: '0.2.0',
        available: true,
        url: 'https://github.com/example/yes-chef/releases/tag/v0.2.0',
      }),
    });

    renderWithClient(<UpdateIndicator />, createQueryClient());

    const link = await screen.findByRole('link', { name: '새 버전 0.2.0' });
    expect(link).toHaveAttribute(
      'href',
      'https://github.com/example/yes-chef/releases/tag/v0.2.0',
    );
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('shows only unclickable indicator when destination unknown', async () => {
    stubFetch({
      'GET /api/update': info({ latest: '0.2.0', available: true, url: null }),
    });

    renderWithClient(<UpdateIndicator />, createQueryClient());

    expect(
      await screen.findByRole('img', { name: '새 버전 0.2.0' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
