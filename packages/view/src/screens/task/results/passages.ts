import type { ExtraProps, Options } from 'react-markdown';
import type { Marks } from './locations';

type Element = NonNullable<ExtraProps['node']>;
type Children = Element['children'];

// Plain text and rendered Markdown share offsets into the archived source, even for overlapping comments.
export function passages({ location, annotations = [], active }: Marks) {
  const ranges = annotations.flatMap(({ index, number, target }) =>
    target.location?.kind === 'text' ? [{ ...target.location, index, title: number + ' · ' + target.message }] : [],
  );
  if (location?.kind === 'text' && !annotations.some((a) => a.target.location === location))
    ranges.push({ ...location, index: -1, title: '' });
  return (from: number, to: number) => {
    const hits = ranges.filter((r) => r.start < to && r.end > from);
    const cuts = Array.from(
      new Set([from, ...hits.flatMap((r) => [Math.max(from, r.start), Math.min(to, r.end)]), to]),
    ).sort((a, b) => a - b);
    return cuts.slice(1).map((end, i) => {
      const start = cuts[i]!;
      const matches = hits.filter((r) => r.start <= start && r.end >= end);
      const top = matches.find((m) => m.index === -1) ?? matches.find((m) => m.index === active) ?? matches[0];
      const mark = top && {
        'data-active': String(top.index === -1 || top.index === active),
        'data-index': top.index,
        title: matches
          .map((m) => m.title)
          .filter(Boolean)
          .join('\n'),
      };
      return { start, end, mark };
    });
  };
}

// Escapes, character references and quote indentation can make a parser text node shorter than
// its source. Only a transformed token is atomic, so selecting adjacent text stays precise.
function sourceSpans(source: string, value: string, base: number, code: boolean) {
  const offset = source.indexOf(
    value.replace(/\n$/, ''),
    code && /^\s*(?:\x60{3,}|~{3,})/.test(source) ? source.indexOf('\n') + 1 : 0,
  );
  if (offset >= 0 && (code || source === value))
    return [{ from: base + offset, to: base + Math.min(source.length, offset + value.length), value }];
  const spans: { from: number; to: number; value: string }[] = [];
  let raw = 0,
    shown = 0;
  function add(until: number, rendered: string) {
    if (rendered) spans.push({ from: base + raw, to: base + until, value: rendered });
    shown += rendered.length;
    raw = until;
  }
  for (const m of source.matchAll(/&(?:#\d+|#[xX][\da-fA-F]+|[A-Za-z]\w*);|\\[^\w\s]|\r?\n[ \t>]+/g)) {
    const plain = source.slice(raw, m.index);
    if (!value.startsWith(plain, shown)) break;
    add(m.index, plain);
    const token = m[0];
    if (value.startsWith(token, shown)) add(raw + token.length, token);
    else if (token.startsWith('\n') || token.startsWith('\r'))
      add(raw + token.length, token.startsWith('\r') ? '\r\n' : '\n');
    else {
      const point = value.codePointAt(shown);
      if (point === undefined) break;
      add(raw + token.length, String.fromCodePoint(point));
    }
  }
  add(source.length, value.slice(shown));
  return spans;
}

// Use parser positions instead of searching the document for a quote. Identical words can occur
// on different lines, and the markup between two selected text nodes is part of the original quote.
export function markdownPassages(text: string, marks: Marks): Options['rehypePlugins'] {
  const parts = passages(marks);
  function decorate(children: Children, parent?: Element): Children {
    return children.flatMap((child): Children => {
      if (child.type === 'element') {
        child.children = decorate(child.children, child);
        return [child];
      }
      if (child.type !== 'text' || !child.value.trim()) return [child];
      const position = child.position ?? (parent?.tagName === 'code' ? parent.position : undefined);
      const start = position?.start.offset;
      const end = position?.end.offset;
      if (start === undefined || end === undefined) return [child];
      return sourceSpans(text.slice(start, end), child.value, start, parent?.tagName === 'code').map(
        ({ from, to, value }): Element => {
          const segments = parts(from, to);
          const literal = text.slice(from, to) === value;
          const token = literal ? undefined : segments.find((s) => s.mark)?.mark;
          const children: Children = literal
            ? segments.map(({ start, end, mark }) => {
                const node = { type: 'text' as const, value: text.slice(start, end) };
                return mark ? { type: 'element', tagName: 'mark', properties: mark, children: [node] } : node;
              })
            : [{ type: 'text', value }];
          return {
            type: 'element',
            tagName: token ? 'mark' : 'span',
            properties: { 'data-from': from, 'data-to': to, ...token },
            children,
          };
        },
      );
    });
  }
  return [
    () => (root: { children: Children }) => {
      root.children = decorate(root.children);
    },
  ];
}
