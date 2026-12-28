import type { WorkflowDefinition } from '@yes-chef/core/api';
import { create } from 'zustand';
import { requestNavigation } from '../router';

// The draft is kept in this window only. No graph or prompts in the URL, history or local storage.
export const useNewWorkflow = create<{ key: number; draft?: WorkflowDefinition }>(() => ({ key: 0 }));

export function openNewWorkflow(draft?: WorkflowDefinition) {
  requestNavigation({ name: 'workflow-new' }, () => {
    useNewWorkflow.setState(({ key }) => ({ key: key + 1, draft }));
  });
}
