import { diagnostic, type Diagnostic } from '../errors.js';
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

// A nested JSON pointer can contain secret data. Drop the entire issue, including its parameters.
export function maskSecretProblems(problems: Diagnostic[], keys: string[]): Diagnostic[] {
  const masked = new Set<string>();
  return problems.flatMap((problem) => {
    const path = problem.params?.path;
    if (!Array.isArray(path) || path.length < 2) return [problem];
    const field = path[0];
    if (typeof field !== 'string' || !keys.includes(field)) return [problem];
    if (masked.has(field)) return [];
    masked.add(field);
    return [diagnostic('profile-secret-invalid', pointerOf(field) + ' Invalid secret payload', { path: [field] })];
  });
}
