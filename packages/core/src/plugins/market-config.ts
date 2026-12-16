import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { PluginMarket, MarketSource } from './types.js';

export const marketName = z.string().trim().min(1);
export const marketSource = z.strictObject({
  name: marketName,
  url: z
    .url({ protocol: /^https$/ })
    .refine((value) => /^https:\/\/[^/@]+(?:\/|$)/i.test(value) && !/[\s\\?#\p{Cc}]/u.test(value)),
});

const market = marketSource.extend({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  nameEn: marketName.optional(),
});

// Keep the original clone URL. Only the installation identity ignores an optional .git suffix and trailing slashes.
export function repositoryId(url: string) {
  const key = new URL(url).href.replace(/\/+$/, '').replace(/\.git$/, '');
  return createHash('sha256').update(key).digest('hex');
}

export function customMarkets(input: unknown) {
  const sources = new Map<string, MarketSource>();
  if (Array.isArray(input)) {
    for (const entry of input) {
      const result = marketSource.safeParse(entry);
      if (!result.success) continue;
      const id = repositoryId(result.data.url);
      if (!sources.has(id)) sources.set(id, result.data);
    }
  }
  return [...sources.values()];
}

export function parseMarkets(input: string) {
  try {
    const markets = z.array(market).parse(JSON.parse(input));
    if (
      new Set(markets.map((item) => item.id)).size === markets.length &&
      new Set(markets.map((item) => repositoryId(item.url))).size === markets.length
    )
      return markets;
  } catch {
    // The original settings might contain authentication information.
  }
  throw new Error(
    'Each YES_CHEF_PLUGIN_MARKETS entry in .env requires a unique id, a name and a unique HTTPS URL without credentials.',
  );
}

// Only the official repository from the build can retain the legacy ID, even with a runtime override.
export function configuredMarkets(defaults: readonly PluginMarket[], override?: string) {
  const official = defaults.find((m) => m.id === 'official');
  const officialKey = official && repositoryId(official.url);
  const sources = override === undefined ? defaults : parseMarkets(override);
  return sources.map((source) => {
    const id = repositoryId(source.url);
    return { ...source, id: id === officialKey ? 'official' : id };
  });
}
