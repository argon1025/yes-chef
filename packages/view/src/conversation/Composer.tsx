import { useId, useRef, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { errorText, useT } from '../i18n';
import { Button, Icons, MarkdownEditor } from '../ui';
import { isSendKey, messageText } from './message';

interface ComposerProps {
  inputRef?: Ref<HTMLTextAreaElement>;
  renderPreview(text: string): ReactNode;
  draft: string;
  onDraft(draft: string): void;
  onSend(text: string, onSent: () => void): void;
  sending: boolean;
  error: unknown;
  top?: ReactNode;
  tools?: ReactNode;
  end?: ReactNode;
  disabled?: boolean;
  placeholder?: string;
  compact?: boolean;
}

export function Composer({
  inputRef,
  renderPreview,
  draft,
  onDraft: setDraft,
  onSend,
  sending,
  error,
  top,
  tools,
  end,
  disabled = false,
  placeholder,
  compact = false,
}: ComposerProps) {
  const t = useT();
  const id = useId();
  const edits = useRef(0);
  const onDraft = (next: string) => {
    edits.current++;
    setDraft(next);
  };

  const text = messageText(draft);
  const blocked = text === null || sending || disabled;
  const submit = () => {
    if (blocked) return;
    // A slow response must not erase the next message.
    const revision = edits.current;
    onSend(text, () => {
      if (edits.current === revision) setDraft('');
    });
  };
  const inline = compact && !tools && !end;
  const send = (
    <Button type="submit" variant="primary" className={inline ? 'ml-1' : 'ml-auto'} disabled={blocked}>
      <Icons.ArrowUp size={14} />
      {t('task.send')}
    </Button>
  );
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!isSendKey(event.nativeEvent)) return;
    event.preventDefault();
    submit();
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit();
  };

  return (
    <form
      className="td-composer"
      data-tools={!!tools || undefined}
      data-compact={inline || undefined}
      onSubmit={onSubmit}
    >
      <div className="w-composer-box">
        {top}
        <label htmlFor={id} className="sr-only">
          {t('task.message')}
        </label>
        <MarkdownEditor
          renderPreview={renderPreview}
          ref={inputRef}
          id={id}
          className="w-composer-input w-scroll overflow-auto"
          rows={inline ? 1 : 2}
          toolbarEnd={inline ? send : undefined}
          autoFocus
          placeholder={placeholder ?? t('task.messagePlaceholder')}
          value={draft}
          aria-describedby={`${id}-hint`}
          aria-invalid={error ? true : undefined}
          onChange={onDraft}
          onKeyDown={onKeyDown}
        />
        <div className={inline ? 'sr-only' : 'td-composer-bar flex items-center gap-2 pt-1.5 pr-2 pb-2 pl-3.5'}>
          {tools}
          <span id={`${id}-hint`} className={tools ? 'sr-only' : 'td-composer-hint'}>
            <kbd>Enter</kbd> {t('task.send')} · <kbd>Shift+Enter</kbd> {t('task.newline')}
          </span>
          {end ? (
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {end}
              {send}
            </div>
          ) : (
            !inline && send
          )}
        </div>
      </div>
      {error ? (
        <p role="alert" className="w-inline-error">
          {errorText(t, error)}
        </p>
      ) : null}
    </form>
  );
}
