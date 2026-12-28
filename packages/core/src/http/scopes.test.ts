import { expectTypeOf, it } from 'vitest';
import type {
  PluginApi,
  WorkflowApi,
  SharingApi,
  TriggerApi,
  ConversationApi,
} from '../engine/types.js';
import type { AppDeps } from './app.js';
import type { registerConversationRoutes } from './conversation-routes.js';
import type { registerPluginRoutes } from './plugin-routes.js';
import type { registerStreamRoute } from './stream-route.js';
import type { registerWorkflowRoutes } from './workflow-routes.js';

// Checked by pnpm typecheck. Passing the entire engine to the route assembly breaks this contract.
it('calls only its assigned function and engine lifecycle is managed by host', () => {
  expectTypeOf<typeof registerPluginRoutes>()
    .parameter(1)
    .toEqualTypeOf<PluginApi>();
  expectTypeOf<typeof registerWorkflowRoutes>()
    .parameter(1)
    .toEqualTypeOf<WorkflowApi & TriggerApi & SharingApi>();
  expectTypeOf<typeof registerConversationRoutes>()
    .parameter(1)
    .toEqualTypeOf<ConversationApi>();
  expectTypeOf<
    keyof Parameters<typeof registerStreamRoute>[1]
  >().toEqualTypeOf<'subscribe'>();
  expectTypeOf<
    Extract<keyof AppDeps['engine'], 'start' | 'stop' | 'idle'>
  >().toBeNever();
});
