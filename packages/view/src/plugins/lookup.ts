import type { PluginInfo, PluginProfileType, ProfileInfo } from '@yes-chef/core/api';

export function splitUse(use: string): { plugin: string; name: string } | null {
  const match = /^([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/.exec(use);
  return match ? { plugin: match[1]!, name: match[2]! } : null;
}

export type PluginIndex = ReturnType<typeof indexPlugins>;

// Nodes and data sources are queried by type. The graph receives only the profile display name.
export function indexPlugins(list: readonly PluginInfo[] = [], profiles: readonly ProfileInfo[] = []) {
  const byId = new Map(list.map((plugin) => [plugin.id, plugin]));
  const names = new Map(profiles.map((profile) => [profile.id, profile.name]));
  const nodes = new Map(list.flatMap((plugin) => plugin.nodes.map((node) => [node.use, { plugin, node }] as const)));
  const sources = new Map(
    list.flatMap((plugin) => plugin.sources.map((source) => [source.use, { plugin, source }] as const)),
  );
  return {
    list,
    sourceOptions: [...sources.values()].map(({ plugin, source }) => ({
      id: source.use,
      label: `${plugin.name}: ${source.title}`,
    })),
    node: (use: string) => nodes.get(use) ?? null,
    source: (use: string) => sources.get(use) ?? null,
    profileName: (id: string) => names.get(id) ?? id,
    inputSchema: (use: string) => nodes.get(use)?.node.input,
    pluginTitle: (use: string) => nodes.get(use)?.node.title,
    icon(use: string) {
      const found = nodes.get(use);
      if (found) return found;
      const part = splitUse(use);
      return { plugin: part ? byId.get(part.plugin) : undefined };
    },
  };
}

export function profileTypeOf(plugin: PluginInfo, name: string): PluginProfileType | null {
  return plugin.profiles.find((item) => item.name === name) ?? null;
}
