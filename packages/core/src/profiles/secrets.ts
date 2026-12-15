import { passwordFields } from '../json-schema.js';
import type { JsonSchema } from '../json.js';

export function secretKeys(schema: JsonSchema): string[] {
  return passwordFields(schema).map(([name]) => name);
}

export function requiredSecretKeys(schema: JsonSchema): string[] {
  const required = Array.isArray(schema.required) ? schema.required : [];
  return secretKeys(schema).filter((key) => required.includes(key));
}

export function missingSecrets(schema: JsonSchema, stored: readonly string[]): string[] {
  return requiredSecretKeys(schema).filter((key) => !stored.includes(key));
}

export function withoutRequiredSecrets(schema: JsonSchema): JsonSchema {
  if (!Array.isArray(schema.required)) return schema;
  const keys = secretKeys(schema);
  return {
    ...schema,
    required: schema.required.filter((key: unknown) => typeof key !== 'string' || !keys.includes(key)),
  };
}

export function pointerOf(key: string): string {
  return `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;
}

const NESTED_REASON = 'Invalid secret payload';

// Nested keys from Ajv errors are also part of the secret. Only the field name is exposed.
export function maskSecretProblems(problems: string[], keys: string[]): string[] {
  // `/` and `~` are replaced in pointers, so if it starts with `/{property}/`, it refers to the inner content of
  // that property.
  const pointers = keys.map(pointerOf);
  const masked = problems.map((problem) => {
    const inside = pointers.find((p) => problem.startsWith(p + '/'));
    return inside ? inside + ' ' + NESTED_REASON : problem;
  });
  return [...new Set(masked)];
}
