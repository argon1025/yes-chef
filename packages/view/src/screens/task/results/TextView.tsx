import { useEffect, useMemo, useRef } from 'react';
import { csvParseRows } from 'd3-dsv';
import { useT } from '../../../i18n';
import { Icons } from '../../../ui';
import { renderMarkdownPreview } from '../../../ui/MarkdownText';
import { textRange, type Marks } from './locations';
import { markdownPassages, passages } from './passages';

interface TextProps extends Marks {
  text: string;
  media: string;
}

export function TextView(props: TextProps) {
  const { text, media, location, locate, annotations = [], active, select } = props;
  const t = useT();
  const csv = media === 'text/csv';
  const md = media === 'text/markdown';
  const selectable = !!locate && media !== 'value' && !csv;
  const frame = useRef<HTMLDivElement>(null);
  const markdown = useMemo(() => {
    if (!md) return null;
    const marks = { annotations, location, active };
    return renderMarkdownPreview(text, selectable || annotations.length ? markdownPassages(text, marks) : undefined);
  }, [md, text, active, location, annotations, selectable]);
  useEffect(() => {
    if (active !== undefined)
      frame.current
        ?.querySelector('[data-active="true"],[aria-pressed="true"]')
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active, location]);
  function capture(el: HTMLElement, target: EventTarget) {
    const range = selectable && textRange(el, text, md);
    if (range) {
      window.getSelection()?.removeAllRanges();
      locate?.(range);
    } else if (target instanceof HTMLElement && target.dataset.index !== undefined) {
      const index = Number(target.dataset.index);
      if (index >= 0) select?.(index);
    }
  }
  return (
    <div ref={frame} className="cp-document" data-plain={media === 'text/plain'}>
      {csv ? (
        <table className="cp-table">
          <tbody>
            {csvParseRows(text).map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => {
                  const mark = annotations.find(
                    ({ target }) =>
                      target.location?.kind === 'cell' &&
                      target.location.row === i + 1 &&
                      target.location.column === j + 1,
                  );
                  return (
                    <td key={j}>
                      <button
                        type="button"
                        disabled={!locate && !mark}
                        data-marked={!!mark}
                        aria-pressed={location?.kind === 'cell' && location.row === i + 1 && location.column === j + 1}
                        aria-label={t('results.cell', { row: i + 1, column: j + 1 }) + ' ' + cell}
                        onClick={() =>
                          mark ? select?.(mark.index) : locate?.({ kind: 'cell', row: i + 1, column: j + 1 })
                        }
                      >
                        {cell}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div
          className="cp-page"
          tabIndex={selectable ? 0 : undefined}
          onMouseUp={(e) => capture(e.currentTarget, e.target)}
          onKeyUp={(e) => {
            if (e.key === 'Shift') capture(e.currentTarget, e.target);
          }}
        >
          {md ? (
            markdown
          ) : (
            <pre className="cp-raw">
              {passages(props)(0, text.length).map(({ start, end, mark }) =>
                mark ? (
                  <mark key={start} {...mark}>
                    {text.slice(start, end)}
                  </mark>
                ) : (
                  text.slice(start, end)
                ),
              )}
            </pre>
          )}
        </div>
      )}
      {locate && csv && (
        <span className="rv-hint">
          <Icons.Table2 size={14} />
          {t('review.pickCell')}
        </span>
      )}
      {selectable && (
        <span className="rv-hint">
          <Icons.TextCursorInput size={14} />
          {t('results.selectText')}
        </span>
      )}
    </div>
  );
}
