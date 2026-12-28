import { MAX_ATTACHMENT_BYTES, WORKFLOW_SHARE, splitUse, type WorkflowDefinition } from '@yes-chef/workflow';
import { CoreError, diagnostic } from '../errors.js';
import { defined, isObject, parseJson } from '../json.js';
import { translator } from '../plugins/nls.js';
import { CORE_PLUGIN_ID, type LoadedPlugin, type PluginRepo } from '../plugins/types.js';
import { parseDefinition } from '../workflow/schema.js';
import type { SharedPlugin, WorkflowInspection } from './contracts.js';
import type { Definitions } from './definitions.js';
import { pluginReferences, type PluginReference } from './plugin-policy.js';
import type { Chats } from './chats.js';
import type { ChatApi, PluginApi, SharingApi, WorkflowApi } from './types.js';

type SharingServices = Pick<WorkflowApi, 'getWorkflow'> &
  Pick<Definitions, 'requireValid'> &
  Pick<PluginApi, 'browseMarket'> &
  Pick<ChatApi, 'getChatFile'> &
  Pick<Chats, 'beginWorkflowImport'> & { getPlugin: PluginRepo['get'] };

function invalid(): never {
  throw new CoreError('INVALID', diagnostic('WORKFLOW_SHARE_INVALID', 'Choose a shared Yes Chef workflow JSON file.'));
}

function unsupported(plugin: string): never {
  throw new CoreError(
    'INVALID',
    diagnostic(
      'WORKFLOW_SHARE_PLUGIN',
      `Cannot use ${plugin}. Only built-in and official store plugins can be shared.`,
      { plugin },
    ),
  );
}

function mismatch(): never {
  throw new CoreError('INVALID', diagnostic('WORKFLOW_SHARE_MANIFEST', 'The plugin list does not match the workflow.'));
}

type Part = { kind: PluginReference['kind']; use: string; name: string };

// Both directions strip local profile IDs before resolving the graph against this installation.
function portable(original: WorkflowDefinition) {
  const definition = structuredClone(original);
  const uses = new Map<string, Part[]>();
  for (const { kind, part } of pluginReferences(definition)) {
    delete part.profile;
    const ref = splitUse(part.use);
    if (!ref) invalid();
    const parts = uses.get(ref.plugin) ?? [];
    parts.push({ kind, use: part.use, name: ref.name });
    uses.set(ref.plugin, parts);
  }
  return { definition, uses };
}

function sourceOf(id: string): SharedPlugin['source'] {
  return id === CORE_PLUGIN_ID ? 'builtin' : 'official';
}

function requiredProfiles(plugin: LoadedPlugin, uses: Part[]) {
  const trusted = sourceOf(plugin.id) === 'builtin' ? plugin.builtin : !plugin.builtin && plugin.market === 'official';
  if (!trusted) unsupported(plugin.id);
  if (plugin.error !== undefined)
    throw new CoreError(
      'INVALID',
      diagnostic('PLUGIN_NOT_LOADED', `Plugin not loaded: ${plugin.id}`, { plugin: plugin.id }),
    );
  const profiles = new Set<string>();
  for (const { kind, use, name } of uses) {
    const parts = kind === 'node' ? plugin.nodes : plugin.sources;
    if (!Object.hasOwn(parts, name))
      throw new CoreError(
        'INVALID',
        diagnostic('WORKFLOW_SHARE_PART', `This plugin version does not provide ${use}.`, { use }),
      );
    const { profile } = parts[name]!;
    if (profile) profiles.add(profile);
  }
  return [...profiles];
}

function readShare(input: unknown) {
  if (!isObject(input) || input.format !== WORKFLOW_SHARE.format) invalid();
  if (input.version !== WORKFLOW_SHARE.version)
    throw new CoreError('INVALID', diagnostic('WORKFLOW_SHARE_VERSION', 'Unsupported workflow share version.'));
  if (!Array.isArray(input.plugins) || (input.description !== undefined && typeof input.description !== 'string'))
    invalid();
  const parsed = parseDefinition(input.definition);
  if (!parsed.definition) invalid();
  const { definition, uses } = portable(parsed.definition);
  const manifest = new Map<string, SharedPlugin>();
  for (const entry of input.plugins) {
    if (
      !isObject(entry) ||
      typeof entry.id !== 'string' ||
      (entry.version !== undefined && typeof entry.version !== 'string')
    )
      invalid();
    const { id, version } = entry;
    const source = sourceOf(id);
    if (entry.source !== source) unsupported(id);
    if (!uses.has(id) || manifest.has(id)) mismatch();
    manifest.set(id, defined({ id, source, version }));
  }
  if (uses.size !== manifest.size) mismatch();
  return { definition, uses, manifest, description: input.description?.trim() || undefined };
}

export function createSharing(ctx: SharingServices): SharingApi {
  const api: SharingApi = {
    async shareWorkflow(id, description) {
      const { definition, uses } = portable((await ctx.getWorkflow(id)).definition);
      const plugins = Array.from(uses, ([id, parts]) => {
        const plugin = ctx.getPlugin(id);
        if (!plugin) unsupported(id);
        requiredProfiles(plugin, parts);
        return defined({ id, source: sourceOf(id), version: plugin.version });
      });
      return defined({ ...WORKFLOW_SHARE, description: description?.trim() || undefined, plugins, definition });
    },
    async inspectAttachment(chat, filename) {
      const complete = ctx.beginWorkflowImport(chat);
      // Resolve the attachment inside its own conversation. Never accept an arbitrary local path from the CLI.
      if (!/^[^/\\]+\.json$/i.test(filename)) invalid();
      const file = await ctx.getChatFile(chat, 'attachments/' + filename);
      if (file.file.size > MAX_ATTACHMENT_BYTES) invalid();
      const shared = parseJson(await new Response(await file.open()).text());
      if ('error' in shared) invalid();
      const inspection = await api.inspectWorkflow(shared.value);
      complete?.(inspection);
      return inspection;
    },
    async inspectWorkflow(input, language = 'en') {
      const { definition, uses, manifest, description } = readShare(input);
      const { profiles } = ctx.requireValid(definition);
      const dependencies: WorkflowInspection['plugins'] = [];
      const missing: SharedPlugin[] = [];
      for (const [id, parts] of uses) {
        const shared = manifest.get(id)!;
        const plugin = ctx.getPlugin(id);
        if (!plugin) {
          if (shared.source === 'builtin') unsupported(id);
          missing.push(shared);
          continue;
        }
        const types = requiredProfiles(plugin, parts);
        const ready = types.every((type) => profiles.some((p) => p.plugin === id && p.type === type && !p.problem));
        const name = translator(plugin.nls, language)(plugin.name);
        dependencies.push({ ...shared, name, status: ready ? 'ready' : 'profile', profiles: types });
      }
      // A file cannot nominate a repository. Check absent IDs against the configured official index only.
      if (missing.length) {
        const catalog = await ctx.browseMarket('official');
        const available = new Map(catalog.plugins.map((item) => [item.id, item]));
        for (const shared of missing) {
          const item = available.get(shared.id);
          if (!item?.supported) unsupported(shared.id);
          dependencies.push({ ...shared, name: item.name[language], status: 'install', profiles: [] });
        }
      }
      return defined({ description, definition, plugins: dependencies });
    },
  };
  return api;
}
