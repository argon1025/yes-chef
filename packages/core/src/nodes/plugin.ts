import { diagnostic, errorMessage, type Diagnostic } from '../errors.js';
import { toText, type JsonObject, type JsonSchema, type JsonValue } from '../json.js';
import { validateValue, propertySchema } from '../json-schema.js';

type Checked<T> = { ok: true; value: T } | { ok: false; errors: Diagnostic[] };

function checked<T>(schema: JsonSchema, value: T): Checked<T> {
  const errors = validateValue(schema, value);
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

export function pluginInput(schema: JsonSchema, values: JsonObject): Checked<JsonObject> {
  const input = Object.entries(values).map(
    ([key, value]) => [key, propertySchema(schema, key)?.type === 'string' ? toText(value) : value] as const,
  );
  return checked(schema, Object.fromEntries(input));
}

export function pluginOutput(schema: JsonSchema, value: unknown): Checked<JsonValue> {
  let json: JsonValue;
  try {
    json = JSON.parse(JSON.stringify(value) ?? 'null');
  } catch (error) {
    const detail = errorMessage(error);
    return {
      ok: false,
      errors: [diagnostic('value-serialization', 'Cannot serialize the return value as JSON: ' + detail, { detail })],
    };
  }
  return checked(schema, json);
}
