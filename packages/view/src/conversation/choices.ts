interface Choice {
  header: string;
  question: string;
  options: { label: string; description: string }[];
  allowCustom: true;
}

interface ChoiceList {
  before: string;
  source: string;
  questions: Choice[];
  after: string;
}

const heading = /^(?:#{1,4} +)?(?:\*\*)?([A-Z])[.)] +(.+?)(?:\*\*)?$/;
const item = /^(?:([-*])|(\d+)[.)]) +(.+)$/;
const plainLabel = (text: string) => text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
// A question mark alone also matches headings such as "What changed?" above a report.
// For unkeyed lists, only suggest an answer when the prompt asks the reader to decide.
const decision =
  /\b(?:which|who can|who may|choose|pick|select|prefer|want|should|would you|do you)\b|까요|누구인가요|선택|고르|골라|원하|할래|하시겠/i;

function questionTitle(line: string, hasOptions: boolean) {
  const title = plainLabel(line.replace(/^#{1,6} +/, ''));
  // A card collects one answer per question. Keep multi-select requests as Markdown.
  if (/\b(?:multiple|select all|more than one)\b|복수 선택|중복 선택|여러 개|모두 선택/i.test(title)) return;
  if (/^(?:please +)?(?:choose|pick|select) +one\b|(?:(?:골라|선택해) *주세요|선택하세요)[.:：。]?$/i.test(title))
    return title;
  const end = title.search(/[?？](?:\s|$)/);
  if (end > 0 && (!hasOptions || decision.test(title.slice(0, end)))) return title;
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
    let next = index + 1;
    while (next < lines.length && !lines[next]!.trim()) next++;
    const question = group?.[2] ?? questionTitle(title, item.test(lines[next] ?? ''));
    if (!question) continue;
    const options: Choice['options'] = [];
    const labels = new Set<string>();
    const style = item.exec(lines[next] ?? '')?.[1];
    while (next < lines.length) {
      const option = item.exec(lines[next]!);
      if (!option) break;
      if (option[1] !== style || (option[2] && Number(option[2]) !== options.length + 1)) return;
      const label = plainLabel(option[3]!.trim());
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
    if (options.length === 1 || (group && !options.length)) continue;
    if (first < 0) {
      first = index;
      numbered = !!group;
    } else if (lines.slice(end, index).some((line) => line.trim()) || numbered !== !!group) return;
    if (group && (style || group[1] !== String.fromCharCode(65 + questions.length))) return;
    questions.push({ header: group?.[1] ?? '', question, options, allowCustom: true });
    end = next;
    index = next - 1;
  }
  // A free-text question may accompany choices, but a standalone paragraph is not a form.
  if (!questions.some((q) => q.options.length) || (numbered && questions.length < 2)) return;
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
      if (!header) return label;
      const number = options.findIndex((o) => o.label === label) + 1;
      return `${header}${number || ''}. ${label}`;
    })
    .join('\n');
}
