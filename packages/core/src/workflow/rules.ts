import { diagnostic } from '../errors.js';
import { isObject, type JsonSchema } from '../json.js';
import { propertySchema } from '../json-schema.js';
import { splitUse, type AgentSettings } from '@yes-chef/workflow';
import { propertyKey } from '@yes-chef/workflow';
import type { AgentCatalog, PluginNodeShape, PluginSourceShape, RuleIssue, ValidateContext } from './types.js';

export const error = (code: string, message: string, path?: string[], params?: RuleIssue['params']): RuleIssue => ({
  level: 'error',
  code,
  message,
  path,
  params,
});
export const warning = (code: string, message: string, path?: string[], params?: RuleIssue['params']): RuleIssue => ({
  level: 'warning',
  code,
  message,
  path,
  params,
});

// Objects without specified properties allow arbitrary keys. Reads paths in the same order as actual reference
// interpretation.
export function permitsProperty(schema: JsonSchema | undefined, path: string): boolean {
  while (schema) {
    const { properties } = schema;
    if (!isObject(properties)) return typeof schema.type !== 'string' || schema.type === 'object';
    const key = propertyKey(properties, path);
    if (!Object.hasOwn(properties, key)) return false;
    if (key === path) return true;
    schema = propertySchema(schema, key);
    path = path.slice(key.length + 1);
  }
  return true;
}

// Unknown targets in mappings prevent saving, and unconnected required inputs trigger a warning.
export function inputIssues(schema: JsonSchema | undefined, inputs: object, plugin?: string) {
  const issues: RuleIssue[] = [];
  const kind = plugin ? 'plugin' : 'trigger';
  const owner = plugin ?? 'workflow';
  for (const name of Object.keys(inputs)) {
    if (schema && (!isObject(schema.properties) || Object.hasOwn(schema.properties, name))) continue;
    const reason = schema
      ? `Unknown property in the ${owner} input schema`
      : plugin
        ? `${plugin} accepts no inputs`
        : 'The workflow has no input schema to map properties to';
    issues.push(error(`${kind}-input-unknown`, `${reason}: ${name}`, ['inputs', name], { field: name }));
  }
  if (Array.isArray(schema?.required))
    for (const name of schema.required) {
      if (typeof name !== 'string' || Object.hasOwn(inputs, name)) continue;
      const reason = plugin ? `Missing required input for ${plugin}` : 'Missing required workflow input property';
      issues.push(warning(`${kind}-input-missing`, `${reason}: ${name}`, ['inputs', name], { field: name }));
    }
  return issues;
}

export function modelIssue(info: AgentCatalog, model: string, effort?: string) {
  const selected = info.models.find((option) => option.id === model);
  if (!selected)
    return diagnostic('unknown-model', `${info.name} does not list model ${model}.`, { agent: info.name, model });
  if (effort && !selected.efforts?.includes(effort))
    return diagnostic('unsupported-effort', `Model ${model} does not support effort "${effort}".`, { model, effort });
}

export function agentIssues(
  { agent, model, effort, permission }: AgentSettings,
  context: ValidateContext,
): RuleIssue[] {
  if (!context.agents.includes(agent))
    return [warning('unknown-agent', `Unregistered agent: ${agent}`, ['agent'], { agent })];
  if (permission !== undefined && context.permissionModes?.(agent)?.every((mode) => mode.id !== permission))
    return [
      error('unsupported-permission', `Unsupported permission "${permission}" for ${agent}.`, ['permission'], {
        agent,
        permission,
      }),
    ];
  const info = context.agentInfo?.get(agent);
  if (!info) return [];
  if (info.error !== undefined || !info.models.length)
    return [
      warning('agent-unavailable', info.error?.message ?? `No models are available for ${info.name}.`, ['agent']),
    ];
  const issue = modelIssue(info, model, effort);
  if (!issue) return [];
  return issue.code === 'unknown-model'
    ? [{ ...issue, level: 'warning', path: ['model'] }]
    : [{ ...issue, level: 'error', path: ['effort'] }];
}

export function profileIssues(
  { use, profile: type }: PluginNodeShape | PluginSourceShape,
  chosen: string | undefined,
  context: ValidateContext,
) {
  if (type === undefined)
    return chosen === undefined
      ? []
      : [
          error('profile-unused', `${use} does not require a plugin profile. Remove the selection: ${chosen}`, [
            'profile',
          ]),
        ];
  const plugin = splitUse(use)?.plugin;
  const wanted = `a profile of type ${type} for ${plugin}`;
  if (chosen === undefined)
    return [warning('profile-missing', `Select a plugin profile. ${use} requires ${wanted}.`, ['profile'])];
  const found = context.profiles.find((p) => p.id === chosen);
  if (!found) return [warning('profile-missing', `Saved plugin profile not found: ${chosen}`, ['profile'])];
  if (found.plugin !== plugin || found.type !== type)
    return [
      error(
        'profile-mismatch',
        `${use} requires ${wanted}. Profile ${chosen} has type ${found.type} for ${found.plugin}.`,
        ['profile'],
      ),
    ];
  if (found.problem) return [{ ...found.problem, level: 'warning' as const, path: ['profile'] }];
  return [];
}
