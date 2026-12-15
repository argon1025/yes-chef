import type { ReactNode } from 'react';

export interface PickerItem {
  key: string;
  name: string;
  description: string;
  /** Only specify when the displayed description differs from the search target. */
  searchText?: string;
}

export type PickerGroup<T extends PickerItem> = { key: string; label: string; heading?: ReactNode; items: T[] };

// Displays if all words from the group name, item name, and description are present.
export function filterChoices<T extends PickerItem>(groups: PickerGroup<T>[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return groups;
  return groups.flatMap((group) => {
    const items = group.items.filter((item) => {
      const text = [group.label, item.name, item.searchText ?? item.description].join('\n').toLowerCase();
      return words.every((word) => text.includes(word));
    });
    return items.length ? [{ ...group, items }] : [];
  });
}
