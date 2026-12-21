import type { Marks } from './locations';
import { useEffect, useRef, useState } from 'react';
import { useFileText } from '../../../api';
import { taskFileUrl } from '../../../api/paths';
import { useT } from '../../../i18n';
import { displayValue } from '../../../json';
import { Button, Icons, Input, Spinner } from '../../../ui';
import { ImageView } from './ImageView';
import { TextView } from './TextView';
import { nameOf, type Source } from './source';

export function Thumbnail({ source, task }: { source: Source; task: string }) {
  const file = source.file;
  if (file?.mediaType.startsWith('image/'))
    return <img alt="" loading="lazy" src={taskFileUrl(task, source.record.run, file.id)} />;
  const Icon = file?.mediaType.startsWith('video/')
    ? Icons.Film
    : file?.mediaType.startsWith('audio/')
      ? Icons.Music
      : file?.mediaType === 'text/csv'
        ? Icons.Table2
        : Icons.FileText;
  return <Icon size={22} />;
}

export function Download({ task, source }: { task: string; source: Source }) {
  const t = useT();
  if (!source.file) return null;
  const { id, filename } = source.file;
  return (
    <a
      className="w-btn w-btn-icon"
      href={taskFileUrl(task, source.record.run, id, true)}
      download={filename}
      title={t('task.saveFile')}
      aria-label={t('task.saveFile')}
    >
      <Icons.Download size={15} />
    </a>
  );
}

export function Preview({ task, source, ...marks }: Marks & { task: string; source: Source }) {
  const file = source.file;
  return (
    <div className="cp-preview w-scroll" key={JSON.stringify(source.ref)}>
      {file ? (
        <FileView
          url={taskFileUrl(task, source.record.run, file.id)}
          media={file.mediaType}
          size={file.size}
          name={nameOf(source)}
          {...marks}
        />
      ) : (
        <TextView
          text={displayValue(source.value)}
          media={typeof source.value === 'string' ? 'text/plain' : 'value'}
          {...marks}
        />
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
      return <FileText url={url} size={size} media={media} {...marks} />;
  }
  return <p className="m-auto text-w-fg-2">{t('task.previewError')}</p>;
}

function FileText({ url, size, ...props }: Marks & { url: string; size: number; media: string }) {
  const text = useFileText(url);
  const t = useT();
  if (text.isPending) return <Spinner className="m-auto" />;
  if (text.isError) return <p className="m-auto text-w-fg-2">{t('task.previewError')}</p>;
  return (
    <>
      {size > 65536 && <p className="w-hint mb-2">{t('task.partialPreview')}</p>}
      <TextView text={text.data} {...props} />
    </>
  );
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
