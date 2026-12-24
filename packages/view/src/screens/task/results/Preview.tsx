import type { JsonValue, StoredFile } from '@yes-chef/core/api';
import type { Marks } from './locations';
import { useEffect, useRef, useState } from 'react';
import { TextFile } from '../../../files';
import { workspaceFileUrl } from '../../../api/paths';
import { useT } from '../../../i18n';
import { displayValue } from '../../../json';
import { Button, Icons, Input } from '../../../ui';
import { ImageView } from './ImageView';
import { TextView } from './TextView';

export function Thumbnail({ file, task }: { file?: StoredFile; task: string }) {
  if (file?.mediaType.startsWith('image/'))
    return <img alt="" loading="lazy" src={workspaceFileUrl('tasks', task, file.path)} />;
  const Icon = file?.mediaType.startsWith('video/')
    ? Icons.Film
    : file?.mediaType.startsWith('audio/')
      ? Icons.Music
      : file?.mediaType === 'text/csv'
        ? Icons.Table2
        : Icons.FileText;
  return <Icon size={22} />;
}

interface PreviewProps extends Marks {
  task: string;
  name: string;
  file?: StoredFile;
  value?: JsonValue;
}

export function Preview({ task, name, file, value, ...marks }: PreviewProps) {
  return (
    <div className="cp-preview w-scroll">
      {file ? (
        <FileView
          url={workspaceFileUrl('tasks', task, file.path)}
          media={file.mediaType}
          size={file.size}
          name={name}
          {...marks}
        />
      ) : (
        <TextView text={displayValue(value)} media={typeof value === 'string' ? 'text/plain' : 'value'} {...marks} />
      )}
    </div>
  );
}

function FileView({
  url,
  media,
  size,
  name,
  ...marks
}: Marks & { url: string; media: string; size: number; name: string }) {
  const t = useT();
  const [error, setError] = useState(false);
  if (!error) {
    if (media.startsWith('image/')) return <ImageView url={url} name={name} fail={() => setError(true)} {...marks} />;
    if (media.startsWith('video/') || media.startsWith('audio/'))
      return <Player url={url} video={media.startsWith('video/')} fail={() => setError(true)} {...marks} />;
    if (media === 'application/pdf') {
      const page = marks.location?.kind === 'page' ? marks.location.page : undefined;
      return (
        <div className="flex h-full min-h-0 flex-col gap-3">
          {marks.locate && (
            <Input
              className="max-w-36"
              type="number"
              label={t('results.page')}
              min={1}
              value={page ?? ''}
              onChange={(e) => {
                const value = e.target.valueAsNumber;
                marks.locate?.(Number.isInteger(value) && value > 0 ? { kind: 'page', page: value } : undefined);
              }}
            />
          )}
          <iframe title={name} src={page ? url + '#page=' + page : url} className="min-h-48 w-full flex-1" />
        </div>
      );
    }
    if (media.startsWith('text/') || media === 'application/json')
      return (
        <TextFile url={url} size={size}>
          {(text) => <TextView text={text} media={media} {...marks} />}
        </TextFile>
      );
  }
  return <p className="m-auto text-w-fg-2">{t('task.previewError')}</p>;
}

function Player({ url, video, location, locate, active, fail }: Marks & { url: string; video: boolean; fail(): void }) {
  const t = useT();
  const range = location?.kind === 'time' ? location : undefined;
  const Media = video ? 'video' : 'audio';
  const player = useRef<HTMLVideoElement>(null);
  function time() {
    return Math.max(0, Math.round((player.current?.currentTime ?? 0) * 1000));
  }
  useEffect(() => {
    const el = player.current;
    if (active !== undefined && range && el && el.readyState > 0) {
      el.pause();
      el.currentTime = range.startMs / 1000;
    }
  }, [active, range]);
  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center gap-3">
      <Media
        ref={player}
        className="min-h-12 w-full"
        src={url}
        controls
        preload="metadata"
        onError={fail}
        onLoadedMetadata={(e) => {
          if (range) e.currentTarget.currentTime = range.startMs / 1000;
        }}
        onTimeUpdate={(e) => {
          if ((!locate || active !== undefined) && range?.endMs !== undefined && time() >= range.endMs)
            e.currentTarget.pause();
        }}
      />
      {locate && (
        <div className="cp-time flex flex-wrap gap-2">
          <Button onClick={() => locate({ kind: 'time', startMs: time() })}>
            <Icons.MapPin size={14} />
            {t('results.startTime')}
          </Button>
          <Button
            disabled={!range}
            onClick={() => {
              const endMs = time();
              if (range && endMs > range.startMs) locate({ ...range, endMs });
            }}
          >
            {t('results.endTime')}
          </Button>
        </div>
      )}
    </div>
  );
}
