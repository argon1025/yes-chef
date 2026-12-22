import { diagnostic, errorMessage } from '../errors.js';
import { AgentUnavailableError, type AgentAdapter, type AgentInfo, type AgentUsage } from './adapter.js';

// Separates instances used in runs from options exposed to external systems. The model is updated at query time.
async function describe(adapter: AgentAdapter): Promise<AgentInfo> {
  const { id, name, supports, nodeDefaultPermission } = adapter;
  const info: AgentInfo = {
    id,
    name,
    supports,
    nodeDefaultPermission,
    status: 'error',
    permissionModes: [],
    models: [],
  };
  try {
    info.permissionModes = adapter.permissionModes();
    info.models = (await adapter.models()).filter(({ id }) => id.trim() && id !== 'default');
    info.status = info.models.length ? 'available' : 'no-models';
  } catch (error) {
    if (error instanceof AgentUnavailableError) info.status = error.status;
    info.error = diagnostic('AGENT_DISCOVERY', errorMessage(error), { agent: id });
  }
  return info;
}

async function readUsage(adapter: AgentAdapter, signal: AbortSignal) {
  try {
    return (await adapter.usage?.(signal)) ?? null;
  } catch {
    // Provider errors may include account details or the raw response.
    return null;
  }
}

export function registerAgents(adapters: readonly AgentAdapter[], signal: AbortSignal) {
  const last = new Map<string, AgentInfo>();
  const byId = new Map<string, AgentAdapter>();
  const pending = new Map<string, Promise<AgentUsage | null>>();
  for (const adapter of adapters) {
    if (byId.has(adapter.id)) throw new Error(`Duplicate agent ID: ${adapter.id}`);
    byId.set(adapter.id, adapter);
  }
  return {
    ids: [...byId.keys()],
    get: (id: string) => byId.get(id),
    last,
    async usage(id: string) {
      const adapter = byId.get(id);
      if (!adapter || signal.aborted) return null;
      const current = pending.get(id);
      if (current) return current;
      const request = readUsage(adapter, signal).finally(() => pending.delete(id));
      pending.set(id, request);
      return request;
    },
    async list() {
      const result = await Promise.all([...byId.values()].map(describe));
      for (const info of result) last.set(info.id, info);
      return result;
    },
  };
}
