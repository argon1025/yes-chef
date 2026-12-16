/**
 * Node types displayed in the node addition popup. After the built-in nodes in the workflow engine (including flow control), each plugin adds its own nodes grouped by plugin.
 */
import type { PluginInfo, WorkflowDefinition } from '@yes-chef/core/api';
import type { Translate } from '../i18n';
import { ancestors, nodeName, type NodeChoice } from '../workflow';

export interface ChoiceItem {
  key: string;
  choice: NodeChoice;
  connectTo?: string;
  name: string;
  searchText?: string;
  /** One-line description. Empty string if not provided. */
  description: string;
}

interface ChoiceGroup {
  key: string;
  /** Group name: default, or the plugin name. */
  label: string;
  items: ChoiceItem[];
}

export function connectionChoices(definition: WorkflowDefinition, from: string, t: Translate): ChoiceItem[] {
  const excluded = ancestors(definition, from);
  excluded.add(from);
  return definition.nodes
    .filter((node) => !excluded.has(node.id))
    .map((node) => ({
      key: node.id,
      name: nodeName(node),
      description: node.type === 'plugin' ? node.use : t(`nodeType.${node.type}`),
      choice: node.type === 'plugin' ? { type: node.type, use: node.use, title: nodeName(node) } : { type: node.type },
      connectTo: node.id,
    }));
}

export function nodeChoices(plugins: readonly PluginInfo[], t: Translate): ChoiceGroup[] {
  const basic: ChoiceGroup = {
    key: 'basic',
    label: t('graph.picker.basic'),
    items: (['agent', 'condition', 'user-input', 'switch', 'end'] as const).map((type) => ({
      key: type,
      choice: { type },
      name: t(`nodeType.${type}`),
      description: t(`graph.picker.${type}`),
    })),
  };
  // Plugins that cannot be read will have empty nodes, so no group will be generated.
  const fromPlugins = plugins
    .filter((plugin) => plugin.error === undefined && plugin.nodes.length > 0)
    .map((plugin) => ({
      key: `plugin:${plugin.id}`,
      label: plugin.name || plugin.id,
      items: plugin.nodes.map((node) => {
        const title = node.title || node.use;
        return {
          key: node.use,
          choice: { type: 'plugin' as const, use: node.use, title },
          name: title,
          description: node.description ?? '',
          searchText: [node.use, node.description].join('\n'),
        };
      }),
    }));
  return [basic, ...fromPlugins];
}
