import { checkPluginChange } from './plugin-policy.js';
import { MarketError, type PluginManager } from '../plugins/types.js';
import { pluginShapes } from '../plugins/shapes.js';
import { useOf } from '../identifiers.js';
import { errorMessage } from '../errors.js';
import type * as Api from './contracts.js';
import { defined, type JsonObject, type JsonSchema } from '../json.js';
import type { Language } from '../languages.js';
import { translateSchema, translator } from '../plugins/nls.js';
import type { Found, LoadedPlugin, PluginRepo, ProfileTypeDef, PluginPart } from '../plugins/types.js';
import { missingSecrets, secretKeys, withoutRequiredSecrets } from '../profiles/secrets.js';
import { ProfileError, type ProfileInfo } from '../profiles/types.js';
import type { Issue } from '../workflow/types.js';
import type { Execution } from './runtime.js';
import { EngineError, type PluginApi } from './types.js';
import type { EngineDeps, InstalledPlugins, OnSave } from './ports.js';

type PluginServices = Pick<Execution, 'text' | 'log' | 'emit' | 'lock'> &
  Pick<EngineDeps, 'profiles' | 'plugins' | 'pluginData' | 'pluginDir' | 'tasks' | 'workflows'> & {
    language(): Language;
    fetchingPlugin(id: string): boolean;
  };

// Values sent via API are restricted to a predefined list. Plugin path, function, and original settings are not
// exported.
function pluginInfo(repo: PluginRepo, plugin: LoadedPlugin, language: Language): Api.PluginInfo {
  const { id, name, version, author, homepage, license, builtin, error } = plugin;
  const text = translator(plugin.nls, language);
  const schema = (v?: JsonSchema) => (v === undefined ? undefined : translateSchema(v, text));
  const description = (def: { description?: string }) =>
    def.description === undefined ? undefined : text(def.description);
  function part(kind: 'node' | 'source', name: string, def: PluginPart) {
    return {
      name,
      use: useOf(id, name),
      title: text(def.name),
      description: description(def),
      icon: repo.hasIcon(id, { kind, name }),
      profile: def.profile,
      output: schema(def.output),
    };
  }

  return defined({
    id,
    name: text(name),
    description: description(plugin),
    version,
    author,
    homepage,
    license,
    builtin,
    market: plugin.market,
    icon: repo.hasIcon(id),
    error,
    profiles: Object.entries(plugin.profiles).map(([name, def]) =>
      defined({
        name,
        title: text(def.name),
        description: description(def),
        schema: translateSchema(def.schema, text),
        details:
          def.details &&
          Object.entries(def.details).map(([id, item]): Api.ProfileDetailInfo => {
            const label = text(item.text);
            return item.kind === 'label'
              ? { id, kind: item.kind, text: label }
              : { id, kind: item.kind, text: label, success: text(item.success), failure: text(item.failure) };
          }),
      }),
    ),
    nodes: Object.entries(plugin.nodes).map(([name, def]) =>
      defined({ ...part('node', name, def), input: schema(def.input) }),
    ),
    sources: Object.entries(plugin.sources).map(([name, def]) =>
      defined({ ...part('source', name, def), params: schema(def.params) }),
    ),
  });
}

function schemaFor(schema: JsonSchema, request: { values?: JsonObject; withoutSecrets?: boolean }): JsonSchema {
  if (request.withoutSecrets !== true) return schema;
  const given = secretKeys(schema).filter((key) => request.values !== undefined && Object.hasOwn(request.values, key));
  if (given.length > 0) {
    throw new EngineError(
      'INVALID',
      `This request cannot save secrets. Omit the following values so the user can enter them in the UI: ${given.join(', ')}`,
      given.map((key) => ({ code: 'profile-secret', message: `/${key} cannot be supplied as a secret` })),
    );
  }
  return withoutRequiredSecrets(schema);
}

