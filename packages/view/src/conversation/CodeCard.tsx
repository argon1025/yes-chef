import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { CopyButton, cx, Icons } from '../ui';
import { highlight, langOfPath, parseDiff, parseFence, type Token } from './highlight';

const syntax = {
  keyword: 'text-w-pink',
  string: 'text-w-green',
  number: 'text-w-orange',
  comment: 'text-w-fg-3 italic',
  func: 'text-w-violet',
  type: 'text-w-sky',
};

interface CodeCardProps {
  code: string;
  /** First word of the pen head: language, or language and path as in `ts:src/a.ts`. */
  info: string;
  /** Remaining part of the pen head. */
  meta: string | null;
}

/** If longer than this, only shows the first portion and allows expansion. */
const FOLD_LINES = 30;
const SHOWN_LINES = 22;

interface Line {
  tokens: Token[];
  number: number | null;
  type: 'add' | 'del' | 'context' | 'hunk';
}

/**
 * Code card with file name, line number, and syntax-highlighted code. Diff highlights added and removed lines.
 */
export function CodeCard({ code, info, meta }: CodeCardProps) {
  const t = useT();
  const fence = parseFence(info, meta);
  const isDiff = fence.lang === 'diff' || fence.lang === 'patch';
  const { path, lines } = useMemo(() => {
    if (!isDiff) {
      return {
        path: fence.path,
        lines: highlight(code, fence.lang).map((tokens, index): Line => ({
          tokens,
          number: index + 1,
          type: 'context',
        })),
      };
    }
    const parsed = parseDiff(code);
    const shownPath = fence.path ?? parsed.path;
    const lang = langOfPath(shownPath);
    return {
      path: shownPath,
      lines: parsed.lines.map((line): Line => ({
        tokens: line.type === 'hunk' ? [{ kind: 'plain', text: line.text }] : (highlight(line.text, lang)[0] ?? []),
        number: line.number,
        type: line.type,
      })),
    };
  }, [code, fence.lang, fence.path, isDiff]);
  const [open, setOpen] = useState(false);
  const folded = !open && lines.length > FOLD_LINES;
  const shown = folded ? lines.slice(0, SHOWN_LINES) : lines;
  const numbered = shown.some((line) => line.number !== null);

  return (
    <figure className="td-code overflow-hidden rounded-w-md border border-w-line-2 bg-w-sunken">
      <figcaption className="flex h-8.5 items-center gap-2.5 border-b border-b-w-line bg-w-hover py-0 pr-1.5 pl-3">
        <span className="min-w-0 truncate text-[13px] text-w-fg-2" title={path ?? undefined}>
          {path ?? (fence.lang || t('task.code'))}
        </span>
        {path && fence.lang ? <span className="ml-auto font-w-mono text-[11px] text-w-fg-4">{fence.lang}</span> : null}
        <CopyButton className={path && fence.lang ? undefined : 'ml-auto'} text={code} label={t('task.code.copy')} />
      </figcaption>
      <div className="w-scroll overflow-x-auto py-2">
        <div className="inline-block min-w-full">
          {shown.map((line, index) => (
            <div key={index} className="td-code-line" data-diff={line.type}>
              {numbered ? (
                <span
                  className="td-code-num w-11 shrink-0 pr-0.5 text-right text-w-fg-4 select-none"
                  aria-hidden="true"
                >
                  {line.number ?? ''}
                </span>
              ) : null}
              <code>
                {line.tokens.length === 0
                  ? ' '
                  : line.tokens.map((token, at) =>
                      token.kind === 'plain' ? (
                        token.text
                      ) : (
                        <span key={at} className={syntax[token.kind]}>
                          {token.text}
                        </span>
                      ),
                    )}
              </code>
            </div>
          ))}
        </div>
      </div>
      {lines.length > FOLD_LINES ? (
        <button type="button" className="td-code-more" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <Icons.ChevronDown size={12} className={cx(open && 'rotate-180')} />
          {open ? t('task.collapse') : t('task.code.more', { count: lines.length - SHOWN_LINES })}
        </button>
      ) : null}
    </figure>
  );
}
