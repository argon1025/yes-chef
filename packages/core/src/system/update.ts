import type { UpdateInfo } from './types.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether `latest` is a newer version than `current`. Compares only numeric parts and does not consider a version
 * as new if it's unreadable
 */
export function isNewer(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

function parseVersion(version: string): number[] | null {
  const match = /^v?(\d+(?:\.\d+)*)/.exec(version.trim());
  return match?.[1] ? match[1].split('.').map(Number) : null;
}

interface UpdateCheckerOptions {
  /** Current version */
  current: string;
  /** GitHub repository where the release is published (`owner/name`) */
  repo: string;
  fetch?: typeof globalThis.fetch;
  /** Interval for rechecking. Default is one day */
  intervalMs?: number;
}

interface UpdateChecker {
  /** Result of the last check. If no check has been performed, checks now */
  get(): Promise<UpdateInfo>;
  /** Confirm once, then check again at intervals. */
  start(onAvailable?: (version: string) => void): void;
  stop(): void;
}

/**
 * Checks the latest release on GitHub Releases to determine if a new version is available. Automatic installation
 * is not performed.
 */
export function createUpdateChecker(options: UpdateCheckerOptions): UpdateChecker {
  const { current, repo } = options;
  const fetchFn = options.fetch ?? globalThis.fetch;
  let last: UpdateInfo | null = null;
  let pending: Promise<UpdateInfo> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let announced: string | null = null;

  async function request(): Promise<UpdateInfo> {
    const info: UpdateInfo = {
      current,
      latest: null,
      available: false,
      url: null,
      checkedAt: new Date().toISOString(),
    };
    try {
      const response = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'yes-chef' },
      });
      // If no release exists, returns a 404. Treats it as undetected.
      if (!response.ok) return info;
      const release = (await response.json()) as { tag_name?: unknown; html_url?: unknown };
      if (typeof release.tag_name !== 'string') return info;
      info.latest = release.tag_name.replace(/^v/, '');
      info.available = isNewer(info.latest, current);
      info.url = typeof release.html_url === 'string' ? release.html_url : null;
      return info;
    } catch {
      // The offline app must function the same way, so no exceptions are thrown.
      return info;
    }
  }

  function check(): Promise<UpdateInfo> {
    pending ??= request().then((info) => {
      last = info;
      pending = null;
      return info;
    });
    return pending;
  }

  return {
    get: () => (last ? Promise.resolve(last) : check()),
    start(onAvailable) {
      if (timer) return;
      const poll = async () => {
        const { available, latest } = await check();
        if (!timer || !available || !latest || latest === announced) return;
        announced = latest;
        onAvailable?.(latest);
      };
      timer = setInterval(() => void poll(), options.intervalMs ?? DAY_MS);
      void poll();
      // Prevents the process from hanging due to the timer.
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
