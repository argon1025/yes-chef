import { CoreError, diagnostic, type Diagnostic } from '../errors.js';
import { splitUse, type WorkflowDefinition, type PluginNode, type PluginSource } from '@yes-chef/workflow';
import { sameValue } from '../json.js';
import type { LoadedPlugin } from '../plugins/types.js';
import type { ProfileInfo } from '../profiles/types.js';
import type { StoredWorkflow } from '../workflow/types.js';

export interface PluginReference {
  kind: 'node' | 'source';
  part: PluginNode | PluginSource;
  title: string;
}

export function* pluginReferences(definition: WorkflowDefinition): Generator<PluginReference> {
  for (const node of definition.nodes) if (node.type === 'plugin') yield { kind: 'node', part: node, title: node.name };
  for (const { from, name, id } of definition.triggers)
    if (from && 'use' in from) yield { kind: 'source', part: from, title: name || id };
}

// Does not infer compatibility. Maintains the execution contract with the used names and deploys updated
// specifications under new names.
function contract(plugin: LoadedPlugin, kind: 'node' | 'source', name: string) {
  const part = kind === 'node' ? plugin.nodes[name] : plugin.sources[name];
  if (!part) return null;
  return {
    input: kind === 'node' ? plugin.nodes[name]?.input : plugin.sources[name]?.params,
    output: part.output,
    poll: kind === 'node' && !!plugin.nodes[name]?.poll,
    profile: part.profile,
    schema: part.profile && plugin.profiles[part.profile]?.schema,
  };
}

export function checkPluginChange(
  old: LoadedPlugin,
  next: LoadedPlugin | null,
  workflows: StoredWorkflow[],
  profiles: ProfileInfo[],
) {
  const blocked = new Map<string, Diagnostic>();
  for (const { id, definition } of workflows) {
    if (!definition)
      throw new CoreError(
        'CONFLICT',
        diagnostic('PLUGIN_USAGE_UNKNOWN', 'Cannot check plugin usage. Check the workflow files. ' + id, {
          workflow: id,
        }),
      );
    for (const { kind, part, title } of pluginReferences(definition)) {
      const ref = splitUse(part.use);
      if (ref?.plugin !== old.id) continue;
      const before = contract(old, kind, ref.name);
      if (!next || !before || !sameValue(before, contract(next, kind, ref.name))) {
        const label = definition.name + ' · ' + title + ' (' + part.use + ')';
        blocked.set(label, diagnostic('workflow-reference', label));
      }
    }
  }
  if (next) {
    for (const profile of profiles) {
      if (profile.plugin !== old.id) continue;
      const schema = old.profiles[profile.type]?.schema;
      if (!schema || !sameValue(schema, next.profiles[profile.type]?.schema)) {
        const label = 'Profile · ' + profile.name;
        blocked.set(label, diagnostic('profile-reference', label, { name: profile.name }));
      }
    }
  }
  if (blocked.size) {
    const message = next
      ? 'Cannot update because the new version is incompatible with the installed version.'
      : 'This plugin is in use. Remove it from workflows first.';
    throw new CoreError('CONFLICT', diagnostic(next ? 'PLUGIN_INCOMPATIBLE' : 'PLUGIN_IN_USE', message), [
      ...blocked.values(),
    ]);
  }
}
