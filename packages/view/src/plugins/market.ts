import type { Language, MarketPlugin, PluginInfo, PluginMarket } from '@yes-chef/core/api';
import type { MarketEntry } from '../api';

export function marketName(market: PluginMarket, language: Language) {
  return language === 'en' && market.nameEn ? market.nameEn : market.name;
}

export function fromMarket(current: PluginInfo, market: string) {
  return !current.builtin && current.market === market;
}

export function marketStatus({ plugin, market }: MarketEntry, current?: PluginInfo) {
  if (!plugin.supported) return 'unsupported';
  if (!current) return 'install';
  if (!fromMarket(current, market.id)) return 'conflict';
  if (current.version && plugin.version.localeCompare(current.version, 'en', { numeric: true }) > 0) return 'update';
  return current.error ? 'broken' : 'installed';
}

const normalize = (text: string) => text.toLowerCase().normalize('NFC');

// Names in either language and IDs take precedence over description-only matches.
function rank(plugin: MarketPlugin, terms: string[]) {
  if (!terms.length) return 0;
  const names = [plugin.id, ...Object.values(plugin.name)].map(normalize);
  const descriptions = Object.values(plugin.description).map(normalize);
  let score = 0;
  for (const term of terms) {
    if (names.includes(term)) continue;
    if (names.some((name) => name.includes(term))) score++;
    else if (descriptions.some((value) => value.includes(term))) score += terms.length + 1;
    else return -1;
  }
  return score;
}

export function searchMarket(
  catalogs: { entries: MarketEntry[] }[],
  ids: string[],
  search: string,
  language: Language,
) {
  const terms = normalize(search.trim()).split(/\s+/).filter(Boolean);
  const selected = new Set(ids);
  const filterNames = new Map<string, string>();
  const matches: { entry: MarketEntry; score: number }[] = [];
  for (const { entries } of catalogs) {
    for (const entry of entries) {
      const { plugin, market } = entry;
      if (selected.size && !selected.has(plugin.id)) continue;
      // Keep selected names even when the search hides their cards.
      if (selected.size && (!filterNames.has(plugin.id) || market.id === 'official')) {
        filterNames.set(plugin.id, plugin.name[language]);
      }
      const score = rank(plugin, terms);
      if (score >= 0) matches.push({ entry, score });
    }
  }
  const results = matches.sort((a, b) => a.score - b.score).map(({ entry }) => entry);
  return { results, filterNames };
}
