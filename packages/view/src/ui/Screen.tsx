import type { ReactNode } from 'react';
import { cx } from './cx';

interface ScreenProps {
  title: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  actions?: ReactNode;
  expanded?: boolean;
  inert?: boolean;
  children: ReactNode;
}

export function Screen({ title, leading, trailing, actions, expanded, inert, children }: ScreenProps) {
  return (
    <div className="flex h-full flex-col" inert={inert} data-expanded-screen={expanded || undefined}>
      <header className="flex h-12.5 shrink-0 items-center gap-2 border-b border-w-line pr-4 pl-4.5">
        {leading}
        <h1 className={cx('min-w-0 truncate text-w-md font-semibold', !trailing && 'flex-1')}>{title}</h1>
        {trailing}
        {actions && <div className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</div>}
      </header>
      {children}
    </div>
  );
}
