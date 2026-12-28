import type { PluginProfileType, ProfileInfo } from '@yes-chef/core/api';
import { useProfileAction } from '../../api';
import { errorText, useT } from '../../i18n';
import { Button } from '../../ui';

/**
 * Displays only the labels and buttons declared by this profile type. The request uses only the saved profile ID
 * and button ID.
 */
export function ProfileDetails({
  type,
  profile,
  missing,
}: {
  type: PluginProfileType;
  profile: ProfileInfo;
  missing: boolean;
}) {
  const t = useT();
  const run = useProfileAction(profile.id);
  const items = type.details ?? [];
  const last = items.find((item) => item.id === run.variables);
  const message =
    last?.kind !== 'button'
      ? null
      : run.isPending
        ? t('plugin.action.pending')
        : run.isError
          ? errorText(t, run.error, { failure: last.failure })
          : run.isSuccess
            ? last.success
            : null;

  return (
    <div className="pg-profile-actions">
      {items.map((item) =>
        item.kind === 'label' ? (
          <p
            key={item.id}
            className="w-full text-w-sm leading-5 wrap-anywhere break-keep whitespace-pre-wrap text-w-fg-2"
          >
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
      {message ? (
        <p
          role="status"
          className={
            run.isPending
              ? 'w-full text-w-sm text-w-fg-2'
              : run.isSuccess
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
