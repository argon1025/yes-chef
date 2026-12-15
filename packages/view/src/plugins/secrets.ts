import { requiredNames, schemaProperties } from '../json';
import type { JsonSchema } from '@yes-chef/core/api';

export function passwordProperties(schema?: JsonSchema) {
  return schemaProperties(schema)
    .filter(([, property]) => property.format === 'password')
    .map(([name]) => name);
}

export function requiredSecrets(schema: JsonSchema | undefined) {
  const required = requiredNames(schema);
  return passwordProperties(schema).filter((name) => required.includes(name));
}

export function missingSecrets(schema: JsonSchema | undefined, stored: readonly string[]): string[] {
  return requiredSecrets(schema).filter((key) => !stored.includes(key));
}
