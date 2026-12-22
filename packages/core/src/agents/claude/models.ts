import type { Option } from '../adapter.js';
import type { Env } from '../env.js';
import { probeClaude, type QueryFn } from './query.js';

export function createModelList(query: QueryFn, env: Env): () => Promise<Option[]> {
  let models: Promise<Option[]> | null = null;
  return () => {
    models ??= listModels(query, env).finally(() => {
      models = null;
    });
    return models;
  };
}

async function listModels(query: QueryFn, env: Env): Promise<Option[]> {
  const models = await probeClaude(
    query,
    env,
    (probe) => probe.supportedModels(),
    'Claude Code did not return a model list.',
  );
  return models
    .filter(({ value }) => value !== 'default' && value.trim())
    .map(({ value, displayName }) => ({ id: value, label: displayName }));
}
