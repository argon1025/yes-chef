import { usePluginFolder } from '../../api';
import { errorText, useT } from '../../i18n';
import { Link } from '../../router';
import { Alert, CopyButton, Spinner, Icons } from '../../ui';
import { Section } from './parts';

/**
 * Folder where users install plugins. Plugin code is placed in `{plugin ID}/package/` within this folder.
 * Installation is done via folder copy or `git clone`. Installed plugins are reflected in the plugin screen via the
 * "Reload Plugins" action.
 */
export function PluginFolderSection({ focus }: { focus?: boolean }) {
  const t = useT();
  const folder = usePluginFolder();

  return (
    <Section focus={focus} icon={<Icons.Folder />} title={t('screen.settings.pluginFolder')}>
      {folder.data ? (
        <div className="flex w-full flex-wrap items-start gap-2">
          <code className="w-mono min-w-0 flex-1 rounded-w border border-w-line bg-w-sunken px-3 py-1 break-all select-all">
            {folder.data.path}
          </code>
          <CopyButton reportFailure key={folder.data.path} text={folder.data.path} />
        </div>
      ) : folder.isError ? (
        <Alert>{t('screen.settings.pluginFolderFailed', { error: errorText(t, folder.error) })}</Alert>
      ) : (
        <Spinner />
      )}
      <p className="w-hint">{t('screen.settings.pluginFolderHint')}</p>
      <Link to={{ name: 'plugins' }} className="inline-flex items-center gap-1 text-w-blue hover:underline">
        {t('nav.pluginList')} <Icons.ArrowRight size={13} />
      </Link>
    </Section>
  );
}
