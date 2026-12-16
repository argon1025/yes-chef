import { Ajv, type ErrorObject } from 'ajv';
import { diagnostic, errorMessage, type Diagnostic } from './errors.js';
import { isObject, pointerParts, type JsonSchema } from './json.js';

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

// Keep the JSON pointer and the constraint, never the failing value or Ajv's entire params object.
function valueIssue({ keyword, instancePath, params, message }: ErrorObject, value: unknown): Diagnostic {
  const text = `${instancePath || '(root)'} ${message ?? 'is invalid'}`;
  const path = pointerParts(instancePath).map((key) => {
    // A property named "0" and an array index have identical JSON pointers.
    if (Array.isArray(value)) {
      const index = Number(key);
      value = value[index];
      return index;
    }
    value = isObject(value) ? value[key] : undefined;
    return key;
  });
  switch (keyword) {
    case 'type':
      return diagnostic('value-type', text, { path, types: Array.isArray(params.type) ? params.type : [params.type] });
    case 'required':
      return diagnostic('value-required', text, { path: [...path, params.missingProperty] });
    case 'additionalProperties':
      return diagnostic('value-properties', text, { path });
    case 'minLength':
      return diagnostic('value-min-length', text, { path, limit: params.limit });
    case 'maxLength':
      return diagnostic('value-max-length', text, { path, limit: params.limit });
    case 'minItems':
      return diagnostic('value-min-items', text, { path, limit: params.limit });
    case 'maxItems':
    case 'additionalItems':
      return diagnostic('value-max-items', text, { path, limit: params.limit });
    case 'minProperties':
      return diagnostic('value-min-properties', text, { path, limit: params.limit });
    case 'maxProperties':
      return diagnostic('value-max-properties', text, { path, limit: params.limit });
    case 'minimum':
    case 'maximum':
    case 'exclusiveMinimum':
    case 'exclusiveMaximum':
      return diagnostic('value-range', text, { path, comparison: params.comparison, limit: params.limit });
    case 'multipleOf':
      return diagnostic('value-multiple', text, { path, multiple: params.multipleOf });
    case 'pattern':
      return diagnostic('value-pattern', text, { path, pattern: params.pattern });
    case 'format':
      return diagnostic('value-format', text, { path, format: params.format });
    case 'uniqueItems':
      return diagnostic('value-unique', text, { path });
    case 'enum':
    case 'const':
      return diagnostic('value-choice', text, { path });
    default:
      return diagnostic('value-rule', text, { path, rule: keyword });
  }
}

export function validateValue(schema: JsonSchema, value: unknown): Diagnostic[] {
  const validate = compile(schema);
  if (typeof validate === 'string')
    return [diagnostic('schema-invalid', 'Invalid schema: ' + validate, { detail: validate })];
  if (validate(value)) return [];
  return (validate.errors ?? []).map((error) => valueIssue(error, value));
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
