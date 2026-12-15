type TokenKind = 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'func' | 'type';

export interface Token {
  kind: TokenKind;
  text: string;
}

const words = (list: string) => new Set(list.trim().split(/\s+/));

const c = {
  langs: words(`js jsx mjs cjs ts tsx mts javascript typescript json jsonc json5 java kt kotlin kts go rs rust c h
    cpp cc hpp cs csharp swift scala groovy gradle dart php css scss less proto`),
  keywords: words(`
    abstract as async await break case catch class const continue default defer delete do else enum
    export extends false final finally for from fun func function go if implements import in
    instanceof interface is let match mod mut new nil null object of override package private
    protected pub public readonly return satisfies select self Self static struct super switch this
    throw throws true try type typeof undefined use val var void when where while yield impl trait
    fn chan range map string number boolean bigint symbol any unknown never int long short byte char
    float double bool
  `),
  comments: /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/,
};
const hash = {
  langs: words(`py python sh bash zsh shell yaml yml toml rb ruby ini properties dockerfile makefile r perl conf`),
  keywords: words(`
    and as assert async await break case class continue def del do done elif else esac except export
    False fi finally for from function global if import in is lambda local nonlocal None not or pass
    raise return then True try while with yield true false null echo set unset source end begin
    module require
  `),
  comments: /#[^\n]*/,
};
const sql = {
  langs: words(`sql mysql pgsql postgres plsql`),
  keywords: words(`
    add all alter and as asc between by case column create delete desc distinct drop else end exists
    from group having in index inner insert into is join key left like limit not null offset on or
    order outer primary references right select set table then union unique update values when where
    with
  `),
  comments: /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/,
};

const quoted = /"(?:\\[\s\S]|[^"\\\n])*(?:"|\\?$)?|'(?:\\[\s\S]|[^'\\\n])*(?:'|\\?$)?/;
const template = /`(?:\\[\s\S]|[^`\\])*(?:`|\\?$)?/;
const number = /(?<![\w$])(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?[a-zA-Z]?)/;
const ident = /[A-Za-z_$][\w$]*/;

// Source code only distinguishes colors for comments, strings, numbers, and identifiers without executing
export function highlight(source: string, lang: string): Token[][] {
  const code = source.replace(/\n$/, '');
  const family = [c, hash, sql].find(({ langs }) => langs.has(lang.toLowerCase()));
  if (!family) return code.split('\n').map((text) => (text ? [{ kind: 'plain', text }] : []));
  const strings = family === c ? quoted.source + '|' + template.source : quoted.source;
  const pattern = new RegExp(`(${family.comments.source})|(${strings})|(${number.source})|${ident.source}`, 'g');
  const lines: Token[][] = [[]];
  function append(kind: TokenKind, value: string) {
    value.split('\n').forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (!text) return;
      const line = lines.at(-1)!;
      const last = line.at(-1);
      if (kind === 'plain' && last?.kind === 'plain') last.text += text;
      else line.push({ kind, text });
    });
  }
  let end = 0;
  for (const match of code.matchAll(pattern)) {
    const [word, comment, str, num] = match;
    append('plain', code.slice(end, match.index));
    end = match.index + word.length;
    if (comment) append('comment', word);
    else if (str) append('string', word);
    else if (num) append('number', word);
    else if (family.keywords.has(family === sql ? word.toLowerCase() : word)) append('keyword', word);
    else if (/^ *\(/.test(code.slice(end))) append('func', word);
    else if (family === c && /^[A-Z][a-z0-9]/.test(word)) append('type', word);
    else append('plain', word);
  }
  append('plain', code.slice(end));
  return lines;
}

interface DiffLine {
  type: 'add' | 'del' | 'context' | 'hunk';
  text: string;
  number: number | null;
}

export function parseDiff(code: string): { path: string | null; lines: DiffLine[] } {
  let path: string | null = null;
  let oldNo: number | null = null;
  let newNo: number | null = null;
  const lines: DiffLine[] = [];
  for (const raw of code.replace(/\n$/, '').split('\n')) {
    if (raw.startsWith('+++ ')) {
      const target = raw.slice(4).trim().replace(/^b\//, '');
      if (target !== '/dev/null') path = target;
      continue;
    }
    if (raw.startsWith('--- ')) {
      const source = raw.slice(4).trim().replace(/^a\//, '');
      if (path === null && source !== '/dev/null') path = source;
      continue;
    }
    if (/^(diff --git|index |new file mode|deleted file mode)/.test(raw)) continue;
    if (raw.startsWith('@@')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
      oldNo = match ? Number(match[1]) : null;
      newNo = match ? Number(match[2]) : null;
      lines.push({ type: 'hunk', text: raw, number: null });
      continue;
    }
    const type = raw[0] === '+' ? 'add' : raw[0] === '-' ? 'del' : 'context';
    const text = raw.replace(/^[+ -]/, '');
    lines.push({ type, text, number: type === 'del' ? oldNo : newNo });
    if (type !== 'del' && newNo !== null) newNo++;
    if (type !== 'add' && oldNo !== null) oldNo++;
  }
  return { path, lines };
}

export function parseFence(info: string, meta: string | null): { lang: string; path: string | null } {
  const [langPart = '', inlinePath = ''] = info.trim().split(/:(.*)/s);
  let path: string | null = inlinePath.trim() || null;
  if (!path && meta) {
    const titled = /(?:title|file|filename|path)=["']?([^"'\s]+)["']?/.exec(meta);
    if (titled) path = titled[1]!;
    else {
      const bare = meta.trim().split(/\s+/)[0] ?? '';
      if (/[./]/.test(bare)) path = bare;
    }
  }
  return { lang: langPart.toLowerCase(), path };
}

export function langOfPath(path: string | null): string {
  return path?.match(/\.([A-Za-z0-9]+)$/)?.[1]?.toLowerCase() ?? '';
}
