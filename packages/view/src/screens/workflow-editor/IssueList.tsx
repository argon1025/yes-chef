import type { WorkflowDefinition } from '@yes-chef/core/api';
import { issuePlace, type LocatedIssue } from '../../workflow';
import { issueText, useT } from '../../i18n';
import { Badge } from '../../ui';

/**
 * List of server validation errors and warnings. Clicking an item navigates to the corresponding node, trigger,
 * or input field.
 */
export function IssueList({
  located,
  definition,
  checked,
  onPick,
}: {
  located: readonly LocatedIssue[];
  definition: WorkflowDefinition;
  /** Tracks whether a check has been performed at least once. Before a check, it does not state "no issues." */
  checked: boolean;
  onPick(issue: LocatedIssue): void;
}) {
  const t = useT();
  const errors = located.filter((item) => item.severity === 'error').length;
  const where = (item: LocatedIssue) => {
    const { node, trigger } = issuePlace(definition, item, t);
    return trigger ?? node ?? t('screen.editor.issue.workflow');
  };
  return (
    <section
      aria-labelledby="editor-issues-title"
      className="w-scroll max-h-44 shrink-0 overflow-y-auto border-t border-w-line px-4 py-2.5"
    >
      <h2 id="editor-issues-title" className="text-w-sm font-semibold text-w-fg-2">
        {t('screen.editor.issues')}
        {checked ? (
          <span className="ml-2 font-normal text-w-fg-3">
            {located.length === 0
              ? t('screen.editor.issues.none')
              : t('screen.editor.issues.count', { errors, warnings: located.length - errors })}
          </span>
        ) : null}
      </h2>
      {located.length > 0 ? (
        <ul className="mt-1.5 flex flex-col gap-0.5">
          {located.map((item, index) => {
            const severity = t(`validation.${item.severity}`);
            const place = where(item);
            const text = item.display ?? issueText(t, item.issue);
            return (
              <li key={index}>
                <button
                  type="button"
                  // Assigns separate names to the three adjacent fields to prevent them from being read as a
                  // single unit.
                  aria-label={`${severity}, ${place}: ${text}`}
                  className="flex w-full items-baseline gap-2 rounded-md px-1.5 py-1 text-left hover:bg-w-hover"
                  onClick={() => onPick(item)}
                >
                  <Badge tone={item.severity === 'error' ? 'red' : 'amber'}>{severity}</Badge>
                  <span className="shrink-0 font-medium">{place}</span>
                  <span className="min-w-0 text-w-fg-2">{text}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
