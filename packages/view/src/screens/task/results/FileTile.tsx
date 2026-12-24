import type { StoredFile } from '@yes-chef/core/api';
import type { ReactNode } from 'react';
import { useT } from '../../../i18n';
import { Thumbnail } from './Preview';
import './results.css';

interface FileTileProps {
  task: string;
  file: StoredFile;
  label: string;
  name: string;
  title: string;
  detail?: ReactNode;
  onClick(): void;
}

export function FileCaption({ task, file, name, detail }: Pick<FileTileProps, 'task' | 'file' | 'name' | 'detail'>) {
  return (
    <>
      <span className="cp-thumbnail">
        <Thumbnail task={task} file={file} />
      </span>
      <span className="cp-file-name">
        <span className="truncate">{name}</span>
        {detail}
      </span>
    </>
  );
}

export function FileTile({ label, title, onClick, ...caption }: FileTileProps) {
  return (
    <button type="button" className="cp-attachment" onClick={onClick} aria-label={label} title={title}>
      <FileCaption {...caption} />
    </button>
  );
}

interface SentAttachmentsProps {
  task: string;
  files: readonly StoredFile[];
  inspect(file: StoredFile): void;
}

export function SentAttachments({ task, files, inspect }: SentAttachmentsProps) {
  const t = useT();
  return (
    <ul className="cp-gallery" aria-label={t('attachment.list')}>
      {files.map((file) => (
        <li key={file.path} className="min-w-0">
          <FileTile
            task={task}
            file={file}
            name={file.filename}
            title={file.filename}
            label={t('task.preview', { name: file.filename })}
            onClick={() => inspect(file)}
          />
        </li>
      ))}
    </ul>
  );
}
