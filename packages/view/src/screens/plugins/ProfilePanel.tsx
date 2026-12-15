import type { JsonSchema, PluginInfo, PluginProfileType, ProfileInfo } from '@yes-chef/core/api';
import { useState } from 'react';
import { useDeleteProfile } from '../../api';
import { errorText, useT } from '../../i18n';
import { ProfileDialog } from '../../plugins/ProfileDialog';
import { Alert, Button, Spinner, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { ProfileDetails } from './ProfileDetails';
import { Muted } from './parts';
import { groupProfiles, profileSummary } from './profiles';
import { schemaFields } from '../../forms/schema';

type Action = { type: string; profile?: ProfileInfo } | { remove: ProfileInfo };
type PanelProps = { plugin: PluginInfo; profiles?: readonly ProfileInfo[]; error: unknown };

export function ProfilePanel({ plugin, profiles, error }: PanelProps) {
  const t = useT();
  const [action, choose] = useState<Action | null>(null);
  const close = () => choose(null);
  const groups = profiles && groupProfiles(plugin, profiles);
  return (
    <div className="flex flex-col gap-4">
      {plugin.profiles.length ? (
        <p className="w-hint">{t('screen.plugins.profiles.hint')}</p>
      ) : (
        <Muted>{t('screen.plugins.profiles.none')}</Muted>
      )}
      {groups ? (
        <>
          {groups.types.map((group) => (
            <ProfileGroup key={group.type.name} {...group} choose={choose} />
          ))}
          {!!groups.unknown.length && <ProfileGroup profiles={groups.unknown} choose={choose} />}
        </>
      ) : error ? (
        <Alert>{t('screen.plugins.profiles.loadFailed', { error: errorText(t, error) })}</Alert>
      ) : (
        <Spinner />
      )}
      {action &&
        ('remove' in action ? (
          <DeleteDialog profile={action.remove} onClose={close} />
        ) : (
          <ProfileDialog {...action} plugin={plugin} onClose={close} />
        ))}
    </div>
  );
}

/** For schema-removed types, displays the name and summary and allows deletion only. */
function ProfileGroup({
  type,
  profiles,
  choose,
}: {
  type?: PluginProfileType;
  profiles: ProfileInfo[];
  choose(action: Action): void;
}) {
  const t = useT();
  const title = type ? type.title || type.name : t('screen.plugins.profiles.unknownType');
  const description = type ? type.description : t('screen.plugins.profiles.unknownTypeHint');
  const label = type ? t('screen.plugins.profiles.list', { type: title }) : title;

  function row(profile: ProfileInfo) {
    const { name } = profile;
    return (
      <li key={profile.id} className="flex items-start gap-3 px-3 py-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{name}</span>
            {!type && (
              <span className="w-mono shrink-0 text-w-fg-3">
                {t('screen.plugins.profiles.type', { type: profile.type })}
              </span>
            )}
          </span>
          <Summary profile={profile} schema={type?.schema} />
          {type?.details?.length ? <ProfileDetails key={profile.updatedAt} type={type} profile={profile} /> : null}
        </div>
        {type && (
          <Button
            variant="quiet"
            aria-label={t('profile.editLabel', { name })}
            onClick={() => choose({ type: type.name, profile })}
          >
            {t('action.edit')}
          </Button>
        )}
        <Button
          variant="quiet"
          aria-label={t('screen.plugins.profiles.deleteLabel', { name })}
          onClick={() => choose({ remove: profile })}
        >
          {t('action.delete')}
        </Button>
      </li>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate font-medium">{title}</h2>
        {type && (
          <Button
            aria-label={t('screen.plugins.profiles.addLabel', { type: title })}
            onClick={() => choose({ type: type.name })}
          >
            <Icons.Plus size={14} />
            {t('common.add')}
          </Button>
        )}
      </div>
      {description && <p className="w-hint">{description}</p>}
      {profiles.length ? (
        <ul aria-label={label} className="flex flex-col divide-y divide-w-line rounded-w border border-w-line">
          {profiles.map(row)}
        </ul>
      ) : (
        <Muted>{t('screen.plugins.profiles.empty')}</Muted>
      )}
    </div>
  );
}

/** Displays in parallel format: "Name: value". If the value is stored in a secret field, it shows "Name: stored". */
function Summary({ profile, schema }: { profile: ProfileInfo; schema?: JsonSchema }) {
  const t = useT();
  const parts = profileSummary(profile, schema);
  const fields = schemaFields(schema);
  const label = (key: string) => fields.find((field) => field.name === key)?.label || key;
  if (parts.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-w-sm text-w-fg-3">
      {parts.map((part) => (
        <span
          key={part.key}
          className="break-all"
          title={!part.secret && part.value !== part.full ? part.full : undefined}
        >
          {`${label(part.key)} · ${part.secret ? t('screen.plugins.profiles.secretSaved') : part.value}`}
        </span>
      ))}
    </span>
  );
}

/** Confirms deletion and warns that workflows using the profile fail until another one is selected. */
function DeleteDialog({ profile, onClose }: { profile: ProfileInfo; onClose(): void }) {
  const t = useT();
  const remove = useDeleteProfile();

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('screen.plugins.profiles.delete.title')}
      size="sm"
      confirm={{
        danger: true,
        label: t('action.delete'),
        disabled: remove.isPending,
        onClick: () => remove.mutate(profile.id, { onSuccess: onClose }),
      }}
    >
      <p>{t('screen.plugins.profiles.delete.body', { name: profile.name })}</p>
      {remove.isError ? (
        <Alert className="mt-2">
          {t('screen.plugins.profiles.deleteFailed', { error: errorText(t, remove.error) })}
        </Alert>
      ) : null}
    </Dialog>
  );
}
