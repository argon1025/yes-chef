import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Bold, Code, Eye, Heading2, Italic, List, Pencil, TextQuote, Type } from 'lucide-react';
import { useT } from '../i18n';
import { Button, IconButton } from './Button';

const formats = [
  { label: 'markdown.bold', icon: Bold, marker: '**' },
  { label: 'markdown.italic', icon: Italic, marker: '*' },
  { label: 'markdown.code', icon: Code, marker: '`' },
  { label: 'markdown.heading', icon: Heading2, marker: '## ' },
  { label: 'markdown.list', icon: List, marker: '- ' },
  { label: 'markdown.quote', icon: TextQuote, marker: '> ' },
] as const;

function format(input: HTMLTextAreaElement, marker: string, onChange: (text: string) => void) {
  const { value, selectionStart: start, selectionEnd: end } = input;
  const selected = value.slice(start, end);
  function replace(from: number, to: number, text: string) {
    input.focus();
    input.setSelectionRange(from, to);
    // Native insertion fires the input event and keeps the edit in Chromium's undo history.
    if (!document.execCommand?.('insertText', false, text)) {
      input.setRangeText(text);
      onChange(input.value);
    }
  }

  if (marker.endsWith(' ')) {
    const from = value.slice(0, start).lastIndexOf('\n') + 1;
    const to = selected.endsWith('\n') ? end - 1 : end;
    const lines = value.slice(from, to).split('\n');
    const remove = lines.every((line) => line.startsWith(marker));
    const replacement = lines.map((line) => (remove ? line.slice(marker.length) : marker + line)).join('\n');
    replace(from, to, replacement);
    const next = from + replacement.length;
    input.setSelectionRange(start === end ? next : from, next);
    return;
  }
  const block = marker === '`' && selected.includes('\n');
  const left = block ? '```\n' : marker;
  const right = block ? '\n```' : marker;
  const unwrap = value.slice(0, start).endsWith(left) && value.startsWith(right, end);
  if (unwrap) {
    replace(start - left.length, end + right.length, selected);
  } else {
    replace(start, end, left + selected + right);
  }
  const offset = unwrap ? -left.length : left.length;
  input.setSelectionRange(start + offset, end + offset);
}

export type MarkdownEditorProps = Omit<ComponentProps<'textarea'>, 'value' | 'onChange'> & {
  value: string;
  onChange(text: string): void;
  renderPreview(text: string): ReactNode;
  toolbarEnd?: ReactNode;
  compactTools?: boolean;
};

export function MarkdownEditor({
  value,
  onChange,
  onKeyDown,
  ref,
  className,
  renderPreview,
  toolbarEnd,
  compactTools,
  ...attrs
}: MarkdownEditorProps) {
  const t = useT();
  const input = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => input.current!, []);
  const [preview, setPreview] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const showing = preview !== undefined;
  // A sent message, a new run or an inserted suggestion can replace the draft from outside.
  if (showing && preview !== value) setPreview(undefined);
  const wasPreview = useRef(false);
  useLayoutEffect(() => {
    if (wasPreview.current && !showing) input.current?.focus();
    wasPreview.current = showing;
  }, [showing]);

  function apply(marker: string) {
    format(input.current!, marker, onChange);
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const key = event.key.toLowerCase();
      if (key === 'b' || key === 'i') {
        event.preventDefault();
        apply(key === 'b' ? '**' : '*');
        return;
      }
    }
    onKeyDown?.(event);
  }

  return (
    <div className={compactTools ? 'relative min-w-0' : 'min-w-0'}>
      <textarea
        {...attrs}
        className={className}
        ref={input}
        hidden={showing}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={keyDown}
      />
      {showing && (
        <div className={className} role="region" aria-label={t('markdown.preview')} tabIndex={0}>
          {renderPreview(preview)}
        </div>
      )}
      {compactTools && !showing && !value.includes('\n') && (
        <IconButton
          className="absolute top-1 right-1 size-7"
          label={t('markdown.tools')}
          aria-expanded={expanded}
          disabled={attrs.disabled}
          onClick={() => {
            setExpanded(!expanded);
            input.current?.focus();
          }}
        >
          <Type size={15} />
        </IconButton>
      )}
      <div
        hidden={compactTools && !expanded && !showing && !value.includes('\n')}
        role="group"
        aria-label={t('markdown.tools')}
        className="flex flex-wrap items-center gap-0.5 border-t border-w-line px-1.5 py-1"
      >
        {showing ? (
          <span className="flex items-center gap-1.5 px-1.5 text-w-sm text-w-fg-3">
            <Eye size={14} />
            {t('markdown.preview')}
          </span>
        ) : (
          formats.map(({ label, icon: Icon, marker }) => (
            <IconButton
              key={label}
              className="size-6.5 rounded-w-sm"
              label={t(label)}
              disabled={attrs.disabled}
              onClick={() => apply(marker)}
            >
              <Icon size={15} />
            </IconButton>
          ))
        )}
        <Button
          variant="quiet"
          className="ml-auto h-6.5 px-1.5 text-w-sm"
          disabled={!value.trim() || attrs.disabled}
          onClick={() => setPreview(showing ? undefined : value)}
        >
          {showing ? <Pencil size={14} /> : <Eye size={14} />}
          {t(showing ? 'markdown.edit' : 'markdown.preview')}
        </Button>
        {toolbarEnd}
      </div>
    </div>
  );
}
