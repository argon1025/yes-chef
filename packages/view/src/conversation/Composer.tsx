import { useId, useRef, type ReactNode, type Ref } from 'react';
import { errorText, useT } from '../i18n';
import { Button, Icons } from '../ui';
import { AttachmentInput, type SetFiles } from './attachments';
import { isSendKey, messageText } from './message';

interface ComposerProps {
  inputRef?: Ref<HTMLTextAreaElement>;
  renderPreview(text: string): ReactNode;
  draft: string;
  onDraft(draft: string): void;
  files: readonly File[];
  onFiles: SetFiles;
  onSend(text: string, files: readonly File[], onSent: () => void): void;
  sending: boolean;
  error: unknown;
  top?: ReactNode;
  tools?: ReactNode;
  end?: ReactNode;
  disabled?: boolean;
  sendDisabled?: boolean;
  placeholder?: string;
}

export function Composer({
  inputRef,
  renderPreview,
  draft,
  onDraft: setDraft,
  files,
  onFiles,
  onSend,
  sending,
  error,
  top,
  tools,
  end,
  disabled = false,
  sendDisabled = false,
  placeholder,
}: ComposerProps) {
  const t = useT();
  const id = useId();
  const edits = useRef(0);
  const onDraft = (next: string) => {
    edits.current++;
    setDraft(next);
  };

  const text = messageText(draft);
  const blocked = text === null || sending || disabled || sendDisabled;
  const submit = () => {
    if (blocked) return;
    // A slow response must not erase the next message.
    const revision = edits.current;
    onSend(text, files, () => {
      if (edits.current === revision) setDraft('');
      onFiles((current) => current.filter((file) => !files.includes(file)));
    });
  };
  const inline = !tools && !end;
  const send = (
    <Button type="submit" variant="primary" className={inline ? 'ml-1' : undefined} disabled={blocked}>
      <Icons.ArrowUp size={14} />
      {t('task.send')}
    </Button>
  );
  return (
    <form
      className="td-composer"
      data-compact={inline || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <AttachmentInput
        files={files}
        onFiles={onFiles}
        disabled={disabled}
        top={top}
        editor={{
          renderPreview,
          ref: inputRef,
          rows: inline ? 1 : 2,
          toolbarEnd: inline && send,
          autoFocus: true,
          placeholder: placeholder ?? t('task.messagePlaceholder'),
          value: draft,
          'aria-label': t('task.message'),
          'aria-describedby': id,
          'aria-invalid': error ? true : undefined,
          onChange: onDraft,
          onKeyDown(event) {
            if (isSendKey(event.nativeEvent)) {
              event.preventDefault();
              submit();
            }
          },
        }}
        footer={
          <>
            <span id={id} className="sr-only">
              Enter {t('task.send')} · Shift+Enter {t('task.newline')}
            </span>
            {!inline && (
              <div className="td-composer-bar">
                {tools}
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  {end}
                  {send}
                </div>
              </div>
            )}
          </>
        }
      />
      {error ? (
        <p role="alert" className="w-inline-error">
          {errorText(t, error)}
        </p>
      ) : null}
    </form>
  );
}
