import { useId, type ReactNode } from 'react';
import type { Icons } from '../../ui';

export interface Tab<T extends string> {
  id: T;
  icon: Icons.LucideIcon;
  label: string;
  count?: number;
}

interface TabsProps<T extends string> {
  label: string;
  items: Tab<T>[];
  value: T;
  onChange(id: T): void;
  panelClassName: string;
  children: ReactNode;
}

/** The list stores its selection in the URL. Details remember it only while the plugin is open. */
export function Tabs<T extends string>({ label, items, value, onChange, panelClassName, children }: TabsProps<T>) {
  const panel = useId();
  const tabId = (id: T) => panel + '-' + id;
  return (
    <>
      <div role="tablist" aria-label={label} className="pg-tabs w-scroll">
        {items.map(({ id, icon: Icon, label, count }, index) => {
          const selected = id === value;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={tabId(id)}
              className="w-focus"
              aria-selected={selected}
              aria-controls={selected ? panel : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(id)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const step = event.key === 'ArrowRight' ? 1 : -1;
                const next = items[(index + step + items.length) % items.length]!;
                document.getElementById(tabId(next.id))?.focus();
                onChange(next.id);
              }}
            >
              <Icon size={15} />
              {label}
              {count !== undefined && (
                <>
                  {' '}
                  <span>{count}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={panel} aria-labelledby={tabId(value)} className={panelClassName}>
        {children}
      </div>
    </>
  );
}
