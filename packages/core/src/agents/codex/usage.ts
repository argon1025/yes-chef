import { isObject } from '../../json.js';
import { usageReport, usageWindow } from '../adapter.js';
import type { Env } from '../env.js';
import { CodexServer } from './server.js';

export async function readUsage(env: Env, signal: AbortSignal) {
  signal.throwIfAborted();
  const server = new CodexServer(env);
  const close = () => server.close();
  signal.addEventListener('abort', close, { once: true });
  try {
    await server.initialize();
    if ((await server.accountType()) !== 'chatgpt') return null;
    const result = await server.call('account/rateLimits/read', { excludeResetCreditDetails: true });
    const buckets = result.rateLimitsByLimitId;
    const limits = (isObject(buckets) ? buckets.codex : null) ?? result.rateLimits;
    if (!isObject(limits)) return null;
    // A weekly limit can be the only window and appear in the primary slot.
    const windows = [limits.primary, limits.secondary]
      .filter(isObject)
      .map(({ windowDurationMins, usedPercent, resetsAt }) =>
        usageWindow(windowDurationMins, usedPercent, typeof resetsAt === 'number' ? resetsAt * 1000 : NaN),
      );
    return usageReport(limits.planType, windows);
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}
