import { describe, expect, it } from 'vitest';
import { mergeEnv } from '../agents/env.js';
import { API_URL_ENV, CHAT_ID_ENV, RUN_ID_ENV } from '../agents/node-cli.js';
import { nodeEnv } from './node-env.js';

const base = { apiUrl: 'http://127.0.0.1:4720', cliBinDir: '/data/bin' };

describe('nodeEnv', () => {
  it.each([
    [{ chat: 'c' }, { YES_CHEF_CHAT_ID: 'c' }],
    [{ run: 'r' }, { YES_CHEF_RUN_ID: 'r', YES_CHEF_RUN_KIND: 'task' }],
    [
      { run: 'r', runKind: 'list' as const },
      { YES_CHEF_RUN_ID: 'r', YES_CHEF_RUN_KIND: 'list' },
    ],
  ])('clears inherited roles when starting %j', (options, scope) => {
    const parent = {
      YES_CHEF_RUN_ID: 'parent',
      YES_CHEF_RUN_KIND: 'list',
      yes_chef_chat_id: 'old',
      YES_CHEF_API_URL: 'http://127.0.0.1:1',
      YES_CHEF_HOME: '/data',
    };
    const extra = nodeEnv({ ...base, ...options, processEnv: {} });
    expect(mergeEnv(parent, extra)).toEqual({
      ...scope,
      YES_CHEF_API_URL: base.apiUrl,
      YES_CHEF_HOME: '/data',
      PATH: base.cliBinDir,
    });
    expect(parent.YES_CHEF_RUN_ID).toBe('parent');
  });

  it('inserts node execution ID, API address, and CLI folder into PATH', () => {
    expect(
      nodeEnv({
        ...base,
        run: 'run_1',
        processEnv: { PATH: '/usr/bin:/bin', HOME: '/home/me' },
        delimiter: ':',
      }),
    ).toEqual({
      [RUN_ID_ENV]: 'run_1',
      YES_CHEF_RUN_KIND: 'task',
      [API_URL_ENV]: 'http://127.0.0.1:4720',
      PATH: '/data/bin:/usr/bin:/bin',
    });
  });

  it('if Windows-style PATH name differs, uses the same name', () => {
    const env = nodeEnv({
      ...base,
      cliBinDir: 'C:\\data\\bin',
      run: 'run_1',
      processEnv: { Path: 'C:\\Windows' },
      delimiter: ';',
    });
    expect(env['Path']).toBe('C:\\data\\bin;C:\\Windows');
    expect(env).not.toHaveProperty('PATH');
  });

  it('if PATH is empty, inserts only the CLI folder', () => {
    expect(
      nodeEnv({ ...base, run: 'run_1', processEnv: {}, delimiter: ':' })[
        'PATH'
      ],
    ).toBe('/data/bin');
  });

  it('if not a node execution, omits execution ID', () => {
    expect(
      nodeEnv({ ...base, processEnv: { PATH: '/bin' }, delimiter: ':' }),
    ).not.toHaveProperty(RUN_ID_ENV);
  });

  it('inserts conversation ID for assistant interface, omits execution ID', () => {
    const env = nodeEnv({
      ...base,
      chat: 'chat_1',
      processEnv: { PATH: '/bin' },
      delimiter: ':',
    });
    expect(env[CHAT_ID_ENV]).toBe('chat_1');
    expect(env).not.toHaveProperty(RUN_ID_ENV);
  });

  it('if not a conversation, omits conversation ID', () => {
    expect(
      nodeEnv({ ...base, run: 'run_1', processEnv: {}, delimiter: ':' }),
    ).not.toHaveProperty(CHAT_ID_ENV);
  });
});
