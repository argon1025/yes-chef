import { expectTypeOf, it } from 'vitest';
import type { InstalledPlugins } from './ports.js';
import type { TaskContext } from './task-state.js';
import type { createLists } from './lists.js';
import type { createWorkflows } from './workflows.js';
import type { createPlugins } from './plugins.js';
import type { createChats } from './chats.js';

type PluginAccess<T> = Extract<
  keyof T,
  keyof InstalledPlugins | 'profiles' | 'plugins' | 'pluginData'
>;

// Each service's port type is inspected. File references alone cannot capture cases where the entire repository is
// injected.
it('does not pass plugin manager API or profile store to the executor', () => {
  expectTypeOf<PluginAccess<TaskContext>>().toEqualTypeOf<'pluginNode'>();
  expectTypeOf<
    PluginAccess<Parameters<typeof createLists>[0]>
  >().toEqualTypeOf<'pluginSource'>();
  expectTypeOf<
    PluginAccess<Parameters<typeof createWorkflows>[0]>
  >().toEqualTypeOf<'pluginRules'>();
  expectTypeOf<PluginAccess<Parameters<typeof createChats>[0]>>().toBeNever();
});

it('cannot access other plugins or stores from selected items', () => {
  type Part = NonNullable<
    ReturnType<InstalledPlugins['pluginNode' | 'pluginSource']>
  >;
  expectTypeOf<keyof Part>().toEqualTypeOf<'def' | 'store' | 'profile'>();
  expectTypeOf<Part['store']>().parameters.toEqualTypeOf<[]>();
});

it('provides only agent ID and last query result for workflow validation, and only cleanup method for deletion', () => {
  type Workflow = Parameters<typeof createWorkflows>[0];
  expectTypeOf<
    Extract<
      keyof Workflow,
      'agents' | 'agentIds' | 'agentInfo' | 'config' | 'getConfig'
    >
  >().toEqualTypeOf<'agentIds' | 'agentInfo'>();
  expectTypeOf<keyof Workflow['tasks']>().toEqualTypeOf<
    'get' | 'list' | 'removeWorkflow'
  >();
  expectTypeOf<keyof Workflow['lists']>().toEqualTypeOf<'removeWorkflow'>();
});

it('reads only target lookup for assistant conversation, and only execution definition for list and task', () => {
  type Reading<T> = Extract<
    keyof T,
    | 'workflowName'
    | 'getWorkflow'
    | 'readDefinition'
    | 'requireDefinition'
    | 'config'
    | 'getConfig'
    | 'tasks'
  >;
  type Chats = Parameters<typeof createChats>[0];
  type Lists = Parameters<typeof createLists>[0];
  expectTypeOf<Reading<Chats>>().toEqualTypeOf<'workflowName'>();
  expectTypeOf<Reading<Lists>>().toEqualTypeOf<
    'readDefinition' | 'requireDefinition'
  >();
  expectTypeOf<Reading<TaskContext>>().toEqualTypeOf<
    'tasks' | 'readDefinition' | 'requireDefinition'
  >();
});

it('queries current language for plugins, and cannot delete workflows for list or task', () => {
  type Plugin = Parameters<typeof createPlugins>[0];
  type Lists = Parameters<typeof createLists>[0];
  expectTypeOf<
    Extract<keyof Plugin, 'config' | 'getConfig' | 'language' | 'agents'>
  >().toEqualTypeOf<'language'>();
  expectTypeOf<
    Extract<keyof Lists['lists'] | keyof TaskContext['tasks'], 'removeWorkflow'>
  >().toBeNever();
});
