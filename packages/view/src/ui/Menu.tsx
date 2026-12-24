import type { KeyboardEvent, ReactNode } from 'react';
import { usePopup } from './popup';
import { Button, IconButton, type ButtonVariant } from './Button';
import { cx } from './cx';
import * as Icons from 'lucide-react';

export interface MenuItem {
  /** Groups items with the same name. If no duplicate exists, distinguishes them by name. */
  id?: string;
  label: string;
  description?: string;
  onSelect(): void;
  disabled?: boolean;
  danger?: boolean;
  icon?: ReactNode;
}

interface MenuProps {
  label: string;
  caption?: string;
  items: MenuItem[];
  icon?: ReactNode;
  labelIcon?: ReactNode;
  showChevron?: boolean;
  variant?: ButtonVariant;
  align?: 'start' | 'end';
  side?: 'below' | 'above';
  className?: string;
}

export function Menu({
  label,
  caption,
  items,
  icon,
  labelIcon,
  showChevron = !labelIcon,
  variant,
  align = 'start',
  side = 'below',
  className,
}: MenuProps) {
  const { container, open, close, trigger, panel } = usePopup('menu');
  function onListKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Tab') return close(false);
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const moves = new Map([
      ['ArrowDown', at + 1],
      ['ArrowUp', at - 1],
      ['Home', 0],
      ['End', -1],
    ]);
    const next = moves.get(e.key);
    if (next === undefined) return panel.onKeyDown(e);
    e.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }
  return (
    <div {...container} className={cx('relative inline-flex', className)}>
      {icon ? (
        <IconButton label={label} variant={variant} {...trigger}>
          {icon}
        </IconButton>
      ) : (
        <Button {...trigger} variant={variant}>
          {labelIcon}
          {label}
          {showChevron && <Icons.ChevronDown size={14} className="-mr-1 text-w-fg-3" />}
        </Button>
      )}
      {open ? (
        <div
          {...panel}
          aria-label={label}
          aria-describedby={caption ? `${panel.id}-caption` : undefined}
          className={cx(
            // When there are many items, scrolls within the list and shortens long names for better readability.
            'w-menu w-scroll absolute z-50 max-h-80 max-w-[min(22rem,80vw)] overflow-y-auto',
            side === 'above' ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
            align === 'end' ? 'right-0' : 'left-0',
          )}
          onKeyDown={onListKeyDown}
        >
          {caption && (
            <div id={`${panel.id}-caption`} className="w-menu-caption" title={caption}>
              {caption}
            </div>
          )}
          {items.map((item) => (
            <button
              key={item.id ?? item.label}
              type="button"
              role="menuitem"
              aria-label={item.description ? item.label : undefined}
              aria-description={item.description}
              tabIndex={-1}
              disabled={item.disabled}
              data-danger={item.danger ? '' : undefined}
              className="w-menu-item"
              onClick={() => {
                close();
                item.onSelect();
              }}
            >
              {item.icon}
              <span className="min-w-0 truncate">
                {item.label}
                {item.description && <small>{item.description}</small>}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
