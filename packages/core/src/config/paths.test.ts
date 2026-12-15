import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataPaths, resolveHome } from './paths.js';
import { HOME_ENV } from './types.js';

describe('resolveHome', () => {
  it('returns the folder if environment variable is set', () => {
    const home = join('some', 'where');
    expect(resolveHome({ [HOME_ENV]: home })).toBe(home);
  });

  it('returns home/.yes-chef if environment variable is not set', () => {
    expect(resolveHome({})).toBe(join(homedir(), '.yes-chef'));
  });

  it('treats empty string as no value', () => {
    expect(resolveHome({ [HOME_ENV]: '' })).toBe(join(homedir(), '.yes-chef'));
  });
});

describe('dataPaths', () => {
  it('places every path under the data folder', () => {
    const home = resolve('data');
    expect(dataPaths(home)).toEqual({
      home,
      config: join(home, 'config.json'),
      workflows: join(home, 'workflows'),
      plugins: join(home, 'plugins'),
      chats: join(home, 'chats'),
      bin: join(home, 'bin'),
    });
  });

  it('converts relative path to absolute path', () => {
    const paths = dataPaths(join('relative', 'home'));
    expect(paths.home).toBe(resolve('relative', 'home'));
    for (const path of Object.values(paths)) {
      expect(isAbsolute(path)).toBe(true);
    }
  });
});
