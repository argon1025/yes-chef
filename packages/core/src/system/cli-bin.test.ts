import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeCliBin } from './cli-bin.js';

const run = promisify(execFile);

describe('writeCliBin', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'yes-chef-bin-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('creates both shell and Windows executable files', async () => {
    await writeCliBin({
      binDir: join(dir, 'bin'),
      nodePath: '/opt/node/bin/node',
      cliEntry: '/app/cli/main.js',
      runAsNode: false,
    });

    const sh = await readFile(join(dir, 'bin', 'yes-chef'), 'utf8');
    const cmd = await readFile(join(dir, 'bin', 'yes-chef.cmd'), 'utf8');

    expect(sh.startsWith('#!/bin/sh\n')).toBe(true);
    expect(sh).toContain('"/opt/node/bin/node" "/app/cli/main.js" "$@"');
    expect(cmd).toContain('"/opt/node/bin/node" "/app/cli/main.js" %*');
    expect(cmd).toContain('\r\n');
  });

  it('enables Node execution when running through Electron', async () => {
    await writeCliBin({
      binDir: dir,
      nodePath: '/Applications/yes-chef.app/Contents/MacOS/yes-chef',
      cliEntry: '/app/cli/main.js',
      runAsNode: true,
    });

    expect(await readFile(join(dir, 'yes-chef'), 'utf8')).toContain(
      'ELECTRON_RUN_AS_NODE=1',
    );
    expect(await readFile(join(dir, 'yes-chef.cmd'), 'utf8')).toContain(
      'set ELECTRON_RUN_AS_NODE=1',
    );
  });

  it('prevents interpretation of % in Windows path as environment variable', async () => {
    await writeCliBin({
      binDir: dir,
      nodePath: 'C:\\Program Files\\%APP%\\node.exe',
      cliEntry: 'C:\\app\\cli.js',
      runAsNode: false,
    });
    const cmd = await readFile(join(dir, 'yes-chef.cmd'), 'utf8');
    expect(cmd).toContain(
      '"C:\\Program Files\\%%APP%%\\node.exe" "C:\\app\\cli.js" %*',
    );
  });

  it('does not include the environment variable when running with Node', async () => {
    await writeCliBin({
      binDir: dir,
      nodePath: '/opt/node/bin/node',
      cliEntry: '/app/cli/main.js',
      runAsNode: false,
    });

    expect(await readFile(join(dir, 'yes-chef'), 'utf8')).not.toContain(
      'ELECTRON_RUN_AS_NODE',
    );
  });

  it('writes Windows path for shell file using forward slashes', async () => {
    await writeCliBin({
      binDir: dir,
      nodePath: 'C:\\Program Files\\yes-chef\\yes-chef.exe',
      cliEntry: 'C:\\Program Files\\yes-chef\\cli\\main.js',
      runAsNode: true,
    });

    const sh = await readFile(join(dir, 'yes-chef'), 'utf8');
    const cmd = await readFile(join(dir, 'yes-chef.cmd'), 'utf8');

    expect(sh).toContain('"C:/Program Files/yes-chef/yes-chef.exe"');
    expect(cmd).toContain('"C:\\Program Files\\yes-chef\\yes-chef.exe"');
  });

  it
    .skipIf(process.platform === 'win32')
    .each(['echo.js', 'yes "chef" $HOME\'s `echo` \\main.js'])(
    'passes arguments unchanged for entry path %s',
    async (file) => {
      const entry = join(dir, file);
      const { writeFile } = await import('node:fs/promises');
      await writeFile(
        entry,
        'process.stdout.write(JSON.stringify(process.argv.slice(2)))',
      );
      await writeCliBin({
        binDir: dir,
        nodePath: process.execPath,
        cliEntry: entry,
        runAsNode: false,
      });

      expect((await stat(join(dir, 'yes-chef'))).mode & 0o111).not.toBe(0);
      const { stdout } = await run(join(dir, 'yes-chef'), ['task', 'a b']);
      expect(JSON.parse(stdout)).toEqual(['task', 'a b']);
    },
  );
});
