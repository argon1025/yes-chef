import type { WorkflowDefinition } from './definition.ts';

export const WORKFLOW_SHARE = { format: 'yes-chef-workflow', version: 1 } as const;

export interface SharedPlugin {
  id: string;
  source: 'builtin' | 'official';
  version?: string;
}

/** Portable file contents. Profile bindings and local workflow identity never travel with the graph. */
export type WorkflowShare = typeof WORKFLOW_SHARE & {
  description?: string;
  plugins: SharedPlugin[];
  definition: WorkflowDefinition;
};

export interface WorkflowInspection extends Pick<WorkflowShare, 'definition' | 'description'> {
  plugins: (SharedPlugin & {
    name: string;
    status: 'ready' | 'install' | 'profile';
    /** Profile types used by this graph, not all types exposed by the plugin. */
    profiles: string[];
  })[];
}

// Resolve missing installations first. Installing a plugin can introduce additional profile requirements.
export function workflowSetup({ plugins }: WorkflowInspection) {
  const ids = plugins.filter((p) => p.status === 'install').map((p) => p.id);
  if (ids.length) return { kind: 'install', ids } as const;
  const profile = plugins.find((p) => p.status === 'profile');
  if (profile) return { kind: 'profile', id: profile.id } as const;
}
