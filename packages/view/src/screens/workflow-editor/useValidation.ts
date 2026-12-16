import type { PluginIndex } from '../../plugins/model';
import type { ValidationResult, WorkflowDefinition } from '@yes-chef/core/api';
import { useEffect, useMemo, useState } from 'react';
import { ApiRequestError, useValidateWorkflow } from '../../api';
import { locateIssues, marksOf } from '../../workflow';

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
      ? locateIssues(issues, definition, plugins.inputSchema).filter(
          // The editor validates the name draft immediately and disables saving an empty graph.
          ({ node, trigger, field }) =>
            node !== undefined || trigger !== undefined || (field !== 'name' && !(empty && field === 'start')),
        )
      : [];
    if (missingName)
      entries.unshift({
        severity: 'error',
        field: 'name',
        issue: { code: 'workflow-name-required', message: 'Enter a workflow name.', path: ['name'] },
      });
    return entries;
  }, [issues, definition, missingName, plugins]);
  const marks = useMemo(() => marksOf(located), [located]);
  function onError(error: Error) {
    const errors = rejected(error);
    if (errors) setIssues((old) => ({ errors, warnings: old?.warnings ?? [] }));
  }
  const errors = located.filter((item) => item.severity === 'error').length;
  return { located, errors, marks, onError, checked: issues !== undefined };
}
