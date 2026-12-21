import type { LoadedPlugin } from './types.js';
import { useOf } from '@yes-chef/workflow';
import { defined } from '../json.js';

// The validator does not reference execution functions or profile values.
export function pluginShapes(plugins: readonly LoadedPlugin[]) {
  const pluginNodes = plugins.flatMap((plugin) =>
    Object.entries(plugin.nodes).map(([name, def]) =>
      defined({ use: useOf(plugin.id, name), profile: def.profile, input: def.input, output: def.output }),
    ),
  );
  const pluginSources = plugins.flatMap((plugin) =>
    Object.entries(plugin.sources).map(([name, def]) =>
      defined({ use: useOf(plugin.id, name), profile: def.profile, params: def.params, output: def.output }),
    ),
  );
  return { pluginNodes, pluginSources };
}
