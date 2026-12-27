import { Ajv, type ErrorObject } from 'ajv';
import { diagnostic, errorMessage, type Diagnostic } from './errors.js';
import { FILE_KIND, fileSchema, isFileSchema, schemaFields } from '@yes-chef/workflow';
import { sameValue, isObject, pointerParts, type JsonSchema } from './json.js';

// Custom schemas accumulate over time if Ajv cache is shared. Password is a secret field.
function validator() {
  return new Ajv({ allErrors: true, strict: false, ownProperties: true }).addFormat('password', true);
}

function compile(schema: unknown) {
  if (!isObject(schema)) return 'schema must be an object';
  try {
    return validator().compile(schema);
  } catch (error) {
    return errorMessage(error);
  }
}

export function checkSchema(schema: unknown) {
  const result = compile(schema);
  return typeof result === 'string' ? result : null;
}

// File metadata is meaningful only where a value has a deterministic path. Data examples are never schemas.
export function checkOutputSchema(schema: unknown): string | null {
  const problem = checkSchema(schema);
  if (problem || !isObject(schema)) return problem;
  function walk(s: unknown, direct: boolean): string | null {
    if (!isObject(s)) return null;
    if (Object.hasOwn(s, FILE_KIND)) {
      const structural = Object.fromEntries(Object.entries(s).filter(([k]) => !['title', 'description'].includes(k)));
      if (
        !direct ||
        !isFileSchema(s) ||
        !Array.isArray(s.required) ||
        !sameValue({ ...structural, required: [...s.required].sort() }, fileSchema())
      )
        return 'Use the standard file object in a property or array item, with read-only id, path and optional name.';
      return null;
    }
    if (typeof s.minItems === 'number' && typeof s.maxItems === 'number' && s.minItems > s.maxItems)
      return 'maxItems must be at least minItems.';
    for (const key of ['properties', 'patternProperties', 'definitions', '$defs', 'dependentSchemas', 'dependencies']) {
      const children = s[key];
      if (isObject(children))
        for (const sub of Object.values(children)) {
          const issue = walk(sub, direct && key === 'properties' && s.type === 'object');
          if (issue) return issue;
        }
    }
    for (const key of [
      'items',
      'prefixItems',
      'additionalItems',
      'contains',
      'additionalProperties',
      'propertyNames',
      'unevaluatedProperties',
      'unevaluatedItems',
      'allOf',
      'anyOf',
      'oneOf',
      'not',
      'if',
      'then',
      'else',
    ]) {
      const v = s[key];
      for (const sub of Array.isArray(v) ? v : [v]) {
        const issue = walk(sub, direct && key === 'items' && s.type === 'array' && !Array.isArray(v));
        if (issue) return issue;
      }
    }
    return null;
  }
  return walk(schema, true);
}

// Keep the JSON pointer and the constraint, never the failing value or Ajv's entire params object.
function valueIssue(
  { keyword, instancePath, params, message }: ErrorObject,
  value: unknown,
  prefix: string[] = [],
): Diagnostic {
  const text = `${instancePath || '(root)'} ${message ?? 'is invalid'}`;
  const path = [
    ...prefix,
    ...pointerParts(instancePath).map((key) => {
      // A property named "0" and an array index have identical JSON pointers.
      if (Array.isArray(value)) {
        const index = Number(key);
        value = value[index];
        return index;
      }
      value = isObject(value) ? value[key] : undefined;
      return key;
    }),
  ];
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

/** Check each explicit default against its own schema. A sibling may still require manual input. */
export function inputDefaultProblems(schema: JsonSchema): Diagnostic[] {
  const problems: Diagnostic[] = [];
  let ajv: Ajv | undefined;
  function visit(field: JsonSchema, path: string[], pointer: string, required: boolean) {
    const value = field.default;
    if (value !== undefined) {
      // Resolve local references against the original document, including for nested properties.
      ajv ??= validator().addSchema(schema, 'manual-input');
      const check = ajv.getSchema('manual-input#' + pointer);
      if (check && !check(value)) {
        for (const item of check.errors ?? []) problems.push(valueIssue(item, value, path));
      } else if (required && typeof value === 'string' && !value.trim() && !Array.isArray(field.enum)) {
        problems.push(diagnostic('value-required', 'Enter a non-blank value.', { path }));
      }
    }
    for (const [key, sub] of schemaFields(field)) {
      const part = encodeURIComponent(key.replaceAll('~', '~0').replaceAll('/', '~1'));
      visit(
        sub,
        [...path, key],
        pointer + '/properties/' + part,
        Array.isArray(field.required) && field.required.includes(key),
      );
    }
  }
  visit(schema, [], '', true);
  return problems;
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
