import type { StoredFile } from '@yes-chef/core/api';
import { useState, type ReactNode } from 'react';
import { useFileText } from '../api';
import { workspaceFileUrl } from '../api/paths';
import { SentFileViewer } from '../conversation';
import { useT } from '../i18n';
import { Icons, Spinner } from '../ui';
import { Dialog } from '../ui/Dialog';
import { renderMarkdownPreview } from '../ui/MarkdownText';

interface FileWorkspaceProps {
  owner: 'tasks' | 'chats';
  id: string;
  children: ReactNode;
}

/** Opens files sent in this task or conversation in a dialog, without leaving the screen. */
export function FileWorkspace({ owner, id, children }: FileWorkspaceProps) {
  const t = useT();
  const [file, open] = useState<StoredFile>();
  return (
    <SentFileViewer value={{ url: (path) => workspaceFileUrl(owner, id, path), open }}>
      {children}
      {file && (
        <Dialog
          open
          size="lg"
          title={file.filename}
          onClose={() => open(undefined)}
          actions={
            <a
              className="w-btn w-btn-icon"
              href={workspaceFileUrl(owner, id, file.path, true)}
              download={file.filename}
              title={t('task.saveFile')}
              aria-label={t('task.saveFile')}
            >
              <Icons.Download size={15} />
            </a>
          }
        >
          <FileContent file={file} url={workspaceFileUrl(owner, id, file.path)} />
        </Dialog>
      )}
    </SentFileViewer>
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
  if (media.startsWith('text/') || media === 'application/json') return <FileText file={file} url={url} />;
  return <Unavailable />;
}

function FileText({ file, url }: { file: StoredFile; url: string }) {
  const t = useT();
  const text = useFileText(url);
  if (text.isPending) return <Spinner className="mx-auto" />;
  if (text.isError) return <Unavailable />;
  return (
    <>
      {file.size > 65536 && <p className="w-hint mb-2">{t('task.partialPreview')}</p>}
      {file.mediaType === 'text/markdown' ? (
        renderMarkdownPreview(text.data)
      ) : (
        <pre className="font-w-mono text-[13px] leading-6 wrap-anywhere whitespace-pre-wrap select-text">
          {text.data}
        </pre>
      )}
    </>
  );
}

function Unavailable() {
  const t = useT();
  return <p className="text-w-fg-2">{t('task.previewError')}</p>;
}
