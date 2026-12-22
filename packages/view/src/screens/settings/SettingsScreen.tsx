import type { AppConfig } from '@yes-chef/core/api';
import { useConfig, useHealth } from '../../api';
import { createT, LANGUAGES, useT } from '../../i18n';
import type { SettingsSection } from '../../router';
import { Screen, EnumSelect, Switch, QueryStatus, Icons } from '../../ui';
import { AgentSection } from './AgentSection';
import { CliSection } from './CliSection';
import { IntegerSection, Section, useSetting } from './parts';
import { PluginFolderSection } from './PluginFolderSection';
import { MarketSection } from './MarketSection';
import './settings.css';
import { ThemeSection } from './ThemeSection';
import { VersionSection } from './VersionSection';

/**
 * Settings: theme, language, agent status, concurrent execution limit, A2UI, API port, CLI connection, plugin stores and folder,
 * version. No save button. Updates are saved immediately when an item is changed.
 */
export function SettingsScreen({ section }: { section?: SettingsSection }) {
  const t = useT();
  const config = useConfig();

  return (
    <Screen
      leading={<Icons.Settings className="text-w-fg-3" size={17} />}
      title={t('nav.settings')}
      actions={
        <span className="w-hint flex items-center gap-1.5">
          <Icons.Check size={14} />
          {t('screen.settings.autoSave')}
        </span>
      }
    >
      {/*
       * relative: The hidden label (sr-only) should be positioned relative to this scroll area, so the screen
       * doesn't shift upward when focus moves to the input field
       */}
      <div className="w-scroll relative min-h-0 flex-1 overflow-y-auto">
        {!config.isSuccess ? (
          <QueryStatus query={config} layout="page" />
        ) : (
          <Settings config={config.data} section={section} />
        )}
      </div>
    </Screen>
  );
}

function Settings({ config, section }: { config: AppConfig; section?: SettingsSection }) {
  const t = useT();
  const language = useSetting(config, 'language');
  const a2ui = useSetting(config, 'a2ui');
  const inUse = useHealth().data?.port;

  return (
    <div className="@container mx-auto w-full max-w-[820px] px-7 pb-8">
      <ThemeSection config={config} />
      <Section icon={<Icons.Globe />} title={t('screen.settings.language')}>
        <EnumSelect
          label={t('screen.settings.language')}
          hideLabel
          hint={t('screen.settings.languageHint')}
          error={language.error}
          className="w-full [&>.relative]:max-w-60"
          value={language.value}
          values={LANGUAGES}
          onChange={language.save}
          display={(code) => createT(code)('language.name')}
        />
      </Section>
      <AgentSection />
      <IntegerSection config={config} name="concurrency" />
      <Section icon={<Icons.PanelsTopLeft />} title={t('screen.settings.a2ui')} error={a2ui.error}>
        <Switch
          label={t('screen.settings.a2uiSwitch')}
          hint={t('screen.settings.a2uiHint')}
          checked={a2ui.value}
          onChange={a2ui.save}
        />
      </Section>
      <IntegerSection config={config} name="port" inUse={inUse} />
      <CliSection />
      <MarketSection />
      <PluginFolderSection focus={section === 'plugins'} />
      <VersionSection focus={section === 'version'} />
    </div>
  );
}
