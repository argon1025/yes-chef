import type { PluginInfo, PluginMarket } from '@yes-chef/core/api';
import { useMarketCatalogs, type MarketEntry } from '../../api';
import { errorText, useLanguage, useT } from '../../i18n';
import { MarketButton, RemovePlugin } from '../../plugins';
import { fromMarket, marketName, marketStatus, searchMarket } from '../../plugins/model';
import { replaceRoute, type PluginStoreFilter } from '../../router';
import { Badge, Button, EmptyState, Icons, Input, Spinner } from '../../ui';
import { PluginCard, PluginDetails } from './PluginCard';

function filterStore(store: PluginStoreFilter) {
  replaceRoute({ name: 'plugins', store });
}

export function Market({
  markets,
  installed,
  filter,
}: {
  markets: PluginMarket[];
  installed: PluginInfo[];
  filter: PluginStoreFilter;
}) {
  const t = useT();
  const lang = useLanguage();
  const { search = '', market: source, ids } = filter;
  const setSource = (market?: string) => filterStore({ ...filter, market });
  const active = useMarketCatalogs(markets.filter((market) => !source || source === market.id));
  const fetching = active.some(({ query }) => query.isFetching);
  const local = new Map(installed.map((p) => [p.id, p]));
  const { results, filterNames } = searchMarket(active, ids, search, lang);
  const clear = () => filterStore({ ids: [] });
  if (!markets.length) return <EmptyState icon={<Icons.Store />} title={t('screen.plugins.market.noStores')} />;
  return (
    <>
      <div className="mb-4 flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <div className="relative min-w-0 flex-1">
            <Icons.Search
              size={15}
              className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 text-w-fg-3"
            />
            <Input
              type="search"
              className="[&_input]:pl-9"
              label={t('screen.plugins.market.search')}
              hideLabel
              placeholder={t('screen.plugins.market.searchHint')}
              value={search}
              onChange={(e) => filterStore({ ...filter, search: e.target.value })}
            />
          </div>
          <Button onClick={() => active.forEach(({ query }) => void query.refetch())} disabled={fetching}>
            {fetching ? <Spinner size={14} /> : <Icons.RefreshCw size={14} />} {t('action.refresh')}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className="pg-filter w-focus"
            aria-pressed={!source}
            onClick={() => setSource(undefined)}
          >
            {t('screen.plugins.market.all')}
          </button>
          {markets.map((m) => (
            <button
              key={m.id}
              type="button"
              title={m.url}
              aria-label={marketName(m, lang)}
              className="pg-filter w-focus"
              aria-pressed={source === m.id}
              onClick={() => setSource(source === m.id ? undefined : m.id)}
            >
              <Icons.Store size={13} />
              <span className="truncate">{marketName(m, lang)}</span>
            </button>
          ))}
          {ids.map((id) => {
            const name = filterNames.get(id) ?? (fetching ? t('common.loading') : id);
            return (
              <button
                key={id}
                type="button"
                className="pg-filter w-focus"
                data-id-filter=""
                aria-label={t('screen.plugins.market.removeTag', { name })}
                onClick={() => filterStore({ ...filter, ids: ids.filter((value) => value !== id) })}
              >
                <span className="truncate">{name}</span>
                <Icons.X size={13} className="shrink-0" />
              </button>
            );
          })}
          {(ids.length > 0 || source || search) && (
            <Button variant="quiet" onClick={clear} className="text-w-sm">
              {t('screen.plugins.market.clear')}
            </Button>
          )}
          <span className="ml-auto text-w-sm text-w-fg-3" aria-live="polite">
            {t('screen.plugins.market.results', { count: results.length })}
          </span>
        </div>
      </div>
      {active.map(
        ({ market, query }) =>
          query.isError && (
            <div
              key={market.id}
              role="alert"
              className="mb-3 flex items-center gap-2 rounded-w border border-w-line-2 px-3 py-1 text-w-sm"
            >
              <Icons.TriangleAlert size={15} className="shrink-0 text-w-red" />
              <span className="min-w-0 flex-1 wrap-anywhere">
                <b>{marketName(market, lang)}</b> · {errorText(t, query.error)}
              </span>
              <Button variant="quiet" disabled={query.isFetching} onClick={() => void query.refetch()}>
                {t('common.retry')}
              </Button>
            </div>
          ),
      )}
      {!results.length && !fetching && (active.length === 0 || active.some(({ query }) => query.isSuccess)) && (
        <EmptyState title={t('screen.plugins.market.empty')} icon={<Icons.Search />} />
      )}
      <ul className="pg-tiles">
        {results.map((entry) => (
          <MarketCard
            key={entry.market.id + '/' + entry.plugin.id}
            entry={entry}
            current={local.get(entry.plugin.id)}
          />
        ))}
      </ul>
    </>
  );
}

function MarketCard({ entry, current }: { entry: MarketEntry; current?: PluginInfo }) {
  const t = useT();
  const lang = useLanguage();
  const { market, plugin } = entry;
  const status = marketStatus(entry, current);
  const previous = status === 'update' ? current?.version : undefined;
  return (
    <PluginCard
      plugin={plugin}
      previous={previous}
      source={marketName(market, lang)}
      storeUrl={market.url}
      status={
        status === 'broken' ? (
          <Badge tone="red">{t('market.broken')}</Badge>
        ) : status === 'installed' ? (
          <Badge tone="green">{t('market.installed')}</Badge>
        ) : status === 'conflict' || status === 'unsupported' ? (
          <span className="flex items-center gap-1.5 text-w-sm text-w-fg-3">
            <Icons.Info className="shrink-0" size={14} />
            {t(`market.${status}`)}
          </span>
        ) : null
      }
    >
      {current && fromMarket(current, market.id) && <RemovePlugin plugin={current} />}
      {(status === 'install' || status === 'update') && <MarketButton entry={entry} previous={previous} />}
      {(status === 'installed' || status === 'broken') && <PluginDetails id={plugin.id} />}
    </PluginCard>
  );
}
