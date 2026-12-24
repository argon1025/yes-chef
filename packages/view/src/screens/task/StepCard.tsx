import { useId, useRef, useState, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { displayValue } from '../../json';
import { CopyButton, IconButton, Icons } from '../../ui';

export interface StepCardProps {
  kind: 'input' | 'output' | 'failed' | 'approval';
  title: string;
  icon?: typeof Icons.FileText;
  note?: ReactNode;
  actions?: ReactNode;
  copy?: unknown;
  footer?: ReactNode;
  collapsible?: boolean;
  children: ReactNode;
}

/** Editable content stays open. Read-only cards expose the same header with a disclosure. */
export function StepCard({
  kind,
  title,
  icon: Icon = kind === 'input' ? Icons.MessageSquareText : kind === 'failed' ? Icons.TriangleAlert : Icons.FileCheck2,
  note,
  actions,
  copy,
  footer,
  collapsible = true,
  children,
}: StepCardProps) {
  const t = useT();
  const id = useId();
  const details = useRef<HTMLDetailsElement>(null);
  const [showRaw, setShowRaw] = useState(false);
  const text = copy === undefined ? undefined : displayValue(copy);
  const raw = copy && typeof copy === 'object' && Object.keys(copy).length ? text : undefined;
  const active = !!raw && showRaw;
  const tools = (text !== undefined || actions) && (
    <div className="td-io-actions">
      {raw && (
        <IconButton
          label={t('task.viewJson')}
          aria-pressed={active}
          aria-controls={id}
          onClick={() => {
            if (details.current && !details.current.open) {
              details.current.open = true;
              setShowRaw(true);
            } else setShowRaw(!active);
          }}
        >
          <Icons.Braces size={14} />
        </IconButton>
      )}
      {text !== undefined && <CopyButton text={text} label={t('task.copyValue', { name: title })} />}
      {actions}
    </div>
  );
  const heading = (
    <>
      <Icon size={16} />
      <strong>{title}</strong>
      {note && <span className="td-io-note">{note}</span>}
    </>
  );
  const body = (
    <>
      <div className="td-io-content" hidden={active}>
        {children}
      </div>
      {raw && (
        <pre className="td-io-json w-scroll" id={id} hidden={!active}>
          {raw}
        </pre>
      )}
      {footer}
    </>
  );
  if (!collapsible) {
    return (
      <section className="td-io" data-kind={kind} aria-label={title}>
        <header className="td-io-bar">
          {heading}
          {tools}
        </header>
        {body}
      </section>
    );
  }
  return (
    <div className="td-io" data-kind={kind}>
      <details open ref={details}>
        <summary className="td-io-bar" data-tools={raw ? 2 : tools ? 1 : 0}>
          {heading}
          <span className="td-io-toggle">
            <Icons.ChevronRight className="w-fold-chevron" size={14} />
          </span>
        </summary>
        {body}
      </details>
      {tools}
    </div>
  );
}

export function StepFields({ editable, children }: { editable?: boolean; children: ReactNode }) {
  return (
    <dl className="td-fields" data-editable={editable || undefined}>
      {children}
    </dl>
  );
}

interface StepFieldProps {
  label: string;
  name?: string;
  hint?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}

export function StepField({ label, name, hint, actions, children }: StepFieldProps) {
  return (
    <div>
      <dt title={name} data-key={name === label || undefined}>
        {hint ? <span>{label}</span> : label}
        {hint}
      </dt>
      <dd className="td-field-value">{children}</dd>
      {actions && <dd className="td-field-actions">{actions}</dd>}
    </div>
  );
}

/** The action row stays outside the scrollable content of its card or step. */
export function StepActions({ children, dock = false }: { children: ReactNode; dock?: boolean }) {
  return <footer className={dock ? 'td-step-actions td-step-dock' : 'td-step-actions'}>{children}</footer>;
}
