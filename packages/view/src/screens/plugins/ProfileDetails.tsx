import type { PluginProfileType, ProfileInfo } from '@yes-chef/core/api';
import { useProfileAction } from '../../api';
import { useT } from '../../i18n';
import { missingSecrets } from '../../plugins/model';
import { Badge, Button } from '../../ui';

/**
 * Displays only the labels and buttons declared by this profile type. The request uses only the saved profile ID
 * and button ID.
 */
export function ProfileDetails({ type, profile }: { type: PluginProfileType; profile: ProfileInfo }) {
  const t = useT();
  const run = useProfileAction(profile.id);
  const items = type.details ?? [];
  const missing = missingSecrets(type.schema, profile.secrets).length > 0;
  const last = items.find((item) => item.id === run.variables);
  const result = run.data;
  const message = run.isPending
    ? t('plugin.action.pending')
    : run.isError
      ? t('plugin.action.requestError')
      : !result || last?.kind !== 'button'
        ? null
        : result.ok
          ? last.success
          : result.reason === 'failed'
            ? last.failure
            : t(`plugin.action.${result.reason}`);

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {items.map((item) =>
        item.kind === 'label' ? (
          <p key={item.id} className="w-full break-words whitespace-pre-wrap text-w-fg-2">
            {item.text}
          </p>
        ) : (
          <Button
            key={item.id}
            disabled={run.isPending || missing}
            aria-label={profile.name + ' ' + item.text}
            onClick={() => run.mutate(item.id)}
          >
            {item.text}
          </Button>
        ),
      )}
      {missing && items.some((item) => item.kind === 'button') ? (
        <Badge tone="amber">{t('profile.state.missing-secret')}</Badge>
      ) : null}
      {message ? (
        <p
          role="status"
          className={
            run.isPending
              ? 'w-full text-w-sm text-w-fg-2'
              : result?.ok
                ? 'w-full text-w-sm text-w-green'
                : 'w-full text-w-sm text-w-red'
          }
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
