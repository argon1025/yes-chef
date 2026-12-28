import type { JsonSchema, PluginInfo, PluginProfileType, ProfileInfo } from '@yes-chef/core/api';
import { useState } from 'react';
import { useDeleteProfile } from '../../api';
import { schemaFields } from '../../forms/schema';
import { errorText, useT } from '../../i18n';
import { missingSecrets } from '../../plugins/model';
import { ProfileDialog } from '../../plugins/ProfileDialog';
import { Alert, Badge, Button, Spinner, Icons, IconButton } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { ProfileDetails } from './ProfileDetails';
import { Muted } from './parts';
import { groupProfiles, profileSummary } from './profiles';

type Action = { type: string; profile?: ProfileInfo } | { remove: ProfileInfo };
type PanelProps = { plugin: PluginInfo; profiles?: readonly ProfileInfo[]; error: unknown };

export function ProfilePanel({ plugin, profiles, error }: PanelProps) {
  const t = useT();
  const [action, choose] = useState<Action | null>(null);
  const close = () => choose(null);
  const groups = profiles && groupProfiles(plugin, profiles);
  return (
    <div className="flex flex-col gap-4">
      {!plugin.profiles.length && <Muted>{t('screen.plugins.profiles.none')}</Muted>}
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
  const description = type ? !profiles.length && type.description : t('screen.plugins.profiles.unknownTypeHint');
  const label = type ? t('screen.plugins.profiles.list', { type: title }) : title;

  function row(profile: ProfileInfo) {
    const { name } = profile;
    const missing = missingSecrets(type?.schema, profile.secrets).length > 0;
    return (
      <li key={profile.id} className="pg-profile">
        <div className="flex min-w-0 items-center gap-2">
          <span className="pg-profile-icon">
            <Icons.KeyRound size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="truncate text-w-md font-semibold" title={name}>
                {name}
              </span>
              {missing && <Badge tone="amber">{t('profile.state.missing-secret')}</Badge>}
              {!type && (
                <span className="w-mono wrap-anywhere text-w-fg-3">
                  {t('screen.plugins.profiles.type', { type: profile.type })}
                </span>
              )}
            </div>
            <Summary profile={profile} schema={type?.schema} />
          </div>
          {type && (
            <Button
              variant="quiet"
              aria-label={t('profile.editLabel', { name })}
              onClick={() => choose({ type: type.name, profile })}
            >
              <Icons.Pencil size={13} />
              {t('action.edit')}
            </Button>
          )}
          <IconButton
            className="text-w-fg-3 hover:text-w-red"
            label={t('screen.plugins.profiles.deleteLabel', { name })}
            onClick={() => choose({ remove: profile })}
          >
            <Icons.Trash2 size={15} />
          </IconButton>
        </div>
        {type?.details?.length ? (
          <ProfileDetails key={profile.updatedAt} type={type} profile={profile} missing={missing} />
        ) : null}
      </li>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] leading-6 font-[650] tracking-tight wrap-anywhere">{title}</h2>
          {description && <p className="mt-1 wrap-anywhere break-keep text-w-fg-2">{description}</p>}
        </div>
        {type && (
          <Button
            variant="primary"
            aria-label={t('screen.plugins.profiles.addLabel', { type: title })}
            onClick={() => choose({ type: type.name })}
          >
            <Icons.Plus size={14} />
            {t('common.add')}
          </Button>
        )}
      </div>
      {profiles.length ? (
        <ul aria-label={label} className="flex flex-col gap-3">
          {profiles.map(row)}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-w-lg border border-dashed border-w-line-2 bg-w-sunken/50 p-6 text-center">
          <Icons.KeyRound size={20} className="text-w-fg-3" />
          <Muted>{t('screen.plugins.profiles.empty')}</Muted>
        </div>
      )}
    </section>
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
    <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-w-sm text-w-fg-3">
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
