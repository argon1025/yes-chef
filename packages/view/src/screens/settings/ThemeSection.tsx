import type { AppConfig } from '@yes-chef/core/api';
import { useT } from '../../i18n';
import { THEMES, resolveTheme } from '../../theme';
import { Icons } from '../../ui';
import { Section, useSetting } from './parts';

export function ThemeSection({ config }: { config: AppConfig }) {
  const t = useT();
  const setting = useSetting(config, 'theme');
  const current = resolveTheme(setting.value);

  return (
    <Section icon={<Icons.Palette />} title={t('common.theme')} error={setting.error}>
      <div className="flex w-full flex-wrap gap-4" role="radiogroup" aria-label={t('common.theme')}>
        {THEMES.map(({ id, scheme, label, Icon }) => (
          <label className="st-choice relative w-[min(172px,calc(50%-8px))] cursor-pointer" key={id}>
            <input
              type="radio"
              className="peer sr-only"
              name="theme"
              value={id}
              checked={current.id === id}
              onChange={() => setting.save(id)}
            />
            <span className="st-preview" data-theme={id} data-scheme={scheme} aria-hidden="true">
              <span className="st-preview-nav flex w-[25%] flex-col gap-1.5 p-[5px]">
                <i className="mb-[3px] size-[9px] rounded-[3px] bg-w-fg" />
                <i className="h-1 rounded-[2px] bg-w-line-2" />
                <i className="h-1 rounded-[2px] bg-w-line-2" />
              </span>
              <span className="st-preview-panel flex flex-1 flex-col gap-1.5 rounded-w-sm border border-w-line bg-w-panel p-2.5">
                <i className="mb-1 h-[7px] w-[42%] rounded-[3px] bg-w-fg-2" />
                <i className="h-1 w-[76%] rounded-[3px] bg-w-line-2" />
                <i className="w-full flex-1 rounded-[3px] bg-w-hover" />
              </span>
            </span>
            <span className="st-option">
              <Icon size={15} />
              {t(label)}
              <span className="st-check ml-auto grid size-4 place-items-center rounded-full border border-w-fg-4 text-transparent">
                <Icons.Check size={11} />
              </span>
            </span>
          </label>
        ))}
      </div>
    </Section>
  );
}
