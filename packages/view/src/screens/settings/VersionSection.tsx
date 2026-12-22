import type { UpdateInfo } from '@yes-chef/core/api';
import { useUpdate } from '../../api';
import { useT } from '../../i18n';
import { QueryStatus, Icons } from '../../ui';
import { Section } from './parts';

/** Compares the current version with the latest release. Users install updates themselves. */
export function VersionSection({ focus }: { focus?: boolean }) {
  const t = useT();
  const update = useUpdate();

  return (
    <Section focus={focus} icon={<Icons.Info />} title={t('screen.settings.version')}>
      {!update.isSuccess ? <QueryStatus query={update} layout="inline" /> : <VersionInfo info={update.data} />}
      <p className="w-hint">{t('screen.settings.manualInstall')}</p>
    </Section>
  );
}

function VersionInfo({ info }: { info: UpdateInfo }) {
  const t = useT();
  return (
    <>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
        <dt className="text-w-fg-3">{t('screen.settings.currentVersion')}</dt>
        <dd className="w-mono">{info.current}</dd>
        <dt className="text-w-fg-3">{t('screen.settings.latestVersion')}</dt>
        {info.latest === null ? (
          <dd className="text-w-fg-3">{t('screen.settings.latestUnknown')}</dd>
        ) : (
          <dd className="w-mono">{info.latest}</dd>
        )}
      </dl>
      {info.available ? (
        <p className="text-w-blue">{t('screen.settings.updateAvailable', { version: info.latest ?? '' })}</p>
      ) : info.latest === null ? null : (
        <p className="text-w-fg-2">{t('screen.settings.upToDate')}</p>
      )}
      {info.url ? (
        <a
          href={info.url}
          // In the Electron window, the desktop should pass desktop window creation requests to the default
          // browser.
          target="_blank"
          rel="noreferrer"
          className="w-btn"
        >
          <Icons.ExternalLink size={14} />
          {t('screen.settings.releasePage')}
        </a>
      ) : null}
    </>
  );
}
