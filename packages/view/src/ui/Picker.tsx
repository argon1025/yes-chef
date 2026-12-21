import { filterChoices, type PickerItem, type PickerGroup } from './filter';
import {
  useEffect,
  useId,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useOutside } from './popup';
import { cx } from './cx';

export interface PickerOptions {
  onClose(): void;
  ignore?: RefObject<HTMLElement | null>;
  className?: string;
  style?: CSSProperties;
}
interface PickerProps<T extends PickerItem> extends PickerOptions {
  title: string;
  hint?: string;
  search: string;
  placeholder: string;
  list: string;
  empty: string;
  groups: PickerGroup<T>[];
  icon?(item: T): ReactNode;
  renderName?(item: T): ReactNode;
  onPick(item: T): void;
  optionClass?: string;
}

// Focus is set on the search input. aria-activedescendant and Enter key selection use the same index.
export function Picker<T extends PickerItem>({ groups, onPick, onClose, ignore, ...ui }: PickerProps<T>) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const root = useOutside(true, onClose, ignore);
  const id = useId();
  const shown = filterChoices(groups, query);
  const items = shown.flatMap((g) => g.items);
  const at = Math.min(active, items.length - 1);
  const activeId = at < 0 ? undefined : `${id}-${at}`;
  useEffect(() => {
    root.current?.scrollIntoView?.({ block: 'nearest' });
  }, [root]);
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);
  function keydown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.stopPropagation();
      return onClose();
    }
    const item = items[at];
    if (!item) return;
    if (e.key === 'Enter') return onPick(item);
    setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
  }
  let next = 0;
  function option(item: T) {
    const index = next++;
    const optionId = `${id}-${index}`;
    return (
      <div
        key={item.key}
        id={optionId}
        role="option"
        aria-selected={at === index}
        aria-label={item.name}
        aria-describedby={item.description ? optionId + '-text' : undefined}
        className={cx(
          'flex cursor-pointer items-center gap-2.5 rounded-w-sm px-2 py-1.5 aria-selected:bg-w-hover',
          ui.optionClass,
        )}
        onMouseDown={(e) => e.preventDefault()}
        onMouseMove={() => setActive(index)}
        onClick={() => onPick(item)}
      >
        {ui.icon?.(item)}
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            className={cx(
              'yc-picker-name text-[13px] leading-[18px] font-medium text-w-fg',
              ui.renderName ? 'wrap-anywhere' : 'truncate',
            )}
            title={ui.renderName ? undefined : item.name}
          >
            {ui.renderName?.(item) ?? item.name}
          </span>
          {item.description && (
            <span
              id={optionId + '-text'}
              className="truncate text-[12px] leading-[16px] text-w-fg-3"
              title={item.description}
            >
              {item.description}
            </span>
          )}
        </span>
      </div>
    );
  }
  return (
    <div
      ref={root}
      role="dialog"
      aria-label={ui.title}
      style={ui.style}
      className={cx(
        'flex max-h-[380px] w-[300px] flex-col overflow-hidden rounded-w-md border border-w-line-2 bg-w-overlay shadow-(--w-shadow-menu)',
        ui.className,
      )}
    >
      <div className="shrink-0 border-b border-w-line p-2">
        {ui.hint && <p className="w-hint mb-2">{ui.hint}</p>}
        <input
          type="search"
          role="combobox"
          aria-label={ui.search}
          aria-expanded
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          placeholder={ui.placeholder}
          className="w-input"
          autoFocus
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={keydown}
        />
      </div>
      <div
        id={id}
        role="listbox"
        aria-label={ui.list}
        className="w-scroll min-h-0 flex-1 space-y-1 overflow-y-auto p-1"
      >
        {shown.map((group) => {
          const heading = `${id}-group-${group.key}`;
          return (
            <div key={group.key} role="group" aria-labelledby={heading}>
              <div
                id={heading}
                role="presentation"
                className="truncate px-2 pt-1.5 pb-1 text-w-xs font-medium text-w-fg-3"
              >
                {group.heading ?? group.label}
              </div>
              {group.items.map(option)}
            </div>
          );
        })}
      </div>
      {!items.length && (
        <p role="status" className="px-3 py-4 text-center text-w-fg-3">
          {ui.empty}
        </p>
      )}
    </div>
  );
}
