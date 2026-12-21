import { readProperty } from '@yes-chef/workflow';
import { isObject, toText as fixedItemId, type JsonValue } from '../json.js';
import { inputBindingError, isLiteral, parseRef } from '../workflow/refs.js';
import { ITEM_REF, type Binding, type ItemSource, type ListItem, type TriggerDefinition } from '@yes-chef/workflow';
import { CoreError, diagnostic, type Diagnostic } from '../errors.js';

function resolveItem(binding: Binding, item: ListItem): JsonValue {
  if (isLiteral(binding)) return binding.value;
  const ref = binding;
  const parsed = parseRef(ref);
  if (parsed?.source !== ITEM_REF) {
    throw new CoreError(
      'INVALID',
      diagnostic(
        'ITEM_REF_INVALID',
        `Reference ${JSON.stringify(ref)} does not point to an item. Use ${ITEM_REF} or ${ITEM_REF}.{property}.`,
        { ref },
      ),
    );
  }
  const { property } = parsed;
  if (property === undefined) return item.data;
  const found = readProperty(item.data, property);
  if (found.ok) return found.value;
  if (found.reason === 'not-object') {
    throw new CoreError(
      'INVALID',
      diagnostic(
        'ITEM_NOT_OBJECT',
        `Reference "${ref}" cannot read property "${property}" because data for item "${item.id}" is not an object.`,
        { ref, property, id: item.id },
      ),
    );
  }
  throw new CoreError(
    'INVALID',
    diagnostic(
      'ITEM_PROPERTY_MISSING',
      `Reference "${ref}" points to a missing property "${property}" in the data for item "${item.id}".`,
      { ref, property, id: item.id },
    ),
  );
}

export function itemInput(trigger: TriggerDefinition, item: ListItem): JsonValue {
  if (trigger.inputs !== undefined) {
    const entries: [string, JsonValue][] = [];
    for (const [name, binding] of Object.entries(trigger.inputs)) {
      try {
        entries.push([name, resolveItem(binding, item)]);
      } catch (error) {
        if (!(error instanceof CoreError)) throw error;
        throw new CoreError(error.code, inputBindingError(name, error.diagnostic));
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
    if (!item)
      throw new CoreError(
        'NOT_FOUND',
        diagnostic('ITEM_NOT_FOUND', `Item ${id} is missing from the last fetched list.`, { id }),
      );
    return item;
  });
}

function toId(value: unknown): string | null {
  const id =
    typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
  return id === null || id.trim() === '' ? null : id;
}

export function parseItems(value: unknown): { ok: true; items: ListItem[] } | { ok: false; error: Diagnostic } {
  if (!Array.isArray(value)) {
    return { ok: false, error: diagnostic('INVALID_LIST', 'The list must be an array of items.') };
  }

  const items: ListItem[] = [];
  const indexById = new Map<string, number>();
  for (const [index, item] of value.entries()) {
    const fail = (cause: Diagnostic) => ({
      ok: false as const,
      error: diagnostic('LIST_ITEM_INVALID', 'Item at index ' + index + ' (zero-based): ' + cause.message, {
        index,
        cause,
      }),
    });

    if (!isObject(item)) return fail(diagnostic('LIST_ITEM_TYPE', 'Each item must be an object.'));

    const id = toId(item['id']);
    if (id === null) {
      return fail(diagnostic('LIST_ITEM_ID', 'id must be a nonempty string or a number.'));
    }
    const first = indexById.get(id);
    if (first !== undefined) {
      return fail(
        diagnostic('LIST_ITEM_DUPLICATE', `Duplicate id ${JSON.stringify(id)} first seen at index ${first}.`, {
          id,
          first,
        }),
      );
    }
    indexById.set(id, index);

    const title = item['title'];
    if (title !== undefined && title !== null && typeof title !== 'string') {
      return fail(diagnostic('LIST_ITEM_TITLE', 'title must be a string.'));
    }

    // JSON does not have undefined, so undefined is equivalent to the absence of a key.
    if (item['data'] === undefined) return fail(diagnostic('LIST_ITEM_DATA', 'Missing data.'));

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
