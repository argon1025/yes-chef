import { describe, expect, it } from 'vitest';
import {
  PATH_END,
  PATH_START,
  SHELL_ARGS,
  loginShell,
  mergePath,
  parseShellPath,
  readLoginShellPath,
  runShell,
} from './shell-path.js';

describe('parseShellPath', () => {
  it('discards text before and after, reads only the path between displayed items', () => {
    const output = `Last login: today\n${PATH_START}/opt/homebrew/bin:/usr/bin${PATH_END}\nbye`;
    expect(parseShellPath(output)).toBe('/opt/homebrew/bin:/usr/bin');
  });

  it('returns null if no display or empty gap', () => {
    expect(parseShellPath('zsh: command not found')).toBeNull();
    expect(parseShellPath(`${PATH_START}/usr/bin`)).toBeNull();
    expect(parseShellPath(`${PATH_START}  ${PATH_END}`)).toBeNull();
  });
});

describe('mergePath', () => {
  it('places shell items first, appends only missing items from current list', () => {
    expect(mergePath('/opt/homebrew/bin:/usr/bin', '/usr/bin:/bin')).toBe(
      '/opt/homebrew/bin:/usr/bin:/bin',
    );
  });

  it('removes empty items and duplicates', () => {
    expect(mergePath('/a::/b:/a', ':/b:/c:')).toBe('/a:/b:/c');
  });

  it('returns PATH if none exists', () => {
    expect(mergePath('/a:/b', undefined)).toBe('/a:/b');
  });
});

describe('loginShell', () => {
  it('uses the shell from SHELL environment variable', () => {
    expect(loginShell({ SHELL: '/bin/zsh' })).toBe('/bin/zsh');
  });

  it('selects a shell even if SHELL is not set', () => {
    expect(loginShell({})).toMatch(/\S/);
  });
});

describe('readLoginShellPath', () => {
  it('launches the interactive login shell and reads PATH', async () => {
    const calls: [string, string[]][] = [];
    const path = await readLoginShellPath('/bin/zsh', async (shell, args) => {
      calls.push([shell, args]);
      return `${PATH_START}/opt/homebrew/bin${PATH_END}`;
    });

    expect(path).toBe('/opt/homebrew/bin');
    expect(calls).toEqual([['/bin/zsh', SHELL_ARGS]]);
    expect(SHELL_ARGS[0]).toBe('-ilc');
  });

  it('returns null if shell fails or does not output PATH', async () => {
    expect(
      await readLoginShellPath('/bin/zsh', () =>
        Promise.reject(new Error('timeout')),
      ),
    ).toBeNull();
    expect(
      await readLoginShellPath('/bin/zsh', () => Promise.resolve('')),
    ).toBeNull();
  });
});

describe.skipIf(process.platform === 'win32')('runShell', () => {
  it("returns the shell's standard output", async () => {
    expect(await runShell('/bin/sh', ['-c', 'printf hello'])).toBe('hello');
  });

  it('does not wait for shell termination when end signal appears', async () => {
    const started = Date.now();
    const output = await runShell(
      '/bin/sh',
      ['-c', `printf 'x${PATH_END}'; sleep 5`],
      3000,
    );
    expect(output).toBe(`x${PATH_END}`);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('terminates the shell and rejects if it does not finish within time', async () => {
    await expect(runShell('/bin/sh', ['-c', 'sleep 5'], 100)).rejects.toThrow();
  });
});
