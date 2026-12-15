import { Component, Suspense, type ReactNode } from 'react';
import { errorText, useT } from '../i18n';
import { Button } from './Button';
import { cx } from './cx';
import * as Icons from 'lucide-react';

export function Spinner({ size = 16, label, className }: { size?: number; label?: string; className?: string }) {
  const t = useT();
  return (
    <span role="status" aria-label={label ?? t('common.loading')} className={cx('inline-flex text-w-fg-3', className)}>
      <Icons.LoaderCircle size={size} className="w-spin shrink-0" />
    </span>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: {
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex flex-col items-center gap-2 px-6 py-12 text-center', className)}>
      {icon ? <div className="mb-1 text-w-fg-3">{icon}</div> : null}
      <h2 className="text-w-md font-semibold">{title}</h2>
      {description ? <p className="max-w-sm text-w-fg-3">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  error,
  message,
  title,
  onRetry,
  className,
}: {
  error: unknown;
  message?: string;
  title?: string;
  onRetry?: () => void;
  className?: string;
}) {
  const t = useT();
  return (
    <div role="alert" className={cx('flex flex-col items-center gap-2 px-6 py-12 text-center', className)}>
      <Icons.TriangleAlert size={18} className="mb-1 text-w-red" />
      <p className="text-w-md font-semibold">{title ?? t('common.error')}</p>
      <p className="max-w-md break-words text-w-fg-2">{message ?? errorText(t, error)}</p>
      {onRetry ? (
        <Button className="mt-2" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      ) : null}
    </div>
  );
}

export function Alert({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p role="alert" className={cx('w-field-error', className)}>
      {children}
    </p>
  );
}

interface QueryState {
  isPending: boolean;
  error: unknown;
  refetch(): unknown;
}

// Whether to maintain cache is decided per screen. Only shares loading and retry behavior when data is
// unavailable.
type StatusProps = { query: QueryState; title?: string; layout?: 'page' | 'inline' | 'panel' };
export function QueryStatus({ query, title, layout = 'page' }: StatusProps) {
  if (query.isPending) {
    if (layout === 'inline') return <Spinner />;
    return (
      <div className={layout === 'page' ? 'grid place-items-center py-12' : 'flex justify-center p-6'}>
        <Spinner />
      </div>
    );
  }
  return (
    <ErrorState
      error={query.error}
      title={title}
      onRetry={() => void query.refetch()}
      className={layout === 'inline' ? 'w-full' : undefined}
    />
  );
}

export function ListStatus({ query, title }: { query: QueryState; title: string }) {
  const t = useT();
  return query.isPending ? (
    <div role="status" aria-label={t('common.loading')} className="flex flex-col gap-2.5 px-2 py-2">
      {[72, 56, 64].map((width) => (
        <span key={width} className="block h-2.5 rounded-[5px] bg-w-hover" style={{ width: `${width}%` }} />
      ))}
    </div>
  ) : (
    <div role="alert" className="flex flex-col gap-1.5 px-2 py-2">
      <span className="flex items-center gap-1.5 font-medium">
        <Icons.TriangleAlert size={13} className="shrink-0 text-w-red" />
        {title}
      </span>
      <span className="text-w-sm break-words text-w-fg-3">{errorText(t, query.error)}</span>
      <Button className="mt-1 self-start" onClick={() => void query.refetch()}>
        {t('common.retry')}
      </Button>
    </div>
  );
}

// Shows only loading and error states for selection features, preserving surrounding conversation or edit drafts.
export class RenderGuard extends Component<{ children: ReactNode; message: string }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) return <Alert>{this.props.message}</Alert>;
    return <Suspense fallback={<Spinner />}>{this.props.children}</Suspense>;
  }
}
