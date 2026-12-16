import type { PluginInfo } from '@yes-chef/core/api';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PluginCatalog } from './catalog';
import { errorText, useT } from '../i18n';
import { IconButton, Select, Icons } from '../ui';
import { profileTypeOf } from './lookup';
import { ProfileDialog } from './ProfileDialog';

export interface ProfileSelectProps {
  id?: string;
  profiles: PluginCatalog['profileQuery'];
  plugin: PluginInfo;
  /** The name of the plugin profile type. Found in the `profile` property of a node or trigger. */
  type: string;
  /** The ID of the selected plugin profile. */
  value: string | undefined;
  onChange(id: string | undefined): void;
  disabled?: boolean;
  /** The name of the input field. If omitted, defaults to "Plugin Settings Profile". */
  label?: string;
  hint?: ReactNode;
  /**
   * If present, marks the input field as incorrect and displays it below. Used when bypassing workflow validation
   * issues.
   */
  error?: ReactNode;
}

/**
 * Positions the label 16px in height and 6px in gap below, aligning the button to the center of the selection
 * field.
 */
const BESIDE_SELECT = 'mt-6';

/**
 * A dropdown field to select a plugin profile from nodes and triggers. Only displays plugin profiles matching the
 * selected plugin and type. Use adjacent buttons to create a new or modify an existing plugin profile. If no profile
 * is selected and only one profile exists for that type, it is automatically selected.
 */
export function ProfileSelect({
  id,
  profiles,
  plugin,
  type,
  value,
  onChange,
  disabled,
  label,
  hint,
  error,
}: ProfileSelectProps) {
  const t = useT();
  const list = profiles.data;
  const candidates = useMemo(
    () => (list ?? []).filter((profile) => profile.plugin === plugin.id && profile.type === type),
    [list, plugin.id, type],
  );
  const selected = candidates.find((profile) => profile.id === value);
  const missing = list !== undefined && value !== undefined && !selected;
  const profileType = profileTypeOf(plugin, type);
  const [dialog, setDialog] = useState<'create' | 'edit' | null>(null);

  // If only one option exists, it is selected. It is notified only once, even if redrawn, before the parent passes
  // the value down.
  const only =
    list !== undefined && value === undefined && !disabled && candidates.length === 1 ? candidates[0]!.id : undefined;
  const autoPicked = useRef(false);
  useEffect(() => {
    if (only === undefined || autoPicked.current) return;
    autoPicked.current = true;
    onChange(only);
  }, [only, onChange]);

  const placeholder = () => {
    if (list === undefined) {
      return profiles.isPending ? t('common.loading') : (value ?? t('profile.select.choose'));
    }
    return t(candidates.length > 0 ? 'profile.select.choose' : 'profile.select.empty');
  };

  return (
    <div className="flex items-start gap-1">
      <Select
        id={id}
        label={label ?? t('profile.select.label')}
        hint={hint}
        error={error ?? (profiles.error ? errorText(t, profiles.error) : undefined)}
        className="min-w-0 flex-1"
        disabled={disabled || list === undefined}
        value={list === undefined ? '' : (value ?? '')}
        onChange={(event) => onChange(event.target.value || undefined)}
      >
        {list === undefined || value === undefined ? <option value="">{placeholder()}</option> : null}
        {missing ? <option value={value}>{t('profile.select.missing', { id: value })}</option> : null}
        {candidates.map((profile) => (
          <option key={profile.id} value={profile.id}>
            {profile.name}
          </option>
        ))}
      </Select>
      <div className={`${BESIDE_SELECT} flex shrink-0 gap-0.5`}>
        <IconButton
          label={t('profile.select.new')}
          disabled={disabled || !profileType}
          onClick={() => setDialog('create')}
        >
          <Icons.Plus />
        </IconButton>
        <IconButton
          label={t('profile.select.edit')}
          disabled={disabled || !profileType || !selected}
          onClick={() => setDialog('edit')}
        >
          <Icons.Pencil />
        </IconButton>
      </div>
      {dialog && (dialog === 'create' || selected) && (
        <ProfileDialog
          plugin={plugin}
          type={type}
          profile={dialog === 'edit' ? selected : undefined}
          onClose={(saved) => {
            setDialog(null);
            if (dialog === 'create' && saved) onChange(saved.id);
          }}
        />
      )}
    </div>
  );
}
