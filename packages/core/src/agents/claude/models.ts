import { modelOption, type ModelOption } from '../adapter.js';
import type { Env } from '../env.js';
import { probeClaude, type QueryFn } from './query.js';

export function createModelList(query: QueryFn, env: Env): () => Promise<ModelOption[]> {
  let models: Promise<ModelOption[]> | null = null;
  return () => {
    models ??= listModels(query, env).finally(() => {
      models = null;
    });
    return models;
  };
}

async function listModels(query: QueryFn, env: Env): Promise<ModelOption[]> {
  const models = await probeClaude(
    query,
    env,
    (probe) => probe.supportedModels(),
    'Claude Code did not return a model list.',
  );
  return models
    .filter(({ value }) => value !== 'default' && value.trim())
    .map(({ value, displayName, supportsEffort, supportedEffortLevels }) =>
      modelOption(value, displayName, supportsEffort === false ? undefined : supportedEffortLevels),
    );
}