export function createPlugins(ctx: PluginServices, onSaved: OnSave<ProfileInfo>): InstalledPlugins {
  const { plugins: repo, profiles } = ctx;
  function listPlugins(): Api.PluginInfo[] {
    const language = ctx.language();
    return repo.list().map((plugin) => pluginInfo(repo, plugin, language));
  }

  // Profiles expose only the names of saved secrets. Compare them with the current profile schema to find missing
  // required ones.
  function missing(info: ProfileInfo, plugin: LoadedPlugin | null) {
    const schema = plugin?.profiles[info.type]?.schema;
    return schema ? missingSecrets(schema, info.secrets) : [];
  }
  function pluginRules() {
    return {
      ...pluginShapes(repo.list()),
      profiles: profiles.list().map((info) => {
        const { id, plugin, type } = info;
        const keys = missing(info, repo.get(plugin));
        return { id, plugin, type, ...(keys.length && { missingSecrets: keys }) };
      }),
    };
  }
  function resolveProfile(use: string, plugin: LoadedPlugin, type?: string, id?: string) {
    if (type === undefined) return { ok: true } as const;
    const reason = ctx.text().reason;
    const reject = (error: string) => ({ ok: false, error }) as const;
    if (id === undefined) return reject(reason.profileNotChosen(use));
    const info = profiles.get(id);
    if (!info) return reject(reason.profileMissing(id));
    if (info.plugin !== plugin.id || info.type !== type) return reject(reason.profileMismatch(id, use));
    const keys = missing(info, plugin);
    if (keys.length) return reject(reason.profileSecretMissing(id, keys));
    try {
      const profile = profiles.resolve(id);
      return profile ? ({ ok: true, profile } as const) : reject(reason.profileMissing(id));
    } catch (error) {
      // The repository returns errors only after removing decryption reasons.
      ctx.log(`Could not decrypt the plugin profile: ${errorMessage(error)}`);
      return reject(reason.profileUnreadable(id));
    }
  }
  function part<T extends PluginPart>(use: string, found: Found<T> | null) {
    if (!found) return null;
    const { plugin, def } = found;
    return {
      def,
      store: () => ctx.pluginData.of(plugin.id),
      profile: (id?: string) => resolveProfile(use, plugin, def.profile, id),
    };
  }

  // On plugin reload, if a regular field becomes secret, the API hides it before the original value is saved
  // again.
  function visibleProfile(info: ProfileInfo): ProfileInfo {
    const schema = repo.get(info.plugin)?.profiles[info.type]?.schema;
    if (!schema) return info;
    const values = { ...info.values };
    for (const key of secretKeys(schema)) delete values[key];
    return { ...info, values };
  }

  function profileType(plugin: string, type: string): ProfileTypeDef {
    const loaded = repo.get(plugin);
    if (!loaded || loaded.error !== undefined) {
      throw new EngineError('NOT_FOUND', `Plugin not loaded: ${plugin}`);
    }
    if (!Object.hasOwn(loaded.profiles, type)) {
      throw new EngineError('NOT_FOUND', `Plugin ${plugin} has no profile type named ${type}.`);
    }
    return loaded.profiles[type]!;
  }

  async function changeProfiles<T>(op: () => Promise<T>): Promise<T> {
    try {
      const result = await ctx.lock('plugins:write', op);
      ctx.emit({ type: 'profiles' });
      ctx.emit({ type: 'workflows' });
      return result;
    } catch (error) {
      if (!(error instanceof ProfileError)) throw error;
      const issues: Issue[] = error.problems.map((message) => ({ code: 'profile-value', message }));
      throw new EngineError('INVALID', error.message, issues.length ? issues : undefined);
    }
  }

  function noProfile(id: string) {
    return new EngineError('NOT_FOUND', `Plugin profile not found: ${id}`);
  }
  function requireProfile(id: string): ProfileInfo {
    const info = profiles.get(id);
    if (!info) throw noProfile(id);
    return info;
  }

  // Only calls buttons declared in the saved profile type. Original secret, return value, and exception details
  // are not passed to the screen.
  async function runProfileAction(id: string, action: string): Promise<Api.ProfileActionResult> {
    const info = requireProfile(id);
    const plugin = repo.get(info.plugin);
    const details = plugin?.profiles[info.type]?.details;
    const item = details && Object.hasOwn(details, action) ? details[action] : undefined;
    if (!plugin || plugin.error !== undefined || item?.kind !== 'button') {
      throw new EngineError('NOT_FOUND', 'Profile button not found.');
    }
    const resolved = resolveProfile(action, plugin, info.type, id);
    if (!resolved.ok || !resolved.profile) return { ok: false, reason: 'profile' };

    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const task = item.execute({ profile: resolved.profile, signal });
      await Promise.race([
        task,
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
      ]);
      return { ok: true };
    } catch {
      return { ok: false, reason: signal.aborted ? 'timeout' : 'failed' };
    } finally {
      clearTimeout(timer);
    }
  }

  function changed() {
    ctx.emit({ type: 'plugins' });
    ctx.emit({ type: 'workflows' });
    return listPlugins();
  }

  async function manage<T>(work: (manager: PluginManager) => Promise<T>) {
    if (!repo.manager) throw new EngineError('NOT_FOUND', 'The plugin marketplace is unavailable.');
    try {
      return await work(repo.manager);
    } catch (error) {
      if (error instanceof MarketError) throw new EngineError('CONFLICT', error.message);
      throw error;
    }
  }

  async function changePlugin(manager: PluginManager, request: Api.PluginChange) {
    const { id, action, market, version } = request;
    const old = repo.get(id);
    if (action === 'install' ? old : !old?.market || old.market !== market || old.builtin) {
      throw new EngineError('CONFLICT', 'The installation state or plugin source has changed. Refresh the list.');
    }
    if (action === 'remove' && old?.version !== version)
      throw new EngineError('CONFLICT', 'The installed version has changed. Refresh the list.');
    if (action === 'update' && (!old?.version || version.localeCompare(old.version, 'en', { numeric: true }) <= 0))
      throw new EngineError('CONFLICT', 'Only newer versions can be installed as updates.');

    // Allows editing during download and checks the saved usage just before replacement.
    const pack = request.action === 'remove' ? null : await manager.download(request);
    return ctx.lock('plugins:write', async () => {
      if (old !== repo.get(id))
        throw new EngineError('CONFLICT', 'The installation state has changed. Refresh the list.');
      const workflows = old ? await ctx.workflows.list() : [];
      await manager.replace(id, pack, (next) => {
        if (!old) return;
        const task = ctx.tasks
          .list()
          .find(
            (t) =>
              t.status !== 'finished' &&
              t.current?.use?.startsWith(id + '/') &&
              (t.status === 'running' || (!t.current.done && t.current.state !== undefined)),
          );
        if (task) throw new EngineError('CONFLICT', 'Tasks are running or waiting for a response. ' + task.title);
        if (ctx.fetchingPlugin(id))
          throw new EngineError('CONFLICT', 'Try again after the data source query finishes.');
        checkPluginChange(old, next, workflows, profiles.list());
      });
      return changed();
    });
  }

  const api: PluginApi = {
    listMarkets: () => repo.manager?.markets ?? [],
    browseMarket: (id) => manage((manager) => manager.browse(id)),
    changePlugin: (request) => manage((manager) => ctx.lock('plugins:market', () => changePlugin(manager, request))),
    listPlugins,
    async reloadPlugins() {
      await ctx.lock('plugins:write', () => repo.load());
      return changed();
    },
    getPluginFolder: () => ({ path: ctx.pluginDir }),
    getPluginIcon: (id, part) => repo.readIcon(id, part),
    listProfiles: () => profiles.list().map(visibleProfile),
    runProfileAction,
    async createProfile(request, origin) {
      const { plugin, type, name, values } = request;
      const saved = await changeProfiles(() => {
        const schema = schemaFor(profileType(plugin, type).schema, request);
        return profiles.create({ plugin, type, name, values }, schema);
      });
      onSaved(origin, saved, true);
      return visibleProfile(saved);
    },
    async updateProfile(id, request, origin) {
      const saved = await changeProfiles(async () => {
        const info = requireProfile(id);
        const schema =
          request.values === undefined ? {} : schemaFor(profileType(info.plugin, info.type).schema, request);
        const patch = defined({ name: request.name, values: request.values });
        const result = await profiles.update(id, patch, schema);
        if (!result) throw noProfile(id);
        return result;
      });
      onSaved(origin, saved, false);
      return visibleProfile(saved);
    },
    async deleteProfile(id) {
      requireProfile(id);
      await changeProfiles(() => profiles.remove(id));
    },
  };
  return {
    api,
    pluginRules,
    pluginNode: (use) => part(use, repo.node(use)),
    pluginSource: (use) => part(use, repo.source(use)),
  };
}
