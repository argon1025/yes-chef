import { useStreamStatus, type StreamStatus } from '../api/stream';
import { useT } from '../i18n';
import { type Tone } from '../ui';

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
