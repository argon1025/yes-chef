import { Ajv } from 'ajv';
import { errorMessage } from './errors.js';
import { isObject, type JsonSchema } from './json.js';

// Custom schemas accumulate over time if Ajv cache is shared. Password is a secret field.
function compile(schema: unknown) {
  if (!isObject(schema)) return 'schema must be an object';
  try {
    return new Ajv({ allErrors: true, strict: false, ownProperties: true }).addFormat('password', true).compile(schema);
  } catch (error) {
    return errorMessage(error);
  }
}

export function checkSchema(schema: unknown) {
  const result = compile(schema);
  return typeof result === 'string' ? result : null;
}

export function validateValue(schema: JsonSchema, value: unknown): string[] {
  const validate = compile(schema);
  if (typeof validate === 'string') return [`invalid schema: ${validate}`];
  if (validate(value)) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message ?? 'is invalid'}`);
}

export function propertySchema(schema: JsonSchema | undefined, key: string): JsonSchema | undefined {
  const fields = schema?.properties;
  if (!isObject(fields) || !Object.hasOwn(fields, key)) return;
  const field = fields[key];
  if (isObject(field)) return field;
}

// Validates types during plugin registration and identifies the top-level field to protect when saving profiles.
export function passwordFields(schema: JsonSchema) {
  if (!isObject(schema.properties)) return [];
  return Object.entries(schema.properties).filter(
    (entry): entry is [string, JsonSchema] => isObject(entry[1]) && entry[1].format === 'password',
  );
}
