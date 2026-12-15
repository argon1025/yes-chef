import { describe, expect, it } from 'vitest';
import { pluginList, telegramPlugin } from '../test/records';
import { indexPlugins, profileTypeOf, splitUse } from './lookup';

describe('splitUse', () => {
  it('splits {plugin ID}/{name}', () => {
    expect(splitUse('telegram/send-message')).toEqual({
      plugin: 'telegram',
      name: 'send-message',
    });
  });

  it.each(['notify', '/notify', 'core/', ''])('malformed %j is null', (use) => {
    expect(splitUse(use)).toBeNull();
  });
});

describe('PluginIndex.node', () => {
  it('finds node and plugin that owns the node', () => {
    const found = indexPlugins(pluginList()).node('telegram/send-message');

    expect(found?.plugin.id).toBe('telegram');
    expect(found?.node).toEqual(telegramPlugin().nodes[0]);
  });

  it('finds null if node or plugin does not exist', () => {
    expect(indexPlugins(pluginList()).node('telegram/nope')).toBeNull();
    expect(indexPlugins(pluginList()).node('slack/send')).toBeNull();
  });

  it('cannot find node from plugin that is unread', () => {
    expect(indexPlugins(pluginList()).node('jira/create-issue')).toBeNull();
  });

  it('data source is not found as a node', () => {
    expect(indexPlugins(pluginList()).node('telegram/new-messages')).toBeNull();
  });
});

describe('PluginIndex.source', () => {
  it('finds data source and plugin that owns the data source', () => {
    const found = indexPlugins(pluginList()).source('telegram/new-messages');

    expect(found?.plugin.id).toBe('telegram');
    expect(found?.source).toEqual(telegramPlugin().sources[0]);
  });

  it('returns null if not found', () => {
    expect(
      indexPlugins(pluginList()).source('telegram/send-message'),
    ).toBeNull();
    expect(indexPlugins([]).source('telegram/new-messages')).toBeNull();
  });
});

describe('profileTypeOf', () => {
  it('finds plugin profile type by name as declared by plugin', () => {
    expect(profileTypeOf(telegramPlugin(), 'bot')).toEqual(
      telegramPlugin().profiles[0],
    );
  });

  it('returns null if type does not exist', () => {
    expect(profileTypeOf(telegramPlugin(), 'server')).toBeNull();
  });
});
