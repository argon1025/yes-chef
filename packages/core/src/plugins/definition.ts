import { isObject, type Fields } from '../json.js';
import { checkSchema, checkOutputSchema, passwordFields } from '../json-schema.js';
import { ID_PATTERN } from '@yes-chef/workflow';
import { NLS_HINT } from './nls.js';
import {
  MIN_POLL_INTERVAL_SECONDS,
  type LoadedPlugin,
  type PluginNodeDef,
  type PluginSourceDef,
  type ProfileTypeDef,
} from './types.js';

export type PluginDefinition = Pick<LoadedPlugin, 'profiles' | 'nodes' | 'sources'>;

type SchemaKey = 'schema' | 'input' | 'params' | 'output';

function checkTexts(label: string, def: Fields): string[] {
  const problems: string[] = [];
  const hint = (value: unknown) => (isObject(value) ? ` ${NLS_HINT}` : '');
  const name = def.name;
  if (typeof name !== 'string' || name.trim() === '') {
    problems.push(`${label} must have a nonempty name string.${hint(name)}`);
  }
  const description = def.description;
  if (description !== undefined && typeof description !== 'string') {
    problems.push(`${label} must have a string description.${hint(description)}`);
  }
  return problems;
}

function checkSchemaOf(label: string, def: Fields, key: SchemaKey) {
  const schema = def[key];
  if (schema === undefined && key !== 'schema') return [];
  const reason = key === 'output' ? checkOutputSchema(schema) : checkSchema(schema);
  if (reason !== null) return [`Invalid JSON Schema for ${label}.${key}: ${reason}`];
  if (key !== 'output' && (!isObject(schema) || schema.type !== 'object'))
    return [`The root of ${label}.${key} must have type: "object".`];
  return [];
}

function checkFunction(label: string, def: Fields, key: 'execute' | 'items'): string[] {
  return typeof def[key] === 'function' ? [] : [`${label}.${key} must be a function.`];
}

function checkPoll(label: string, def: Fields): string[] {
  const problems: string[] = [];
  const poll = def.poll;
  if (poll !== undefined && typeof poll !== 'function') {
    problems.push(`${label}.poll must be a function.`);
  }
  const interval = def.pollIntervalSeconds;
  if (
    interval !== undefined &&
    !(typeof interval === 'number' && Number.isFinite(interval) && interval >= MIN_POLL_INTERVAL_SECONDS)
  ) {
    problems.push(
      `${label}.pollIntervalSeconds must be a number of at least ${MIN_POLL_INTERVAL_SECONDS}, received ${String(interval)}.`,
    );
  }
  return problems;
}

function checkProfileRef(label: string, def: Fields, profiles: Fields): string[] {
  const profile = def.profile;
  if (profile === undefined) return [];
  if (typeof profile === 'string' && Object.hasOwn(profiles, profile)) {
    return [];
  }
  return [`${label} refers to an unknown profile type: ${String(profile)}`];
}

function checkPasswords(label: string, schema: Fields): string[] {
  return passwordFields(schema)
    .filter(([, property]) => property.type !== 'string')
    .map(([name]) => `${label} property ${name} with format: "password" must have type: "string".`);
}

function checkProfileType(label: string, def: Fields): string[] {
  const problems = [...checkTexts(label, def), ...checkSchemaOf(label, def, 'schema')];
  if (problems.length > 0) return problems;
  return [
    ...checkPasswords(label, def.schema as Fields),
    ...checkGroup('details', label + ' detail', def.details, checkDetail).problems,
  ];
}

function checkDetail(label: string, def: Fields): string[] {
  if (def.kind !== 'label' && def.kind !== 'button') return [`${label} must have kind "label" or "button".`];
  const texts = def.kind === 'button' ? ['text', 'success', 'failure'] : ['text'];
  const problems = texts
    .filter((key) => typeof def[key] !== 'string' || !def[key].trim())
    .map((key) => `${label}.${key} requires text.`);
  if (def.kind === 'button') problems.push(...checkFunction(label, def, 'execute'));
  return problems;
}

function checkPart(label: string, def: Fields, profiles: Fields, node: boolean) {
  return [
    ...checkTexts(label, def),
    ...checkProfileRef(label, def, profiles),
    ...checkSchemaOf(label, def, node ? 'input' : 'params'),
    ...checkSchemaOf(label, def, 'output'),
    ...checkFunction(label, def, node ? 'execute' : 'items'),
    ...(node ? checkPoll(label, def) : []),
  ];
}

function checkGroup<T>(
  group: 'details' | 'profiles' | 'nodes' | 'sources',
  kind: string,
  value: unknown,
  check: (label: string, def: Fields) => string[],
): { entries: Record<string, T>; problems: string[] } {
  if (value === undefined) return { entries: {}, problems: [] };
  if (!isObject(value)) {
    return { entries: {}, problems: [`${group} must be an object.`] };
  }
  const problems: string[] = [];
  for (const [name, def] of Object.entries(value)) {
    if (!ID_PATTERN.test(name)) {
      problems.push(
        `${kind} name ${JSON.stringify(name)} may contain only ASCII letters, digits, underscores and hyphens.`,
      );
      continue;
    }
    const label = `${kind} ${JSON.stringify(name)}`;
    if (!isObject(def)) {
      problems.push(`The definition of ${label} must be an object.`);
      continue;
    }
    problems.push(...check(label, def));
  }
  return { entries: Object.fromEntries(Object.entries(value)) as Record<string, T>, problems };
}

export function readDefinition(value: unknown): { definition: PluginDefinition } | { error: string } {
  if (!isObject(value)) return { error: 'The default export must be an object.' };
  const profileTypes = isObject(value.profiles) ? value.profiles : {};
  const profiles = checkGroup<ProfileTypeDef>('profiles', 'Profile type', value.profiles, checkProfileType);
  const nodes = checkGroup<PluginNodeDef>('nodes', 'Node', value.nodes, (label, def) =>
    checkPart(label, def, profileTypes, true),
  );
  const sources = checkGroup<PluginSourceDef>('sources', 'Data source', value.sources, (label, def) =>
    checkPart(label, def, profileTypes, false),
  );
  const problems = [...profiles.problems, ...nodes.problems, ...sources.problems];
  if (problems.length > 0) return { error: problems.join(' ') };
  return { definition: { profiles: profiles.entries, nodes: nodes.entries, sources: sources.entries } };
}
