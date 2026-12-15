import { z } from 'zod';

const market = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  name: z.string().trim().min(1),
  nameEn: z.string().trim().min(1).optional(),
  url: z.url({ protocol: /^https$/ }).refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash && !/\s/.test(value);
  }),
});

export function parseMarkets(input: string) {
  try {
    const markets = z.array(market).parse(JSON.parse(input));
    if (new Set(markets.map((item) => item.id)).size === markets.length) return markets;
  } catch {
    // The original settings might contain authentication information.
  }
  throw new Error(
    'Each YES_CHEF_PLUGIN_MARKETS entry in .env requires a unique id, a name and an HTTPS URL without credentials.',
  );
}
