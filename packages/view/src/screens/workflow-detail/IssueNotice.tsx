import type { WorkflowDetail } from '@yes-chef/core/api';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { Badge, cx, Icons } from '../../ui';
import { issuePlace, type LocatedIssue } from '../../workflow';

/**
 * A badge that displays error and warning counts. Clicking it expands the details. Errors indicate that the task
 * will halt when it reaches that node.
 */
export function IssueNotice({ detail, located }: { detail: WorkflowDetail; located: readonly LocatedIssue[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const buttonId = useId();
  const listId = useId();
  const { definition, errors, warnings } = detail;
  if (errors.length + warnings.length === 0) return null;

  const counts = [
    errors.length > 0 && t('screen.detail.issues.errors', { count: errors.length }),
    warnings.length > 0 && t('screen.detail.issues.warnings', { count: warnings.length }),
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <div
      className="flex shrink-0 flex-col gap-1.5 border-b border-w-line bg-[color-mix(in_srgb,var(--tone)_7%,transparent)] px-3 py-1.5"
      data-tone={errors.length > 0 ? 'red' : 'amber'}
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
        {errors.length > 0 ? (
          <span className="text-w-sm text-w-fg-2">{t('screen.detail.issues.errorHint')}</span>
        ) : null}
      </div>
      {open ? (
        <ul
          id={listId}
          aria-labelledby={buttonId}
          className="w-scroll flex max-h-[30vh] flex-col gap-1 overflow-y-auto pb-1"
        >
          {located.map((item, index) => {
            const { issue, severity: level } = item;
            const place = issuePlace(definition, item, t);
            return (
              <li key={index} className="flex items-baseline gap-2 text-w-sm">
                <Badge tone={level === 'error' ? 'red' : 'amber'}>{t(`validation.${level}`)}</Badge>
                {place.node !== undefined ? (
                  <span className="shrink-0 font-medium">{t('screen.detail.issue.node', { name: place.node })}</span>
                ) : place.trigger !== undefined ? (
                  <span className="shrink-0 font-medium">{place.trigger}</span>
                ) : null}
                <span className="text-w-fg-2">{t(issue)}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
