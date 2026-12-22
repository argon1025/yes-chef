import { MAX_ATTACHMENT_BYTES } from '@yes-chef/workflow';
import type { StoredFile } from '@yes-chef/core/api';
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ClipboardEvent,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { useT } from '../i18n';
import { IconButton, Icons } from '../ui';
import { droppedFiles, pastedFiles } from './message';

export type SetFiles = Dispatch<SetStateAction<File[]>>;

/** Reads files from the workspace of the surrounding task or conversation. */
export const SentFileViewer = createContext<{ url(path: string): string; open(file: StoredFile): void } | null>(null);

/** Files stay in the browser until the message is sent. The chat input and the task form share this behavior. */
export function useAttachments(files: readonly File[], onChange: SetFiles, disabled = false) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<'tooLarge' | 'folder'>();
  const [dragging, setDragging] = useState(false);

  function add(added: readonly File[]) {
    if (!added.length || disabled) return;
    const size = [...files, ...added].reduce((sum, file) => sum + file.size, 0);
    setProblem(size > MAX_ATTACHMENT_BYTES ? 'tooLarge' : undefined);
    if (size <= MAX_ATTACHMENT_BYTES) onChange((current) => [...current, ...added]);
  }

  const onDrag = useEffectEvent((event: DragEvent) => {
    const data = event.dataTransfer;
    if (!data?.types.includes('Files')) return;
    // Otherwise the browser opens the file and the draft is lost.
    event.preventDefault();
    const modal = document.querySelector('[aria-modal="true"]');
    const blocked = disabled || (modal !== null && !modal.contains(input.current));
    if (event.type === 'dragover') {
      data.dropEffect = blocked ? 'none' : 'copy';
      setDragging(!blocked);
      return;
    }
    setDragging(false);
    if (blocked) return;
    const dropped = droppedFiles(data);
    if (dropped) add(dropped);
    else setProblem('folder');
  });
  // Accept files anywhere on the screen, so a drop just outside the message box still works.
  useEffect(() => {
    const drag = (event: DragEvent) => onDrag(event);
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false);
    };
    window.addEventListener('dragover', drag);
    window.addEventListener('drop', drag);
    window.addEventListener('dragleave', leave);
    return () => {
      window.removeEventListener('dragover', drag);
      window.removeEventListener('drop', drag);
      window.removeEventListener('dragleave', leave);
    };
  }, []);

  return {
    onPaste(event: ClipboardEvent) {
      const pasted = pastedFiles(event.clipboardData);
      if (!pasted.length) return;
      event.preventDefault();
      add(pasted);
    },
    button: (
      <>
        <IconButton
          className="size-6.5 rounded-w-sm"
          label={t('attachment.add')}
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          <Icons.Paperclip size={15} />
        </IconButton>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          aria-label={t('attachment.add')}
          onChange={(event) => {
            add(Array.from(event.target.files ?? []));
            // Selecting the same file again must fire another change event.
            event.target.value = '';
          }}
        />
      </>
    ),
    /** The parent must be positioned, because the drop hint covers it. */
    tray: (
      <>
        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-[inherit] border-2 border-dashed border-w-blue bg-w-raised text-w-blue">
            <Icons.Paperclip size={16} />
            {t('attachment.drop')}
          </div>
        )}
        {files.length > 0 && (
          <ul aria-label={t('attachment.list')} className="col-span-full flex flex-wrap gap-1.5 px-2.5 pt-2.5">
            {files.map((file, index) => (
              <li
                key={index}
                className="flex max-w-60 min-w-0 items-center gap-1.5 rounded-w border border-w-line-2 bg-w-panel py-1 pr-1 pl-1.5 text-[12.5px]"
              >
                {file.type.startsWith('image/') ? <LocalImage file={file} /> : <Icons.FileText size={15} />}
                <span className="truncate" title={file.name}>
                  {file.name}
                </span>
                <IconButton
                  className="size-5.5 rounded-w-sm"
                  label={t('attachment.remove', { name: file.name })}
                  onClick={() => {
                    setProblem(undefined);
                    onChange((current) => current.filter((item) => item !== file));
                  }}
                >
                  <Icons.X size={13} />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        {problem && (
          <p role="alert" className="w-inline-error col-span-full px-2.5 pt-2">
            {t(`attachment.${problem}`, { megabytes: MAX_ATTACHMENT_BYTES / 1024 / 1024 })}
          </p>
        )}
      </>
    ),
  };
}

function LocalImage({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!image.current) return;
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img ref={image} alt="" className="size-8 shrink-0 rounded-w-sm object-cover" />;
}

/** Files the user already sent. */
export function SentFiles({ files }: { files: readonly StoredFile[] | undefined }) {
  const t = useT();
  const viewer = useContext(SentFileViewer);
  if (!files?.length || !viewer) return null;
  return (
    <ul aria-label={t('attachment.list')} className="mt-2 flex flex-wrap gap-2">
      {files.map((file) => (
        <li key={file.path} className="max-w-60 min-w-0">
          <button
            type="button"
            aria-label={t('task.preview', { name: file.filename })}
            title={file.filename}
            onClick={() => viewer.open(file)}
            className="flex h-full max-w-full min-w-0 items-center gap-1.5 rounded-w border border-w-line bg-w-panel p-1.5 text-[12.5px] text-w-fg-2 hover:border-w-line-2 hover:bg-w-hover"
          >
            {file.mediaType.startsWith('image/') ? (
              <img
                alt=""
                loading="lazy"
                src={viewer.url(file.path)}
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
