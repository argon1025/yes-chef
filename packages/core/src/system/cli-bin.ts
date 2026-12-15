import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface CliBinOptions {
  /** Place the execution file in the folder. It is added to the front of the Node process's PATH. */
  binDir: string;
  /** The Node process used to run the CLI. In deployed apps, this is the Electron executable. */
  nodePath: string;
  /** Entry point of the CLI (`cli/dist/main.js`) */
  cliEntry: string;
  /** Returns true if `nodePath` is Electron. Turn on the environment variable to run it as a Node process. */
  runAsNode: boolean;
}

/** Converts Windows paths to be readable in Git Bash and disables shell variable expansion. */
export function shellPath(path: string): string {
  const value = path.startsWith('/') ? path : path.replaceAll('\\', '/');
  return '"' + value.replace(/[\\$"`]/g, '\\$&') + '"';
}

/**
 * Creates a `yes-chef` executable file that provides runtime support without requiring the user to install Node
 * separately. Since Windows agents can execute commands in Git Bash, the executable is created for both shell and
 * `.cmd` environments to work across operating systems.
 */
export async function writeCliBin(options: CliBinOptions): Promise<void> {
  const { binDir, nodePath, cliEntry, runAsNode } = options;
  await mkdir(binDir, { recursive: true });

  const sh = [
    '#!/bin/sh',
    ...(runAsNode ? ['export ELECTRON_RUN_AS_NODE=1'] : []),
    `exec ${shellPath(nodePath)} ${shellPath(cliEntry)} "$@"`,
    '',
  ].join('\n');
  const cmd = [
    '@echo off',
    ...(runAsNode ? ['set ELECTRON_RUN_AS_NODE=1'] : []),
    `"${nodePath}" "${cliEntry}"`.replaceAll('%', '%%') + ' %*',
    '',
  ].join('\r\n');

  const shPath = join(binDir, 'yes-chef');
  await writeFile(shPath, sh);
  await chmod(shPath, 0o755);
  await writeFile(join(binDir, 'yes-chef.cmd'), cmd);
}
