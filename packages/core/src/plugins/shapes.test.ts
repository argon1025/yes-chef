import { describe, expect, it } from 'vitest';
import { pluginShapes } from './shapes.js';
import type { LoadedPlugin } from './types.js';

const execute = () => {};
const items = () => [];

function pluginOf(id: string, rest: Partial<LoadedPlugin> = {}): LoadedPlugin {
  return {
    id,
    builtin: false,
    name: id,
    profiles: {},
    nodes: {},
    sources: {},
    ...rest,
  };
}

const input = { type: 'object', properties: { text: { type: 'string' } } };
const output = { type: 'object' };

const plugins = [
  pluginOf('chef-core', {
    builtin: true,
    nodes: { notify: { name: 'Notify', input, execute } },
  }),
  pluginOf('telegram', {
    profiles: { bot: { name: 'Bot', schema: { type: 'object' } } },
    nodes: {
      send: { name: 'Send', profile: 'bot', input, output, execute },
    },
    sources: {
      messages: {
        name: 'Message',
        profile: 'bot',
        params: input,
        output,
        items,
      },
    },
  }),
  pluginOf('broken', { error: 'Broken' }),
];

describe('keeps pluginShapes node', () => {
  it('returns node from read plugin without execution function', () => {
    expect(pluginShapes(plugins).pluginNodes).toEqual([
      { use: 'chef-core/notify', input },
      { use: 'telegram/send', profile: 'bot', input, output },
    ]);
  });

  it('keeps only necessary properties', () => {
    const [shape] = pluginShapes(plugins).pluginNodes;

    expect(Object.keys(shape ?? {})).toEqual(['use', 'input']);
  });
});

describe('provides pluginShapes data source', () => {
  it('returns data source from read plugin without list function', () => {
    expect(pluginShapes(plugins).pluginSources).toEqual([
      { use: 'telegram/messages', profile: 'bot', params: input, output },
    ]);
  });
});
