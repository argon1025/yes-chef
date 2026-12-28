import type { MarketPlugin, PluginInfo } from '@yes-chef/core/api';
import { useId, type ReactNode } from 'react';
import { useLanguage, useT } from '../../i18n';
import { PluginLogo } from './parts';
import { Link } from '../../router';
import { Icons } from '../../ui';

interface CardProps {
  plugin: PluginInfo | MarketPlugin;
  previous?: string;
  source?: string;
  storeUrl?: string;
  status?: ReactNode;
  children?: ReactNode;
}

/** Installed cards link to the plugin. Keep their remove button outside the link. */
export function PluginCard({ plugin, previous, source, storeUrl, status, children }: CardProps) {
  const id = useId();
  const t = useT();
  const lang = useLanguage();
  const local = 'builtin' in plugin;
  const name = local ? plugin.name || plugin.id : plugin.name[lang];
  const version = previous ? previous + ' → ' + plugin.version : plugin.version;
  const description = local ? (
    plugin.error ? (
      <span className="line-clamp-3">{t(plugin.error)}</span>
    ) : (
      plugin.description && <span className="line-clamp-2">{plugin.description}</span>
    )
  ) : (
    plugin.description[lang]
  );
  const SourceIcon = local && plugin.builtin ? Icons.Package : Icons.Store;
  const content = (
    <>
      <div className="pg-card-head">
        <PluginLogo plugin={plugin} size={40} />
        {version && (
          <span className="w-mono truncate" title={version}>
            {version}
          </span>
        )}
      </div>
      <div className="pg-card-title">
        <h2 id={id + '-name'} className="truncate" title={name}>
          {name}
        </h2>
        {source && (
          <span id={id + '-source'} className="pg-source" title={storeUrl ? `${source}\n${storeUrl}` : source}>
            <SourceIcon size={12} className="shrink-0" />
            <span className="truncate">{source}</span>
          </span>
        )}
      </div>
      {description && (
        <div id={id + '-description'} className="pg-card-description">
          {description}
        </div>
      )}
    </>
  );
  const describedBy = [source && id + '-source', description && id + '-description', status && id + '-status']
    .filter(Boolean)
    .join(' ');
  return (
    <li className="pg-tile">
      {local ? (
        <Link
          to={{ name: 'plugin', id: plugin.id }}
          aria-labelledby={id + '-name'}
          aria-describedby={describedBy || undefined}
          className="pg-card-body"
        >
          {content}
        </Link>
      ) : (
        <div className="pg-card-body">{content}</div>
      )}
      <div className="pg-card-actions">
        {status && (
          <span className="pg-card-state" id={id + '-status'}>
            {status}
          </span>
        )}
        {children}
      </div>
    </li>
  );
}

export function PluginDetails({ id }: { id?: string }) {
  const t = useT();
  const content = (
    <>
      {t('screen.plugins.details')} <Icons.ArrowRight size={14} />
    </>
  );
  return id ? (
    <Link className="w-btn pg-details" to={{ name: 'plugin', id }}>
      {content}
    </Link>
  ) : (
    <span className="w-btn pg-details" aria-hidden="true">
      {content}
    </span>
  );
}
