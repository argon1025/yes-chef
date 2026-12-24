import type { StoredFile } from '@yes-chef/core/api';
import { useState, type ReactNode } from 'react';
import { FileDownload, TextFile } from '../../files';
import { workspaceFileUrl } from '../../api/paths';
import { ConversationLayout } from '../../conversation';
import { useT } from '../../i18n';
import { Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { renderMarkdownPreview } from '../../ui/MarkdownText';

export function ChatFiles({ chat, children }: { chat: string; children: ReactNode }) {
  const t = useT();
  const [file, open] = useState<StoredFile>();
  function renderFiles(files: readonly StoredFile[]) {
    return (
      <ul aria-label={t('attachment.list')} className="mt-2 flex flex-wrap gap-2">
        {files.map((file) => (
          <li key={file.path} className="max-w-60 min-w-0">
            <button
              type="button"
              aria-label={t('task.preview', { name: file.filename })}
              title={file.filename}
              onClick={() => open(file)}
              className="flex h-full max-w-full min-w-0 items-center gap-1.5 rounded-w border border-w-line bg-w-panel p-1.5 text-[12.5px] text-w-fg-2 hover:border-w-line-2 hover:bg-w-hover"
            >
              {file.mediaType.startsWith('image/') ? (
                <img
                  alt=""
                  loading="lazy"
                  src={workspaceFileUrl('chats', chat, file.path)}
                  className="size-12 shrink-0 rounded-w-sm object-cover"
                />
              ) : (
                <Icons.FileText size={15} className="shrink-0" />
              )}
              <span className="truncate">{file.filename}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ConversationLayout value={{ renderFiles }}>
      {children}
      {file && (
        <Dialog
          open
          size="lg"
          title={file.filename}
          onClose={() => open(undefined)}
          actions={<FileDownload owner="chats" id={chat} file={file} />}
        >
          <FileContent file={file} url={workspaceFileUrl('chats', chat, file.path)} />
        </Dialog>
      )}
    </ConversationLayout>
  );
}

function FileContent({ file, url }: { file: StoredFile; url: string }) {
  const [failed, setFailed] = useState(false);
  const { mediaType: media, filename } = file;
  const fail = () => setFailed(true);
  if (failed) return <Unavailable />;
  if (media.startsWith('image/'))
    return <img src={url} alt={filename} onError={fail} className="h-full w-full object-contain" />;
  if (media.startsWith('video/')) return <video src={url} controls onError={fail} className="h-full w-full" />;
  if (media.startsWith('audio/')) return <audio src={url} controls onError={fail} className="w-full" />;
  if (media === 'application/pdf') return <iframe title={filename} src={url} className="h-full w-full" />;
  if (media.startsWith('text/') || media === 'application/json')
    return (
      <TextFile url={url} size={file.size}>
        {(text) =>
          media === 'text/markdown' ? (
            renderMarkdownPreview(text)
          ) : (
            <pre className="font-w-mono text-[13px] leading-6 wrap-anywhere whitespace-pre-wrap select-text">
              {text}
            </pre>
          )
        }
      </TextFile>
    );
  return <Unavailable />;
}

function Unavailable() {
  const t = useT();
  return <p className="text-w-fg-2">{t('task.previewError')}</p>;
}
