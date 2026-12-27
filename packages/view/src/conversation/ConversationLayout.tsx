import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import { useT } from '../i18n';
import { displayValue } from '../json';
import { Icons } from '../ui';
import type { CurrentRun, StoredFile } from '@yes-chef/core/api';

export type PendingApproval = NonNullable<CurrentRun['approval']>;

export interface RequestPanelProps {
  approval?: PendingApproval;
  children?: ReactNode;
  actions: ReactNode;
}

// The surrounding screen owns the file viewer and the presentation of interactive requests.
export const ConversationLayout = createContext<{
  renderFiles?(files: readonly StoredFile[]): ReactNode;
  openWorkspaceFile?(href: string): void;
  panel?: ComponentType<RequestPanelProps>;
  compactChoices?: boolean;
}>({});

export function RequestPanel(props: RequestPanelProps) {
  const { panel: Panel } = useContext(ConversationLayout);
  const { approval, children, actions } = props;
  const t = useT();
  if (Panel) return <Panel {...props} />;
  const title = t(approval ? 'task.approval' : 'task.question');
  return (
    <section className="td-approval min-w-0" data-tone={approval ? 'amber' : 'blue'} aria-label={title}>
      {approval ? (
        <>
          <header className="flex min-w-0 items-center gap-2 text-[13px]">
            <Icons.TriangleAlert size={14} className="shrink-0 text-(--tone)" />
            <span className="font-medium">{title}</span>
            <span className="td-tool-name">{approval.tool}</span>
          </header>
          <p className="mx-0 mt-1 mb-2 text-[12.5px] text-w-fg-2">{t('task.approval.waiting')}</p>
          <pre className="td-raw w-scroll">{displayValue(approval.input)}</pre>
        </>
      ) : (
        <>
          <header className="mb-2 flex items-center gap-2 font-medium text-(--tone)">
            <Icons.MessageCircleQuestionMark size={15} />
            {title}
          </header>
          {children}
        </>
      )}
      <div className="mt-2.5 flex items-center justify-end gap-2">{actions}</div>
    </section>
  );
}
