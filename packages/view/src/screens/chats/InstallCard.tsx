import type { ChatEvent, PluginInfo } from '@yes-chef/core/api';
import { useMarketCatalogs, useMarkets } from '../../api';
import { EventCard } from '../../conversation/Timeline';
import { useLanguage, useT } from '../../i18n';
import { MarketButton } from '../../plugins';
import { fromMarket } from '../../plugins/model';
import { Badge, Icons, QueryStatus } from '../../ui';

// Resolve trusted IDs against the current official catalog once for the entire timeline.
export function useInstallCatalog(missing: boolean) {
  const markets = useMarkets(missing);
  const sources = missing && markets.isSuccess ? markets.data.filter((m) => m.id === 'official') : [];
  const [official] = useMarketCatalogs(sources);
  const lookup = markets.isSuccess ? official?.query : markets;
  const entries = new Map(official?.entries.map((entry) => [entry.plugin.id, entry]));
  return { entries, issue: lookup?.isSuccess ? undefined : lookup };
}

interface InstallCardProps {
  event: Extract<ChatEvent, { kind: 'plugins-required' }>;
  plugins: ReadonlyMap<string, PluginInfo>;
  catalog: ReturnType<typeof useInstallCatalog>;
}

export function InstallCard({ event, plugins, catalog }: InstallCardProps) {
  const t = useT();
  const lang = useLanguage();
  const lookup = event.plugins.some((id) => !plugins.has(id)) && catalog.issue;
  const { entries } = catalog;
  return (
    <EventCard event={event} icon={<Icons.Store size={13} />} title={t('market.required')}>
      <ul className="mt-1 divide-y divide-w-line">
        {event.plugins.map((id) => {
          const current = plugins.get(id);
          const entry = entries.get(id);
          const name = current?.name ?? entry?.plugin.name[lang] ?? id;
          const official = current && fromMarket(current, 'official');
          return (
            <li key={id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 truncate font-medium" title={id}>
                {name}
              </span>
              {(!current || official) && <Badge tone="blue">{t('market.official')}</Badge>}
              {official && current.error ? (
                <Badge tone="red" className="ml-auto">
                  {t('market.broken')}
                </Badge>
              ) : current ? (
                <Badge tone={official ? 'green' : 'amber'} className="ml-auto">
                  {t(official ? 'market.installed' : 'market.conflict')}
                </Badge>
              ) : entry?.plugin.supported ? (
                <MarketButton entry={entry} />
              ) : !lookup ? (
                <span className="ml-auto text-w-sm text-w-fg-3">{t('market.unavailable')}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {lookup && <QueryStatus layout="inline" query={lookup} title={t('market.unavailable')} />}
      <p className="text-w-sm text-w-fg-3">{t('market.cancelHint')}</p>
    </EventCard>
  );
}
