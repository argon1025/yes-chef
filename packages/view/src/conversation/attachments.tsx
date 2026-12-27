import { MAX_ATTACHMENT_BYTES } from '@yes-chef/workflow';
import type { StoredFile } from '@yes-chef/core/api';
import {
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ClipboardEvent,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { useT } from '../i18n';
import { Button, IconButton, Icons, type MarkdownEditor } from '../ui';
import { ComposerBox } from './ComposerBox';
import { ConversationLayout } from './ConversationLayout';
import { droppedFiles, pastedFiles } from './message';

export type SetFiles = (update: (files: File[]) => File[]) => void;

type AttachmentInputProps = {
  compact?: boolean;
  files: readonly File[];
  onFiles: SetFiles;
  disabled?: boolean;
  top?: ReactNode;
  footer?: ReactNode;
} & ({ editor: ComponentProps<typeof MarkdownEditor>; children?: never } | { editor?: never; children: ReactNode });

/** One file tray and one picker per submission, even when the input contains several fields. */
export function AttachmentInput({
  compact,
  files,
  onFiles,
  disabled = false,
  top,
  footer,
  editor,
  children,
}: AttachmentInputProps) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<'tooLarge' | 'folder'>();
  const [dragging, setDragging] = useState(false);

  function add(added: readonly File[]) {
    if (!added.length || disabled) return;
    const size = [...files, ...added].reduce((sum, file) => sum + file.size, 0);
    setProblem(size > MAX_ATTACHMENT_BYTES ? 'tooLarge' : undefined);
    if (size <= MAX_ATTACHMENT_BYTES) onFiles((current) => [...current, ...added]);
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
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener('dragover', drag, { signal });
    window.addEventListener('drop', drag, { signal });
    window.addEventListener(
      'dragleave',
      (event) => {
        if (!event.relatedTarget) setDragging(false);
      },
      { signal },
    );
    return () => controller.abort();
  }, []);

  function onPaste(event: ClipboardEvent) {
    const pasted = pastedFiles(event.clipboardData);
    if (!pasted.length) return;
    event.preventDefault();
    add(pasted);
  }
  const picker = (
    <>
      {editor ? (
        <IconButton
          className="size-6.5 rounded-w-sm"
          label={t('attachment.add')}
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          <Icons.Paperclip size={15} />
        </IconButton>
      ) : (
        <Button
          className="h-10 w-full border border-dashed border-w-line-2 bg-w-sunken"
          variant="quiet"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          <Icons.Paperclip size={15} />
          {t('attachment.add')}
          <span aria-hidden="true" className="w-hint">
            {t('attachment.dragHint')}
          </span>
        </Button>
      )}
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
  );

  return (
    <ComposerBox
      compact={compact}
      onPaste={onPaste}
      footer={footer}
      editor={
        editor && {
          ...editor,
          disabled,
          toolbarEnd: (
            <>
              {picker}
              {editor.toolbarEnd}
            </>
          ),
        }
      }
    >
      {top}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-[inherit] border-2 border-dashed border-w-blue bg-w-raised text-w-blue">
          <Icons.Paperclip size={16} />
          {t('attachment.drop')}
        </div>
      )}
      {files.length > 0 && (
        <ul
          aria-label={t('attachment.list')}
          className={editor ? 'col-span-full flex flex-wrap gap-1.5 px-2.5 pt-2.5' : 'mb-3 flex flex-wrap gap-1.5'}
        >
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
                disabled={disabled}
                onClick={() => {
                  setProblem(undefined);
                  onFiles((current) => current.filter((item) => item !== file));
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
      {!editor && (
        <>
          <div className="flex min-w-0 flex-col gap-4">{children}</div>
          <div className="mt-4 flex">{picker}</div>
        </>
      )}
    </ComposerBox>
  );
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
  const { renderFiles } = useContext(ConversationLayout);
  return files?.length && renderFiles ? renderFiles(files) : null;
}
