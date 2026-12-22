import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUpdateChecker, isNewer } from './update.js';

describe('isNewer', () => {
  it.each([
    ['0.2.0', '0.1.0', true],
    ['v0.2.0', '0.1.9', true],
    ['1.0.0', '0.9.9', true],
    ['0.1.10', '0.1.9', true],
    ['0.1.0', '0.1.0', false],
    ['0.1.0', '0.2.0', false],
    ['0.2', '0.2.0', false],
    ['not-a-version', '0.1.0', false],
  ])(
    'checks if %s is a newer version than %s: %s',
    (latest, current, expected) => {
      expect(isNewer(latest, current)).toBe(expected);
    },
  );
});

const release = (tag: string) =>
  new Response(
    JSON.stringify({
      tag_name: tag,
      html_url: `https://github.com/o/r/releases/tag/${tag}`,
    }),
    { status: 200 },
  );

describe('createUpdateChecker', () => {
  const now = new Date('2026-12-11T00:00:00Z');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns download URL if latest release is newer than current version', async () => {
    const fetch = vi.fn(async () => release('v0.2.0'));
    const checker = createUpdateChecker({
      current: '0.1.0',
      repo: 'o/r',
      fetch,
    });

    const info = await checker.get();

    expect(fetch).toHaveBeenCalledWith(
      'https://api.github.com/repos/o/r/releases/latest',
      expect.anything(),
    );
    expect(info).toEqual({
      current: '0.1.0',
      latest: '0.2.0',
      available: true,
      url: 'https://github.com/o/r/releases/tag/v0.2.0',
      checkedAt: now.toISOString(),
    });
  });

  it('responds that no new version exists if versions are the same', async () => {
    const checker = createUpdateChecker({
      current: '0.2.0',
      repo: 'o/r',
      fetch: async () => release('v0.2.0'),
    });

    expect((await checker.get()).available).toBe(false);
  });

  it('returns null if no release or request fails without throwing', async () => {
    const missing = createUpdateChecker({
      current: '0.1.0',
      repo: 'o/r',
      fetch: async () => new Response('{}', { status: 404 }),
    });
    const offline = createUpdateChecker({
      current: '0.1.0',
      repo: 'o/r',
      fetch: async () => {
        throw new Error('offline');
      },
    });

    expect(await missing.get()).toMatchObject({
      latest: null,
      available: false,
    });
    expect(await offline.get()).toMatchObject({
      latest: null,
      available: false,
    });
  });

  it('keeps previously confirmed value without requesting on re-trigger', async () => {
    const fetch = vi.fn(async () => release('v0.2.0'));
    const checker = createUpdateChecker({
      current: '0.1.0',
      repo: 'o/r',
      fetch,
    });

    await checker.get();
    await checker.get();

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('checks once on start, then once per day thereafter', async () => {
    const fetch = vi.fn(async () => release('v0.2.0'));
    const checker = createUpdateChecker({
      current: '0.1.0',
      repo: 'o/r',
      fetch,
    });

    checker.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(fetch).toHaveBeenCalledTimes(2);

    checker.stop();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('announces each new version once even across offline checks and repeated reads', async () => {
    const onAvailable = vi.fn();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(release('v0.1.0'))
      .mockResolvedValueOnce(release('v0.2.0'))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(release('v0.2.0'))
      .mockResolvedValueOnce(release('v0.3.0'));
    const checker = createUpdateChecker({
      current: '0.1.0',
      repo: 'o/r',
      fetch,
      intervalMs: 1000,
    });
    checker.start(onAvailable);
    await vi.advanceTimersByTimeAsync(1000);
    await checker.get();
    expect(onAvailable.mock.calls).toEqual([['0.2.0']]);
    await vi.advanceTimersByTimeAsync(3000);
    checker.stop();
    expect(onAvailable.mock.calls).toEqual([['0.2.0'], ['0.3.0']]);
  });

  it('does not announce a release if shutdown precedes the response', async () => {
    const pending = Promise.withResolvers<Response>();
    const onAvailable = vi.fn();
    const checker = createUpdateChecker({
      current: '0.1.0',
      repo: 'o/r',
      fetch: () => pending.promise,
    });
    checker.start(onAvailable);
    checker.stop();
    pending.resolve(release('v0.2.0'));
    await checker.get();
    expect(onAvailable).not.toHaveBeenCalled();
  });
});
