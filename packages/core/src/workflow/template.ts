type TemplatePart = { kind: 'text'; text: string } | { kind: 'ref'; ref: string; written: string };

/** From the first `{{` to the closest `}}`. Unmatched `{{` remains as text. */
const PLACEHOLDER = /\{\{([\s\S]*?)\}\}/g;

export function parseTemplate(template: string): TemplatePart[] {
  const parts: TemplatePart[] = [];
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (match.index > last) {
      parts.push({ kind: 'text', text: template.slice(last, match.index) });
    }
    parts.push({ kind: 'ref', ref: match[1]!.trim(), written: match[0] });
    last = match.index + match[0].length;
  }
  if (last < template.length) {
    parts.push({ kind: 'text', text: template.slice(last) });
  }
  return parts;
}

export function templateRefs(template: string): Extract<TemplatePart, { kind: 'ref' }>[] {
  return parseTemplate(template).filter((part) => part.kind === 'ref');
}
