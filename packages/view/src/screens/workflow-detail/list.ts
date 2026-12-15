/** Rows of the list selection dialog. */
import type { ListItem, ListState, TaskRecord } from '@yes-chef/core/api';

interface ListRow {
  item: ListItem;
  /**
   * Checks whether an existing task was already created with the same item. Only displays it without preventing
   * selection.
   */
  taken: boolean;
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
  return state.items.map((item) => ({ item, taken: taken.has(item.id) }));
}
