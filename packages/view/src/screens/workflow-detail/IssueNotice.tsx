import type { WorkflowDetail } from '@yes-chef/core/api';
import { useId, useState, type ReactNode } from 'react';
import type { ApiRequestError } from '../../api';
import { errorText, useT } from '../../i18n';
import type { PluginIndex } from '../../plugins/model';
import { navigate } from '../../router';
import { Badge, Button, cx, Icons } from '../../ui';
import { issuePlace, type LocatedIssue } from '../../workflow';

interface PanelProps {
  workflow: string;
  errors: number;
  warnings: number;
  retry?: () => void;
  children: ReactNode;
}

/** An unreadable file has no graph to inspect, so show its diagnostic on entry. */
function IssuePanel({ workflow, errors, warnings, retry, children }: PanelProps) {
  const t = useT();
  const [open, setOpen] = useState(!!retry);
  const buttonId = useId();
  const listId = useId();
  const counts = [
    errors > 0 && t('screen.detail.issues.errors', { count: errors }),
    warnings > 0 && t('screen.detail.issues.warnings', { count: warnings }),
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <div
      className="flex shrink-0 flex-col gap-1.5 border-b border-w-line bg-[color-mix(in_srgb,var(--tone)_7%,transparent)] px-3 py-1.5"
      data-tone={errors > 0 ? 'red' : 'amber'}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          id={buttonId}
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          className="flex items-center gap-1.5 rounded-w-sm font-medium text-(--tone)"
          onClick={() => setOpen((value) => !value)}
        >
          <Icons.TriangleAlert size={14} />
          {counts}
          <Icons.ChevronDown size={14} className={cx('transition-transform', open && 'rotate-180')} />
        </button>
        {errors > 0 && <span className="text-w-sm text-w-fg-2">{t('screen.detail.issues.errorHint')}</span>}
        {open && (
          <div className="ml-auto flex flex-wrap justify-end gap-1">
            {retry && (
              <Button variant="quiet" className="h-6 px-1.5 text-w-sm" onClick={retry}>
                <Icons.RefreshCw size={13} aria-hidden="true" />
                {t('common.retry')}
              </Button>
            )}
            <Button
              variant="quiet"
              className="h-6 px-1.5 text-w-sm"
              onClick={() => navigate({ name: 'chats', draft: { mode: retry ? 'recover' : 'repair', workflow } })}
            >
              <Icons.Sparkles size={14} aria-hidden="true" />
              {t(retry ? 'screen.detail.recover' : 'screen.detail.issues.repair')}
            </Button>
          </div>
        )}
      </div>
      {open && (
        <ul
          id={listId}
          aria-labelledby={buttonId}
          className="w-scroll flex max-h-[30vh] flex-col gap-1 overflow-y-auto pb-1"
        >
          {children}
        </ul>
      )}
    </div>
  );
}

export function UnreadableWorkflow({ id, error, retry }: { id: string; error: ApiRequestError; retry(): void }) {
  const t = useT();
  const detail = error.diagnostic.params?.detail;
  const reason = typeof detail === 'string' && detail.trim() ? detail : errorText(t, error);
  return (
    <IssuePanel workflow={id} errors={1} warnings={0} retry={retry}>
      <li>
        <div role="alert" className="flex items-baseline gap-2 text-w-sm">
          <Badge tone="red">{t('validation.error')}</Badge>
          <span className="shrink-0 font-medium">{t('screen.detail.unreadable')}</span>
          <span className="min-w-0 text-w-fg-2">
            {t('screen.detail.unreadableBody')}
            <span className="mt-0.5 block wrap-anywhere whitespace-pre-wrap text-w-fg-3 select-text">({reason})</span>
          </span>
        </div>
      </li>
    </IssuePanel>
  );
}

export function IssueNotice({
  detail,
  located,
  plugins,
}: {
  detail: WorkflowDetail;
  located: readonly LocatedIssue[];
  plugins: PluginIndex;
}) {
  const t = useT();
  const { definition, errors, warnings } = detail;
  if (errors.length + warnings.length === 0) return null;

  function message({ issue, field, trigger }: LocatedIssue) {
    if (
      issue.code === 'trigger-fields' &&
      field === 'from' &&
      definition.triggers.some((item) => item.id === trigger && item.on === 'manual')
    )
      return t('screen.detail.issue.manualSource');
    const use = issue.params?.use;
    if (issue.code === 'unknown-plugin' && typeof use === 'string') {
      const error = plugins.icon(use).plugin?.error;
      if (error) return t('screen.detail.issue.pluginFailed', { use, detail: t(error) });
    }
    return t(issue);
  }

  return (
    <IssuePanel workflow={detail.id} errors={errors.length} warnings={warnings.length}>
      {located.map((item, index) => {
        const place = issuePlace(definition, item, t);
        return (
          <li key={index} className="flex items-baseline gap-2 text-w-sm">
            <Badge tone={item.severity === 'error' ? 'red' : 'amber'}>{t(`validation.${item.severity}`)}</Badge>
            {place.node !== undefined ? (
              <span className="max-w-[40%] shrink-0 font-medium wrap-anywhere">
                {t('screen.detail.issue.node', { name: place.node })}
              </span>
            ) : place.trigger !== undefined ? (
              <span className="max-w-[40%] shrink-0 font-medium wrap-anywhere">{place.trigger}</span>
            ) : null}
            <span className="min-w-0 wrap-anywhere text-w-fg-2">{message(item)}</span>
          </li>
        );
      })}
    </IssuePanel>
  );
}
