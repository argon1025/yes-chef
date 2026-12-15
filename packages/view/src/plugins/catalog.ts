import { useMemo } from 'react';
import { usePlugins, useProfiles } from '../api';
import { indexPlugins } from './lookup';

export type PluginCatalog = ReturnType<typeof useCatalog>;

// In a workflow, lists all nodes and settings with the same language as the graph.
export function useCatalog() {
  const plugins = usePlugins().data;
  const { data, isPending, error } = useProfiles();
  const index = useMemo(() => indexPlugins(plugins, data), [plugins, data]);
  return { plugins: index, profileQuery: { data, isPending, error } };
}
