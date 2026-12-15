import { isObject, toText as fixedItemId, type JsonValue } from '../json.js';
import { isLiteral, parseRef, readProperty } from '../workflow/refs.js';
import { ITEM_REF, type Binding, type ItemSource, type ListItem, type TriggerDefinition } from '../workflow/types.js';
import { TriggerError } from './error.js';

function resolveItem(binding: Binding, item: ListItem): JsonValue {
  if (isLiteral(binding)) return binding.value;
  const ref = binding;
  const parsed = parseRef(ref);
  if (parsed?.source !== ITEM_REF) {
    throw new TriggerError(
      'INVALID',
      `Reference ${JSON.stringify(ref)} does not point to an item. Use ${ITEM_REF} or ${ITEM_REF}.{property}.`,
    );
  }
  const { property } = parsed;
  if (property === undefined) return item.data;
  const found = readProperty(item.data, property);
  if (found.ok) return found.value;
  if (found.reason === 'not-object') {
    throw new TriggerError(
      'INVALID',
      `Reference "${ref}" cannot read property "${property}" because data for item "${item.id}" is not an object.`,
    );
  }
  throw new TriggerError(
    'INVALID',
    `Reference "${ref}" points to a missing property "${property}" in the data for item "${item.id}".`,
  );
}

export function itemInput(trigger: TriggerDefinition, item: ListItem): JsonValue {
  if (trigger.inputs !== undefined) {
    const entries: [string, JsonValue][] = [];
    for (const [name, binding] of Object.entries(trigger.inputs)) {
      try {
        entries.push([name, resolveItem(binding, item)]);
      } catch (error) {
        if (!(error instanceof TriggerError)) throw error;
        throw new TriggerError(error.code, `Input "${name}": ${error.message}`);
      }
    }
    return Object.fromEntries(entries);
  }
  if (trigger.input !== undefined) return resolveItem(trigger.input, item);
  return item.data;
}

// Maintains the selection order from the screen. Rejects the entire selection if any ID is missing.
export function selectItems(items: ListItem[], ids: string[]): ListItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.map((id) => {
    const item = byId.get(id);
    if (!item) throw new TriggerError('NOT_FOUND', `Item ${id} is missing from the last fetched list.`);
    return item;
  });
}

function toId(value: unknown): string | null {
  const id =
    typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
  return id === null || id.trim() === '' ? null : id;
}

export function parseItems(value: unknown): { ok: true; items: ListItem[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) {
    return { ok: false, error: 'The list must be an array of items.' };
  }

  const items: ListItem[] = [];
  const indexById = new Map<string, number>();
  for (const [index, item] of value.entries()) {
    const fail = (problem: string) => ({
      ok: false as const,
      error: `Item at index ${index} (zero-based): ${problem}`,
    });

    if (!isObject(item)) return fail('Each item must be an object.');

    const id = toId(item['id']);
    if (id === null) {
      return fail('id must be a nonempty string or a number.');
    }
    const first = indexById.get(id);
    if (first !== undefined) {
      return fail(`Duplicate id ${JSON.stringify(id)} first seen at index ${first}.`);
    }
    indexById.set(id, index);

    const title = item['title'];
    if (title !== undefined && title !== null && typeof title !== 'string') {
      return fail('title must be a string.');
    }

    // JSON does not have undefined, so undefined is equivalent to the absence of a key.
    if (item['data'] === undefined) return fail('Missing data.');

    items.push({
      id,
      title: typeof title === 'string' && title.trim() !== '' ? title : id,
      data: item['data'] as JsonValue,
    });
  }
  return { ok: true, items };
}

export function fixedItems(values: JsonValue[]): ListItem[] {
  return values.map((value) => {
    const id = fixedItemId(value);
    return { id, title: id, data: value };
  });
}

/**
 * Store a stable source key in `StoredList.seenSource` to reset the baseline when the source changes. Ignore key
 * order and treat omitted settings as an empty object.
 */
export function sourceKey(from: ItemSource): string {
  const source = 'use' in from ? { ...from, params: from.params ?? {} } : from;
  return JSON.stringify(source, (_key, value: unknown) =>
    isObject(value)
      ? Object.fromEntries(
          Object.keys(value)
            .toSorted()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}

/**
 * Select items for a scheduled trigger with `each: "new"`.
 * - `seen` holds IDs from the previous poll. The first poll only establishes a baseline.
 * - `taken` holds IDs that already have tasks.
 */
export function newItems(items: ListItem[], seen: string[] | undefined, taken: ReadonlySet<string>): ListItem[] {
  if (seen === undefined) return [];
  const before = new Set(seen);
  return items.filter((item) => !before.has(item.id) && !taken.has(item.id));
}
