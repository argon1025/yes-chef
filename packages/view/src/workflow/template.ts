// Core has its own placeholder parser because the UI cannot import Core at runtime. Contract tests keep the two in
// sync.
type TemplatePart = { kind: 'text'; text: string } | { kind: 'ref'; ref: string; written: string };

export function parseTemplate(template: string): TemplatePart[] {
  const parts: TemplatePart[] = [];
  let last = 0;
  for (const match of template.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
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
