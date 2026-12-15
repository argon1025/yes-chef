import type { AppConfig } from '@yes-chef/core/api';
import { useId, useState, type ReactNode } from 'react';
import { useUpdateConfig } from '../../api';
import { errorText, useT } from '../../i18n';
import { Alert, Input, Icons } from '../../ui';

function focusSection(element: HTMLHeadingElement | null) {
  element?.focus();
}

/** The title (h2) should be confined to a single settings section. */
export function Section({
  title,
  icon,
  focus,
  error,
  children,
}: {
  title: string;
  icon: ReactNode;
  focus?: boolean;
  error?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="st-section">
      <h2
        tabIndex={focus ? -1 : undefined}
        ref={focus ? focusSection : undefined}
        id={id}
        className="flex items-center gap-2 pt-1 text-w-md font-semibold"
      >
        <span className="shrink-0 text-w-fg-3">{icon}</span>
        {title}
      </h2>
      <div className="flex min-w-0 flex-col items-start gap-3">
        {children}
        {error && <Alert>{error}</Alert>}
      </div>
    </section>
  );
}

interface Setting<T> {
  /** During save, use the sent value or the saved value. */
  value: T;
  saved: boolean;
  save(value: T | ((previous: T) => T), onSaved?: () => void): void;
  /** Reason for failed save. */
  error?: string;
}

// During save, display user's choice and, on failure, show the last saved value and error.
export function useSetting<K extends keyof AppConfig>(config: AppConfig, key: K): Setting<AppConfig[K]> {
  const t = useT();
  const update = useUpdateConfig();
  const sent = update.isPending ? update.variables : undefined;
  const pending = typeof sent === 'function' ? sent(config) : sent;
  return {
    value: pending?.[key] ?? config[key],
    saved: update.isSuccess,
    save(value, onSaved) {
      const patch = (item: AppConfig[K]): Partial<AppConfig> => ({ [key]: item });
      update.mutate(typeof value === 'function' ? (current) => patch(value(current[key])) : patch(value), {
        onSuccess: onSaved,
      });
    },
    error: update.isError ? errorText(t, update.error) : undefined,
  };
}

const numeric = {
  port: { key: 'port', min: 1024, max: 65535, Icon: Icons.Server },
  concurrency: { key: 'maxConcurrentAgents', min: 1, max: undefined, Icon: Icons.Layers },
} as const;

// Save only on Enter or when losing focus. The port will change from the next startup.
export function IntegerSection({
  config,
  name,
  inUse,
}: {
  config: AppConfig;
  name: keyof typeof numeric;
  inUse?: number;
}) {
  const t = useT();
  const { key, min, max, Icon } = numeric[name];
  const setting = useSetting(config, key);
  const label = t(`screen.settings.${name}`);
  const hint = t(`screen.settings.${name}Hint`);
  const currentPort =
    inUse !== undefined && inUse !== config.port ? t('screen.settings.portInUse', { port: inUse }) : '';
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  function commit() {
    if (draft === null) return;
    const value = /^\d+$/.test(draft.trim()) ? Number(draft) : NaN;
    if (!(value >= min && value <= (max ?? Number.MAX_SAFE_INTEGER))) {
      setInvalid(true);
    } else if (value === setting.value) {
      setDraft(null);
    } else {
      setting.save(value, () => setDraft((current) => (current === draft ? null : current)));
    }
  }

  return (
    <Section title={label} icon={<Icon />}>
      <form
        noValidate
        className="w-full"
        onSubmit={(event) => {
          event.preventDefault();
          commit();
        }}
      >
        <Input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          label={label}
          hideLabel
          hint={
            <>
              {hint} {currentPort}{' '}
              {setting.saved && draft === null ? (
                <span role="status" className="inline-flex items-center gap-1 text-w-green">
                  <Icons.Check size={13} /> {t('screen.settings.saved')}
                </span>
              ) : null}
            </>
          }
          error={invalid ? t(`screen.settings.${name}Invalid`) : setting.error}
          // Narrow only the input field. Help text should span the section width.
          className="[&>input]:max-w-40"
          value={draft ?? String(setting.value)}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
            setDraft(null);
            setInvalid(false);
          }}
          onBlur={commit}
        />
      </form>
    </Section>
  );
}
