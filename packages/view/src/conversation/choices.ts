interface Choice {
  header: string;
  question: string;
  options: { label: string; description: string }[];
  allowCustom: false;
}

interface ChoiceList {
  before: string;
  source: string;
  questions: Choice[];
  after: string;
}

const heading = /^(?:#{1,4} +)?(?:\*\*)?([A-Z])[.)] +(.+?)(?:\*\*)?$/;
const item = /^(?:([-*])|(\d+)[.)]) +(.+)$/;
// A question mark alone also matches headings such as "What changed?" above a report.
// For unkeyed lists, only suggest an answer when the prompt asks the reader to decide.
const decision =
  /\b(?:which|choose|pick|select|prefer|want|should|would you|do you)\b|까요|선택|고르|골라|원하|할래|하시겠/i;

function questionTitle(line: string) {
  const title = line.replace(/^#{1,6} +/, '').replace(/^\*\*(.+)\*\*$/, '$1');
  // This fallback sends one answer per question. Leave open-ended or multi-select requests as Markdown.
  if (/\b(?:multiple|select all|more than one)\b|복수 선택|중복 선택|여러 개|모두 선택/i.test(title)) return;
  if (/^(?:please +)?(?:choose|pick|select) +one\b|(?:(?:골라|선택해) *주세요|선택하세요)[.:：。]?$/i.test(title))
    return title;
  const end = title.search(/[?？](?:\s|$)/);
  if (end > 0 && decision.test(title.slice(0, end))) return title;
}

/** Recognize an explicit question followed by alternatives, or consecutive A/B sections with numbered
 * choices. Leave ambiguous Markdown intact. The only resulting action is an ordinary user reply. */
export function choiceList(text: string): ChoiceList | undefined {
  const lines = text.split(/\r?\n/);
  const questions: Choice[] = [];
  let first = -1;
  let end = 0;
  let fence = '';
  let numbered = false;
  for (let index = 0; index < lines.length; index++) {
    const title = lines[index]!.trimEnd();
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(title)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (title.trim() === fence) fence = '';
      continue;
    }
    if (fence || !title || /^\s|^>|^[-*] |^\d+[.)] /.test(title)) continue;
    const group = heading.exec(title);
    const question = group?.[2] ?? questionTitle(title);
    if (!question) continue;
    let next = index + 1;
    while (next < lines.length && !lines[next]!.trim()) next++;
    const options: Choice['options'] = [];
    const labels = new Set<string>();
    const style = item.exec(lines[next] ?? '')?.[1];
    while (next < lines.length) {
      const option = item.exec(lines[next]!);
      if (!option) break;
      if (option[1] !== style || (option[2] && Number(option[2]) !== options.length + 1)) return;
      const label = option[3]!.trim();
      if (!label || label.startsWith('[') || labels.has(label)) return;
      labels.add(label);
      next++;
      const notes: string[] = [];
      while (/^\s+\S/.test(lines[next] ?? '')) notes.push(lines[next++]!.trim().replace(/^[-*] +/, ''));
      options.push({ label, description: notes.join('\n') });
      let following = next;
      while (following < lines.length && !lines[following]!.trim()) following++;
      const followingItem = item.exec(lines[following] ?? '');
      if (followingItem && followingItem[1] === style) next = following;
    }
    if (options.length < 2) continue;
    if (first < 0) {
      first = index;
      numbered = !!group;
    } else if (lines.slice(end, index).some((line) => line.trim()) || numbered !== !!group) return;
    if (group && (style || group[1] !== String.fromCharCode(65 + questions.length))) return;
    questions.push({ header: group?.[1] ?? '', question, options, allowCustom: false });
    end = next;
    index = next - 1;
  }
  if (!questions.length || (numbered && questions.length < 2)) return;
  const after = lines.slice(end).join('\n').trim();
  // A pair of headings alone can also describe sections of a report. Require an explicit answer key.
  if (numbered && !/\bA\d\b.*\bB\d\b/.test(after)) return;
  return {
    before: lines.slice(0, first).join('\n').trim(),
    source: lines.slice(first, end).join('\n'),
    questions,
    after,
  };
}

export function choiceReply(questions: Choice[], answers: string[][]) {
  return answers
    .map(([label], i) => {
      const { header, options } = questions[i]!;
      return header ? `${header}${options.findIndex((o) => o.label === label) + 1}. ${label}` : label;
    })
    .join('\n');
}
