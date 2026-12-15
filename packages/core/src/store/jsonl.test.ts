import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendJsonl, readJsonl } from './jsonl.js';

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'yes-chef-jsonl-'));
  file = join(dir, 'records.jsonl');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('readJsonl', () => {
  it('if file does not exist returns empty', async () => {
    expect(await readJsonl(file)).toEqual({ records: [], torn: false });
  });

  it('reads one by one in the order they are written', async () => {
    await writeFile(file, '{"a":1}\n{"a":2}\n');
    expect(await readJsonl(file)).toEqual({
      records: [{ a: 1 }, { a: 2 }],
      torn: false,
    });
  });

  it('discards the last line written and signals it was cut', async () => {
    await writeFile(file, '{"a":1}\n{"a":2}\n{"a":');
    expect(await readJsonl(file)).toEqual({
      records: [{ a: 1 }, { a: 2 }],
      torn: true,
    });
  });

  it('reads the last line with only newline and signals it was cut', async () => {
    await writeFile(file, '{"a":1}\n{"a":2}');
    expect(await readJsonl(file)).toEqual({
      records: [{ a: 1 }, { a: 2 }],
      torn: true,
    });
  });

  it('skips middle broken lines, empty lines, and non-object lines', async () => {
    await writeFile(file, '{"a":1}\n{"a":\n\n3\nnull\n{"a":2}\r\n');
    expect(await readJsonl(file)).toEqual({
      records: [{ a: 1 }, { a: 2 }],
      torn: false,
    });
  });

  it('throws on unreadable content', async () => {
    await mkdir(file);
    await expect(readJsonl(file)).rejects.toThrow();
  });
});

describe('appendJsonl', () => {
  it('adds a record as a single line', async () => {
    const tail = { torn: false };
    await appendJsonl(file, tail, { a: 1 });
    await appendJsonl(file, tail, { a: 'line\nbreak' });
    expect(await readFile(file, 'utf8')).toBe(
      '{"a":1}\n{"a":"line\\nbreak"}\n',
    );
    expect(tail.torn).toBe(false);
  });

  it('after a cut line, inserts a new line and saves the new record', async () => {
    await writeFile(file, '{"a":1}\n{"a":');
    const { torn } = await readJsonl(file);
    const tail = { torn };
    await appendJsonl(file, tail, { a: 2 });
    await appendJsonl(file, tail, { a: 3 });
    expect(await readFile(file, 'utf8')).toBe(
      '{"a":1}\n{"a":\n{"a":2}\n{"a":3}\n',
    );
    expect(await readJsonl(file)).toEqual({
      records: [{ a: 1 }, { a: 2 }, { a: 3 }],
      torn: false,
    });
  });

  it('throws if unable to write, and shows the next record as line break and write', async () => {
    const tail = { torn: false };
    await mkdir(file);
    await expect(appendJsonl(file, tail, { a: 1 })).rejects.toThrow();
    expect(tail.torn).toBe(true);

    await rm(file, { recursive: true });
    await appendJsonl(file, tail, { a: 2 });
    expect(await readFile(file, 'utf8')).toBe('\n{"a":2}\n');
    expect(tail.torn).toBe(false);
  });
});
