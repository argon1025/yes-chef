import type { FeedbackTarget, Location } from '@yes-chef/core/api';
import type { Translate } from '../../../i18n';

export type Annotation = { index: number; number: number; target: FeedbackTarget };
export interface Marks {
  location?: Location;
  locate?(location: Location | undefined): void;
  annotations?: Annotation[];
  active?: number;
  select?(index: number): void;
}

export function locationText(t: Translate, location: Location): string {
  switch (location.kind) {
    case 'text':
      return '“' + location.quote + '”';
    case 'time':
      return location.startMs / 1000 + 's' + (location.endMs === undefined ? '' : ' – ' + location.endMs / 1000 + 's');
    case 'page':
      return t('results.pageAt', { page: location.page });
    case 'cell':
      return t('results.cell', { row: location.row, column: location.column });
    case 'point':
      return t('results.point', { x: Math.round(location.x * 100), y: Math.round(location.y * 100) });
    case 'area':
      return t('results.area', {
        x: Math.round(location.x * 100),
        y: Math.round(location.y * 100),
        w: Math.round(location.width * 100),
        h: Math.round(location.height * 100),
      });
  }
}

function offsetWithin(content: HTMLElement, node: Node, offset: number) {
  const before = document.createRange();
  before.selectNodeContents(content);
  before.setEnd(node, offset);
  return before.toString().length;
}

export function textRange(content: HTMLElement, text: string, markdown: boolean): Location | undefined {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!content.contains(range.commonAncestorContainer) || !range.toString().trim()) return;
  let start: number, end: number;
  if (markdown) {
    const nodes = Array.from(content.querySelectorAll<HTMLElement>('[data-from]')).filter((node) =>
      range.intersectsNode(node),
    );
    const first = nodes[0],
      last = nodes.at(-1);
    if (!first || !last) return;
    start = Number(first.dataset.from);
    end = Number(last.dataset.to);
    if (first.contains(range.startContainer) && first.textContent === text.slice(start, Number(first.dataset.to)))
      start += offsetWithin(first, range.startContainer, range.startOffset);
    const from = Number(last.dataset.from);
    if (last.contains(range.endContainer) && last.textContent === text.slice(from, end))
      end = from + offsetWithin(last, range.endContainer, range.endOffset);
  } else {
    start = offsetWithin(content, range.startContainer, range.startOffset);
    end = start + range.toString().length;
  }
  const quote = text.slice(start, end);
  if (quote.trim()) return { kind: 'text', start, end, quote };
}
