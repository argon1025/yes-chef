import { writeFileAtomic } from './files.js';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'yes-chef-atomic-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('writeFileAtomic', () => {
  it('writes text to a file', async () => {
    const file = join(dir, 'a.json');
    await writeFileAtomic(file, '{"a":1}\n');
    expect(await readFile(file, 'utf8')).toBe('{"a":1}\n');
  });

  it('leaves existing files unchanged', async () => {
    const file = join(dir, 'a.json');
    await writeFile(file, 'Longer previous content');
    await writeFileAtomic(file, 'New content');
    expect(await readFile(file, 'utf8')).toBe('New content');
  });

  it("creates the parent folder if it doesn't exist", async () => {
    const file = join(dir, 'deep', 'er', 'a.json');
    await writeFileAtomic(file, 'x');
    expect(await readFile(file, 'utf8')).toBe('x');
  });

  it('does not leave a temporary file after writing', async () => {
    await writeFileAtomic(join(dir, 'a.json'), 'x');
    expect(await readdir(dir)).toEqual(['a.json']);
  });

  it('succeeds when writing to the same file simultaneously and one of them remains intact', async () => {
    const file = join(dir, 'a.json');
    const texts = Array.from({ length: 20 }, (_, i) => `${i}`.repeat(1000));
    await Promise.all(texts.map((text) => writeFileAtomic(file, text)));
    expect(texts).toContain(await readFile(file, 'utf8'));
    expect(await readdir(dir)).toEqual(['a.json']);
  });

  it('throws an error when writing fails and does not leave a temporary file', async () => {
    // Since the target is a folder, it cannot be renamed.
    const target = join(dir, 'taken');
    await writeFileAtomic(join(target, 'child'), 'x');
    await expect(writeFileAtomic(target, 'y')).rejects.toThrow();
    expect(await readdir(dir)).toEqual(['taken']);
  });
});
