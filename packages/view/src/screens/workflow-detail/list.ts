/** Rows of the list selection dialog. */
import type { ListItem, ListState, TaskRecord } from '@yes-chef/core/api';
import { isRecord } from '../../json';

export interface ListRow {
  title: string;
  key?: string;
  status?: string;
  detail?: string;
  item: ListItem;
  /**
   * Checks whether an existing task was already created with the same item. Only displays it without preventing
   * selection.
   */
  taken: boolean;
}

// A source can supply a human-readable key alongside its internal ID. Keep the original ID for task creation.
function displayItem({ title, id, data }: ListItem) {
  const fields = isRecord(data) ? data : {};
  const key = typeof fields.key === 'string' ? fields.key.trim() : '';
  const prefix = `${key} · `;
  if (key && (title.startsWith(prefix) || id === key || id.endsWith(`:${key}`))) {
    const status = typeof fields.status === 'string' ? fields.status.trim() : '';
    return { key, title: title.startsWith(prefix) ? title.slice(prefix.length) : title, status };
  }
  if (/^[a-z]\w*-\d+$/i.test(id) && !title.includes(id)) return { key: id, title };
  return { title };
}

export function filterRows(rows: ListRow[], search: string) {
  if (!search.trim()) return rows;
  const terms = search.toLowerCase().trim().split(/\s+/);
  return rows.filter(({ item, key, status }) => {
    const text = `${item.title} ${item.id} ${key ?? ''} ${status ?? ''}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

/**
 * Items in the order they were retrieved. The workflow engine counts `taken` when providing the list. Tasks
 * created afterward are appended to the task list (stream immediately updated) and are directly displayed for the
 * selected item.
 */
export function listRows(triggerId: string, state: ListState, tasks: readonly TaskRecord[] = []): ListRow[] {
  const taken = new Set(state.taken);
  for (const task of tasks) {
    if (task.trigger.id !== triggerId) continue;
    for (const id of task.trigger.selection?.ids ?? []) taken.add(id);
  }
  const titles = new Set<string>();
  const repeated = new Set<string>();
  for (const { title } of state.items) {
    if (titles.has(title)) repeated.add(title);
    titles.add(title);
  }
  return state.items.map((item) => {
    const label = displayItem(item);
    const detail = !label.key && repeated.has(item.title) ? { detail: item.id } : {};
    return { item, taken: taken.has(item.id), ...label, ...detail };
  });
}
