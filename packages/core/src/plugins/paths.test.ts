import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readIcon, resolveIcon, resolveInside } from './paths.js';

let root: string;
/** Plugin folder */
let dir: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'yes-chef-plugin-paths-'));
  dir = path.join(root, 'plugin');
  await mkdir(path.join(dir, 'dist'), { recursive: true });
  await writeFile(path.join(dir, 'index.js'), '');
  await writeFile(path.join(dir, 'dist', 'main.js'), '');
  await writeFile(path.join(dir, 'icon.svg'), '<svg/>');
  await writeFile(path.join(dir, 'icon.PNG'), '');
  await writeFile(path.join(dir, 'icon.gif'), '');
  await writeFile(path.join(root, 'outside.js'), '');
  await writeFile(path.join(root, 'outside.svg'), '<svg/>');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('resolveInside', () => {
  it('returns absolute path if file is in plugin folder', async () => {
    expect(await resolveInside(dir, 'index.js')).toEqual({
      file: path.join(dir, 'index.js'),
    });
    expect(await resolveInside(dir, './dist/main.js')).toEqual({
      file: path.join(dir, 'dist', 'main.js'),
    });
  });

  it('accepts .. When residing in a folder', async () => {
    expect(await resolveInside(dir, 'dist/../index.js')).toEqual({
      file: path.join(dir, 'index.js'),
    });
  });

  it('returns a reference when pointing to parent folder', async () => {
    expect(await resolveInside(dir, '../outside.js')).toEqual({
      error: 'Path points outside the code directory: ../outside.js',
    });
  });

  it('returns a reference when absolute path is given', async () => {
    const file = path.join(dir, 'index.js');

    expect(await resolveInside(dir, file)).toEqual({
      error: `Path points outside the code directory: ${file}`,
    });
  });

  it('returns a reference when symbolic link points outside', async () => {
    await symlink(path.join(root, 'outside.js'), path.join(dir, 'link.js'));

    expect(await resolveInside(dir, 'link.js')).toEqual({
      error: 'Path points outside the code directory: link.js',
    });
  });

  it('returns a reference when going through an outside folder link', async () => {
    await symlink(root, path.join(dir, 'up'));

    expect(await resolveInside(dir, 'up/outside.js')).toEqual({
      error: 'Path points outside the code directory: up/outside.js',
    });
  });

  it('returns the file inside when plugin folder is a link', async () => {
    const linked = path.join(root, 'linked');
    await symlink(dir, linked);

    expect(await resolveInside(linked, 'index.js')).toEqual({
      file: path.join(linked, 'index.js'),
    });
  });

  it('returns the link when pointing inward', async () => {
    await symlink(path.join(dir, 'index.js'), path.join(dir, 'entry.js'));

    expect(await resolveInside(dir, 'entry.js')).toEqual({
      file: path.join(dir, 'entry.js'),
    });
  });

  it('returns reason when file does not exist', async () => {
    expect(await resolveInside(dir, 'missing.js')).toEqual({
      error: 'File not found: missing.js',
    });
  });

  it('returns reason when it is a folder', async () => {
    expect(await resolveInside(dir, 'dist')).toEqual({
      error: 'Not a file: dist',
    });
  });

  it.each([
    ['empty string', ''],
    ['number', 3],
  ])('returns reason when path is %s', async (_, relative) => {
    expect(await resolveInside(dir, relative)).toEqual({
      error: `Expected a nonempty path string, received ${JSON.stringify(relative)}.`,
    });
  });
});

describe('resolveIcon', () => {
  it('returns SVG and PNG files', async () => {
    expect(await resolveIcon(dir, 'icon.svg')).toEqual({
      file: path.join(dir, 'icon.svg'),
    });
    expect(await resolveIcon(dir, 'icon.PNG')).toEqual({
      file: path.join(dir, 'icon.PNG'),
    });
  });

  it('returns reason when format is different', async () => {
    expect(await resolveIcon(dir, 'icon.gif')).toEqual({
      error: 'Icons must be .svg or .png files: icon.gif',
    });
  });

  it('returns reason when pointing outside', async () => {
    expect(await resolveIcon(dir, '../outside.svg')).toEqual({
      error: 'Path points outside the code directory: ../outside.svg',
    });
  });

  it('returns reason when file does not exist', async () => {
    expect(await resolveIcon(dir, 'missing.svg')).toEqual({
      error: 'File not found: missing.svg',
    });
  });
});

describe('readIcon', () => {
  it.each([null, 'gone.svg', 'icon.gif', 'index.js', '../outside.svg'])(
    'does not send %s if it does not exist or is not supported or external',
    async (file) => {
      expect(await readIcon(dir, file && path.join(dir, file))).toBeNull();
    },
  );
  it.each([
    ['icon.svg', 'image/svg+xml'],
    ['icon.PNG', 'image/png'],
  ] as const)('sends icon %s format and file content', async (file, type) => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    await writeFile(path.join(dir, file), bytes);
    expect(await readIcon(dir, path.join(dir, file))).toEqual({ type, bytes });
  });
});
