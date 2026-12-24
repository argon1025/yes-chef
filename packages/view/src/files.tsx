import type { StoredFile } from '@yes-chef/core/api';
import type { ReactNode } from 'react';
import { FILE_PREVIEW_BYTES, useFileText } from './api';
import { workspaceFileUrl } from './api/paths';
import { useT } from './i18n';
import { Icons, Spinner } from './ui';

export function FileDownload({ owner, id, file }: { owner: 'tasks' | 'chats'; id: string; file: StoredFile }) {
  const t = useT();
  const { path, filename } = file;
  return (
    <a
      className="w-btn w-btn-icon"
      href={workspaceFileUrl(owner, id, path, true)}
      download={filename}
      title={t('task.saveFile')}
      aria-label={t('task.saveFile')}
    >
      <Icons.Download size={15} />
    </a>
  );
}

interface TextFileProps {
  url: string;
  size: number;
  children(text: string): ReactNode;
}

export function TextFile({ url, size, children }: TextFileProps) {
  const t = useT();
  const text = useFileText(url);
  if (text.isPending) return <Spinner className="m-auto" />;
  if (text.isError) return <p className="m-auto text-w-fg-2">{t('task.previewError')}</p>;
  return (
    <>
      {size > FILE_PREVIEW_BYTES && <p className="w-hint mb-2">{t('task.partialPreview')}</p>}
      {children(text.data)}
    </>
  );
}
