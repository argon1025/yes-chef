import { validateValue } from '../json-schema.js';
import type { JsonSchema, JsonValue } from '../json.js';

export function inputProblems(schema: JsonSchema | undefined, value: JsonValue | undefined) {
  return schema ? validateValue(schema, value ?? null) : [];
}
