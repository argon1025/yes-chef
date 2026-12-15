import type { PluginIndex } from '../../plugins/model';
import type { ValidationResult, WorkflowDefinition } from '@yes-chef/core/api';
import { useEffect, useMemo, useState } from 'react';
import { ApiRequestError, useValidateWorkflow } from '../../api';
import { useT } from '../../i18n';
import { inputTitle } from '../../json';
import { locateIssues, marksOf, nodeById } from '../../workflow';

type Issues = Pick<ValidationResult, 'errors' | 'warnings'>;

export function rejected(error: unknown) {
  return error instanceof ApiRequestError && error.code === 'INVALID' && error.issues.length ? error.issues : undefined;
}

export function useValidation(
  definition: WorkflowDefinition,
  missingName: boolean,
  plugins: PluginIndex,
  initial?: Issues,
  agentsUpdatedAt?: number,
) {
  const t = useT();
  const [issues, setIssues] = useState(initial);
  const { mutate: check } = useValidateWorkflow();
  useEffect(() => {
    // The previous response might arrive within 300ms before the next request is sent.
    let current = true;
    const timer = setTimeout(
      () =>
        check(definition, {
          onSuccess: (result) => {
            if (current) setIssues(result);
          },
        }),
      300,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [definition, check, plugins, agentsUpdatedAt]);
  const located = useMemo(() => {
    const empty = !definition.nodes.length;
    const entries = issues
      ? locateIssues(issues, definition).filter(
          ({ issue }) => issue.code !== 'workflow-name-required' && !(empty && issue.code === 'start-missing'),
        )
      : [];
    for (const item of entries) {
      const [parent, key] = item.issue.path ?? [];
      if (item.issue.code !== 'plugin-input-missing' || !item.node || parent !== 'inputs' || key === undefined)
        continue;
      const node = nodeById(definition, item.node);
      if (node?.type !== 'plugin') continue;
      const schema = plugins.node(node.use)?.node.input;
      item.display = t('screen.editor.inputs.missing', { name: inputTitle(schema, key) });
    }
    if (missingName)
      entries.unshift({
        severity: 'error',
        field: 'name',
        issue: { code: 'workflow-name-required', message: t('issue.workflow-name-required') },
      });
    return entries;
  }, [issues, definition, missingName, plugins, t]);
  const marks = useMemo(() => marksOf(located), [located]);
  function onError(error: Error) {
    const errors = rejected(error);
    if (errors) setIssues((old) => ({ errors, warnings: old?.warnings ?? [] }));
  }
  const errors = located.filter((item) => item.severity === 'error').length;
  return { located, errors, marks, onError, checked: issues !== undefined };
}
