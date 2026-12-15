import { requiredNames, schemaProperties } from '../../json';
import type { JsonSchema } from '@yes-chef/core/api';

interface SchemaRow {
  name: string;
  title?: string;
  type: string | null;
  required: boolean;
}

function typeOf(property: Record<string, unknown>): string | null {
  const { enum: choices, type } = property;
  if (Array.isArray(choices) && choices.length > 0) {
    return choices.map((choice) => JSON.stringify(choice)).join(' | ');
  }
  if (typeof type === 'string') return type;
  if (Array.isArray(type)) {
    const names = type.filter((item) => typeof item === 'string');
    return names.length > 0 ? names.join(' | ') : null;
  }
  return null;
}

export function schemaRows(schema: JsonSchema | undefined): SchemaRow[] {
  const required = requiredNames(schema);
  return schemaProperties(schema).map(([name, property]) => {
    const title = typeof property.title === 'string' && property.title.trim() !== '' ? property.title : undefined;
    return {
      name,
      ...(title === undefined ? {} : { title }),
      type: typeOf(property),
      required: required.includes(name),
    };
  });
}
