import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/query-client';
import { useStreamStatus } from '../api/stream';
import { renderWithClient } from '../test/query';
import { ConnectionIndicator } from './indicators';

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
