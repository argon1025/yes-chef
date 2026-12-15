import { describe, expect, it } from 'vitest';
import { highlight, langOfPath, parseDiff, parseFence } from './highlight';

const kinds = (line: { kind: string; text: string }[]) =>
  line
    .filter((token) => token.kind !== 'plain')
    .map((t) => `${t.kind}:${t.text}`);

describe('highlight', () => {
  it('recognizes keywords, strings, numbers, functions, and types', () => {
    const [line] = highlight('const url = new URL("/a", 10);', 'ts');
    expect(kinds(line!)).toEqual([
      'keyword:const',
      'keyword:new',
      'func:URL',
      'string:"/a"',
      'number:10',
    ]);
  });

  it('splits line comments and multi-line comments line by line', () => {
    const lines = highlight('a /* one\ntwo */ b // end', 'js');
    expect(lines).toHaveLength(2);
    expect(kinds(lines[0]!)).toEqual(['comment:/* one']);
    expect(kinds(lines[1]!)).toEqual(['comment:two */', 'comment:// end']);
  });

  it('does not end within escaped quotes inside strings', () => {
    const [line] = highlight(String.raw`x = "a\"b" + 1`, 'js');
    expect(kinds(line!)).toEqual([String.raw`string:"a\"b"`, 'number:1']);
  });

  it('handles # comments in languages and SQL', () => {
    expect(kinds(highlight('def f(): # hi', 'py')[0]!)).toEqual([
      'keyword:def',
      'func:f',
      'comment:# hi',
    ]);
    expect(kinds(highlight('SELECT id FROM t -- x', 'sql')[0]!)).toEqual([
      'keyword:SELECT',
      'keyword:FROM',
      'comment:-- x',
    ]);
  });

  it('keeps neutral color and only splits lines for unknown languages', () => {
    expect(highlight("it's fine\n\nok", '')).toEqual([
      [{ kind: 'plain', text: "it's fine" }],
      [],
      [{ kind: 'plain', text: 'ok' }],
    ]);
  });

  it('does not treat numbers in names as numbers', () => {
    expect(kinds(highlight('let v2 = x1', 'ts')[0]!)).toEqual(['keyword:let']);
  });

  it('does not leave a trailing newline as a blank line', () => {
    expect(highlight('a\n', 'ts')).toHaveLength(1);
  });
});

describe('parseDiff', () => {
  it('reads file paths and assigns numbers to each line', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -10,3 +10,3 @@ fn',
      ' keep',
      '-old',
      '+new',
      ' tail',
    ].join('\n');
    const parsed = parseDiff(diff);
    expect(parsed.path).toBe('src/a.ts');
    expect(
      parsed.lines.map((line) => [line.type, line.text, line.number]),
    ).toEqual([
      ['hunk', '@@ -10,3 +10,3 @@ fn', null],
      ['context', 'keep', 10],
      ['del', 'old', 11],
      ['add', 'new', 11],
      ['context', 'tail', 12],
    ]);
  });

  it('when no header is present, outputs only +, - without path or number', () => {
    const parsed = parseDiff('-a\n+b');
    expect(parsed.path).toBeNull();
    expect(parsed.lines.map((line) => line.type)).toEqual(['del', 'add']);
    expect(parsed.lines[0]!.number).toBeNull();
  });
});

describe('parseFence', () => {
  it('reads paths appended after language names', () => {
    expect(parseFence('ts:src/auth/reset.ts', null)).toEqual({
      lang: 'ts',
      path: 'src/auth/reset.ts',
    });
  });

  it('reads the title or path of meta', () => {
    expect(parseFence('TS', 'title="src/a.ts"')).toEqual({
      lang: 'ts',
      path: 'src/a.ts',
    });
    expect(parseFence('ts', 'src/b.ts {1,3}')).toEqual({
      lang: 'ts',
      path: 'src/b.ts',
    });
    expect(parseFence('ts', 'showLineNumbers')).toEqual({
      lang: 'ts',
      path: null,
    });
  });

  it('infers language from the path extension', () => {
    expect(langOfPath('a/b/c.tsx')).toBe('tsx');
    expect(langOfPath(null)).toBe('');
  });
});
