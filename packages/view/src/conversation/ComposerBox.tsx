import type { ClipboardEventHandler, ComponentProps, ReactNode } from 'react';
import { cx, MarkdownEditor } from '../ui';

interface ComposerBoxProps {
  compact?: boolean;
  editor?: ComponentProps<typeof MarkdownEditor>;
  onPaste?: ClipboardEventHandler<HTMLDivElement>;
  children?: ReactNode;
  footer?: ReactNode;
}

/** The task and chat editors share the input, Markdown toolbar, preview and keyboard focus ring. */
export function ComposerBox({ compact, editor, children, onPaste, footer }: ComposerBoxProps) {
  return (
    <div
      className={cx(
        'relative',
        (editor || compact !== undefined) && 'w-composer-box',
        compact !== undefined && 'td-composer',
      )}
      data-compact={compact || undefined}
      onPaste={onPaste}
    >
      {children}
      {editor && (
        <MarkdownEditor {...editor} className={cx('w-composer-input w-scroll overflow-auto', editor.className)} />
      )}
      {footer}
    </div>
  );
}
