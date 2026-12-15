import { useUpdate } from '../api';
import { useStreamStatus, type StreamStatus } from '../api/stream';
import { useT } from '../i18n';
import { type Tone, Icons } from '../ui';

const CONNECTION_TONE: Record<StreamStatus, Tone> = { connecting: 'grey', connected: 'green', reconnecting: 'amber' };

export function ConnectionIndicator() {
  const t = useT();
  const status = useStreamStatus((state) => state.status);
  const label = t(`connection.${status}`);

  return (
    <span
      role="status"
      aria-label={label}
      title={status === 'reconnecting' ? t('connection.lost') : label}
      className="w-connection"
      data-tone={CONNECTION_TONE[status]}
    >
      <i className="w-dot" data-pulse={status === 'connected' ? undefined : ''} />
      {label}
    </span>
  );
}

export function UpdateIndicator() {
  const t = useT();
  const { data } = useUpdate();
  if (!data?.available) return null;

  const version = data.latest ?? '';
  const label = t('update.available', { version });
  const icon = <Icons.ArrowUp size={14} />;

  if (!data.url) {
    return (
      <span role="img" aria-label={label} title={label} className="grid size-6 shrink-0 place-items-center text-w-blue">
        {icon}
      </span>
    );
  }
  return (
    <a
      href={data.url}
      // In Electron, the desktop should forward new window requests to the default browser.
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={t('update.open', { version })}
      className="w-side-icon text-w-blue"
    >
      {icon}
      <i className="absolute top-[3px] right-[3px] size-[5px] rounded-full bg-current ring-2 ring-w-page" />
    </a>
  );
}
