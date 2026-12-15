import type { PluginInfo, ProfileInfo } from '@yes-chef/core/api';
import { useId, useState, type FormEvent } from 'react';
import { ApiRequestError, useSaveProfile } from '../api';
import { errorText, useT, type Translate } from '../i18n';
import { Alert, Input } from '../ui';
import { Dialog } from '../ui/Dialog';
import { passwordProperties } from './secrets';
import { profileTypeOf } from './lookup';
import { PluginIcon } from './PluginIcon';
import { schemaDefaults } from '../forms/schema';
import { SchemaFields } from '../forms';

export interface ProfileDialogProps {
  plugin: PluginInfo;
  /** The name of the plugin profile type (`PluginProfileType.name`) */
  type: string;
  /** If present, updates the plugin profile configuration */
  profile?: ProfileInfo;
  /** Returns the saved plugin profile configuration if saved, otherwise returns nothing if canceled */
  onClose(saved?: ProfileInfo): void;
}

/**
 * Reason for save failure. If the value does not conform to the schema (422), displays the original reason from
 * the workflow engine
 */
function saveErrorText(t: Translate, error: unknown): string {
  if (error instanceof ApiRequestError && error.code === 'INVALID') {
    return t('profile.dialog.invalid', { message: error.message });
  }
  return errorText(t, error);
}

/**
 * Form for creating or editing a plugin profile. The fields come from the schema of the profile type. Saved secrets
 * stay hidden, and leaving one blank keeps its value. If the workflow engine rejects a value, the form stays open and
 * shows the reason.
 */
export function ProfileDialog({ plugin, type, profile, onClose }: ProfileDialogProps) {
  const t = useT();
  const profileType = profileTypeOf(plugin, type);
  const [name, setName] = useState(profile?.name ?? '');
  // Even if the schema changes during editing, values switched between general and secret are not automatically
  // copied.
  const hidden = new Set(passwordProperties(profileType?.schema));
  const [draft, setDraft] = useState(() => ({
    values: profile?.values ?? schemaDefaults(profileType?.schema),
    hidden: new Set<string>(),
  }));
  const changed = hidden.symmetricDifference(draft.hidden);
  if (changed.size) {
    const values = { ...draft.values };
    for (const key of changed) delete values[key];
    setDraft({ values, hidden });
  }
  const { values } = draft;
  const [nameMissing, setNameMissing] = useState(false);
  const [fieldProblem, setFieldProblem] = useState(false);
  const saving = useSaveProfile();
  const formId = useId();

  const pluginName = plugin.name || plugin.id;
  const typeName = profileType?.title || type;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    setNameMissing(trimmed === '');
    if (saving.isPending || trimmed === '' || fieldProblem || !profileType) return;
    const target = profile ? { id: profile.id } : { plugin: plugin.id, type };
    saving.mutate({ ...target, name: trimmed, values }, { onSuccess: (saved) => onClose(saved) });
  };

  return (
    <Dialog
      open
      title={
        <span className="flex items-center gap-2">
          <PluginIcon plugin={plugin} />
          {t(profile ? 'profile.dialog.editTitle' : 'profile.dialog.createTitle', {
            plugin: pluginName,
            type: typeName,
          })}
        </span>
      }
      onClose={() => onClose()}
      confirm={{ form: formId, label: t('action.save'), disabled: !profileType || saving.isPending }}
    >
      {profileType ? (
        <form id={formId} noValidate className="flex flex-col gap-3.5" onSubmit={submit}>
          {profileType.description ? <p className="text-w-fg-3">{profileType.description}</p> : null}
          <Input
            label={t('field.required', { label: t('common.name') })}
            hint={t('profile.dialog.nameHint')}
            error={nameMissing ? t('profile.dialog.nameMissing') : undefined}
            required
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <SchemaFields
            schema={profileType.schema}
            value={values}
            onChange={(values) => setDraft({ values, hidden })}
            secrets={profile?.secrets}
            onProblemChange={setFieldProblem}
          />
          {saving.isError ? <Alert>{saveErrorText(t, saving.error)}</Alert> : null}
        </form>
      ) : (
        <Alert>{t('profile.dialog.unknownType', { plugin: pluginName, type })}</Alert>
      )}
    </Dialog>
  );
}
