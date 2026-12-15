import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api';
import { queryKeys } from '../api/keys';
import { createT, type Language } from '../i18n';
import { withClient } from '../test/query';
import { config, pluginList } from '../test/records';
import { nodeChoices } from './choices';
import { useCatalog } from '../plugins/catalog';

function setup(language: Language) {
  const client = createQueryClient();
  client.setQueryData(queryKeys.config, config({ language }));
  client.setQueryData(queryKeys.pluginList(language), pluginList());
  client.setQueryData(queryKeys.profiles, []);
  const hook = renderHook(() => useCatalog().plugins.pluginTitle, {
    wrapper: withClient(client),
  });
  return { ...hook, client };
}

describe('displays plugin message', () => {
  it.each(['en', 'ko'] as const)(
    'uses name sent by server unchanged in %s',
    (language) => {
      const { result } = setup(language);
      expect(result.current('chef-core/notify')).toBe('알림 보내기');
      expect(result.current('unavailable/notify')).toBeUndefined();
    },
  );

  it('uses empty string as search target when no description', () => {
    const plugins = pluginList();
    for (const plugin of plugins)
      for (const node of plugin.nodes) delete node.description;
    const items = nodeChoices(plugins, createT('ko'))
      .slice(1)
      .flatMap((group) => group.items);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.description === '')).toBe(true);
  });

  it('keeps title function unchanged when using same list', () => {
    const { result, rerender } = setup('ko');
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it('reads graph from plugin list in new language when language changes', async () => {
    const { result, client } = setup('ko');
    expect(result.current('chef-core/notify')).toBe('알림 보내기');
    const plugins = pluginList();
    for (const plugin of plugins)
      for (const node of plugin.nodes) node.title = 'Notify';
    client.setQueryData(queryKeys.pluginList('en'), plugins);
    act(() => {
      client.setQueryData(queryKeys.config, config({ language: 'en' }));
    });
    await waitFor(() =>
      expect(result.current('chef-core/notify')).toBe('Notify'),
    );
  });
});
