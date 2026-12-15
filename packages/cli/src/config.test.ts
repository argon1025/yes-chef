import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readConfigPort } from './config.js';

describe('readConfigPort', () => {
  let home: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'yes-chef-cli-'));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  const writeConfig = (folder: string, content: string) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'config.json'), content);
  };

  it('reads the port from config.json in YES_CHEF_HOME', () => {
    writeConfig(home, JSON.stringify({ port: 5000, language: 'ko' }));

    expect(readConfigPort({ YES_CHEF_HOME: home })).toBe(5000);
  });

  it('reads from .yes-chef under home if YES_CHEF_HOME is not set', () => {
    // os.homedir() uses HOME on macOS and Linux, and USERPROFILE on Windows.
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    writeConfig(join(home, '.yes-chef'), JSON.stringify({ port: 5001 }));

    expect(readConfigPort({})).toBe(5001);
  });

  it('returns undefined if the file is missing', () => {
    expect(readConfigPort({ YES_CHEF_HOME: home })).toBeUndefined();
  });

  it('returns undefined if the port is missing', () => {
    writeConfig(home, JSON.stringify({ language: 'ko' }));

    expect(readConfigPort({ YES_CHEF_HOME: home })).toBeUndefined();
  });

  it.each(['{ port: ', 'null', '[]', '"4720"'])(
    'returns undefined for config contents %j',
    (content) => {
      writeConfig(home, content);

      expect(readConfigPort({ YES_CHEF_HOME: home })).toBeUndefined();
    },
  );

  it.each(['5000', 0, -1, 80, 1023, 65536, 4720.5, null])(
    'returns undefined for port %j',
    (port) => {
      writeConfig(home, JSON.stringify({ port }));

      expect(readConfigPort({ YES_CHEF_HOME: home })).toBeUndefined();
    },
  );
});
