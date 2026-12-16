import {
  mkdir,
  mkdtemp,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCliLink } from './cli-link.js';

describe.skipIf(process.platform === 'win32')(
  'creates CLI link (macOS·Linux)',
  () => {
    let dir: string;
    let binDir: string;
    let linkDir: string;

    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'yes-chef-link-'));
      binDir = join(dir, 'bin');
      linkDir = join(dir, 'usr-local-bin');
      await mkdir(binDir);
      await mkdir(linkDir);
      await writeFile(join(binDir, 'yes-chef'), '#!/bin/sh\n');
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    const create = () => createCliLink({ platform: 'darwin', binDir, linkDir });

    it('responds that it was not connected before linking', async () => {
      expect(await create().status()).toEqual({
        linked: false,
        target: join(linkDir, 'yes-chef'),
      });
    });

    it('creates a link pointing to the executable file', async () => {
      const link = create();

      expect(await link.link()).toEqual({
        linked: true,
        target: join(linkDir, 'yes-chef'),
      });
      expect(await readlink(join(linkDir, 'yes-chef'))).toBe(
        join(binDir, 'yes-chef'),
      );
      expect((await link.status()).linked).toBe(true);
    });

    it('updates an old link pointing to a different location', async () => {
      await symlink('/somewhere/else', join(linkDir, 'yes-chef'));

      expect((await create().link()).linked).toBe(true);
      expect(await readlink(join(linkDir, 'yes-chef'))).toBe(
        join(binDir, 'yes-chef'),
      );
    });

    it('informs user without overwriting if an existing file is not a link', async () => {
      await writeFile(join(linkDir, 'yes-chef'), 'other program');

      const result = await create().link();

      expect(result.linked).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('keeps folder name unchanged in manual connection command', async () => {
      const link = createCliLink({
        platform: 'darwin',
        binDir: join(dir, 'yes "$USER"'),
        linkDir: join(dir, 'missing', '`app`'),
      });

      const { manual } = await link.link();
      expect(manual).toContain('yes \\"\\$USER\\"');
      expect(manual).toContain('\\`app\\`');
    });

    it('returns direct command to execute if create permission is denied', async () => {
      const link = createCliLink({
        platform: 'darwin',
        binDir,
        linkDir: join(dir, 'missing', 'bin'),
      });

      const result = await link.link();

      expect(result.linked).toBe(false);
      expect(result.manual).toContain('ln -sf');
      expect(result.manual).toContain(join(binDir, 'yes-chef'));
    });
  },
);

describe('creates CLI link (Windows)', () => {
  const binDir = 'C:\\Users\\me\\.yes-chef\\bin';

  it('keeps folder as connected if present in user PATH', async () => {
    const exec = vi.fn(async () => `C:\\Windows;${binDir}\n`);
    const link = createCliLink({ platform: 'win32', binDir, exec });

    expect(await link.status()).toEqual({ linked: true, target: binDir });
  });

  it('appends folder to end of user PATH upon connection', async () => {
    const calls: string[][] = [];
    let path = 'C:\\Windows';
    const exec = vi.fn(async (_file: string, args: string[]) => {
      calls.push(args);
      const script = args.at(-1) ?? '';
      if (script.includes('SetEnvironmentVariable')) path = `${path};${binDir}`;
      return `${path}\n`;
    });
    const link = createCliLink({ platform: 'win32', binDir, exec });

    const result = await link.link();

    expect(result).toEqual({ linked: true, target: binDir });
    expect(calls.some((args) => args.join(' ').includes(binDir))).toBe(true);
  });

  it('avoids appending if folder already exists', async () => {
    const exec = vi.fn(async () => `${binDir};C:\\Windows\n`);
    const link = createCliLink({ platform: 'win32', binDir, exec });

    await link.link();

    expect(
      exec.mock.calls.some((call) =>
        (call as unknown as [string, string[]])[1]
          .join(' ')
          .includes('SetEnvironmentVariable'),
      ),
    ).toBe(false);
  });

  it('reports error if unable to read PATH', async () => {
    const link = createCliLink({
      platform: 'win32',
      binDir,
      exec: async () => {
        throw new Error('powershell not found');
      },
    });

    const result = await link.link();

    expect(result.linked).toBe(false);
    expect(result.error?.message).toContain('powershell not found');
  });
});
