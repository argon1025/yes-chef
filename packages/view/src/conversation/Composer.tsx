import { useId, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { errorText, useT } from '../i18n';
import { Button, Icons } from '../ui';
import { isSendKey, messageText } from './message';

interface ComposerProps {
  inputRef?: Ref<HTMLTextAreaElement>;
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
}

export function Composer({
  inputRef,
  draft,
  onDraft,
  onSend,
  sending,
  error,
  top,
  tools,
  end,
  disabled = false,
  placeholder,
}: ComposerProps) {
  const t = useT();
  const id = useId();

  const text = messageText(draft);
  const blocked = text === null || sending || disabled;
  const submit = () => {
    if (blocked) return;
    onSend(text, () => onDraft(''));
  };
  const send = (
    <Button type="submit" variant="primary" className="ml-auto" disabled={blocked}>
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
    <form className="td-composer" data-tools={!!tools || undefined} onSubmit={onSubmit}>
      <div className="td-composer-box">
        {top}
        <label htmlFor={id} className="sr-only">
          {t('task.message')}
        </label>
        <textarea
          ref={inputRef}
          id={id}
          className="td-composer-input w-scroll"
          rows={1}
          // Opens the task conversation immediately for immediate use.
          autoFocus
          placeholder={placeholder ?? t('task.messagePlaceholder')}
          value={draft}
          aria-describedby={`${id}-hint`}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="td-composer-bar flex items-center gap-2 pt-1.5 pr-2 pb-2 pl-3.5">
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
            send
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
