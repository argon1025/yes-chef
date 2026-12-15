// Text that yes-chef sends to agents and users, translated into every supported language. Prompts written by users
// are never translated.
import type { Notification, ConditionErrors } from '../nodes/types.js';
import type { Binding } from '../workflow/types.js';
import type { JsonSchema, JsonValue } from '../json.js';

interface NodeStartInfo {
  workflow: string;
  node: string;
  input: JsonValue;
  /**
   * Result of the most recently completed node. Skips earlier runs of this node and nodes that produce no result,
   * such as conditions and plugins without an output schema. Omitted if there is none.
   */
  previous?: { node: string; result: JsonValue };
  outputSchema?: JsonSchema;
  prompt: string;
}

interface ListStartInfo {
  workflow: string;
  inputSchema?: JsonSchema;
  /** How the trigger maps an item's `data` to the workflow input. Without a mapping, `data` itself is the input. */
  links?: { input?: Binding; inputs?: Record<string, Binding> };
  prompt: string;
}

interface NotificationInfo {
  workflow: string;
  node: string;
  task: string;
  message?: string;
  tool?: string;
}

interface ChatSystemInfo {
  agents: string[];
}

interface ChatNotificationInfo {
  chat: string;
  message?: string;
  tool?: string;
}

export type ChatNotice = 'done' | 'error' | 'approval' | 'question';

interface Reasons extends ConditionErrors {
  agentUnavailable(message: string): string;
  modelRequired(): string;
  unknownAgent(agent: string): string;
  sessionUnavailable(problem: 'missing' | 'agent' | 'model' | 'changed'): string;
  processClosed(message: string | null): string;
  turnFailed(message: string): string;
  noDeclaration(): string;
  workflowUnreadable(workflow: string, detail?: string): string;
  nextNodeMissing(node: string): string;
  nodeMissing(node: string): string;
  sharedUnavailable(detail: string): string;
  pluginNodeMissing(use: string): string;
  pluginSourceMissing(use: string): string;
  pluginInput(use: string, errors: string[]): string;
  pluginOutput(use: string, errors: string[]): string;
  pluginParams(use: string, errors: string[]): string;
  pluginItems(use: string, detail: string): string;
  pluginFailed(use: string): string;
  pluginState(use: string, errors: string[]): string;
  pluginPollMissing(use: string): string;
  pluginPollReply(use: string): string;
  profileNotChosen(use: string): string;
  profileMissing(id: string): string;
  profileMismatch(id: string, use: string): string;
  profileUnreadable(id: string): string;
  profileSecretMissing(id: string, keys: string[]): string;
  chatClosed(message: string | null): string;
  interruptedByExit(): string;
  interruptedByUser(): string;
}

interface Rejections {
  notJson(detail: string): string;
  listAsk(): string;
  /** The input created from the item's data does not match the workflow's input schema */
  itemInput(id: string, errors: string[]): string;
}

export interface Prompts {
  system(options: { a2uiSnippet?: string }): string;
  nodeStart(info: NodeStartInfo): string;
  stopReminder(): string;
  resume(): string;
  toolDenied(): string;
  a2uiFix(error: string): string;
  listSystem(): string;
  listStart(info: ListStartInfo): string;
  listToolDenied(): string;
  notification(
    kind: Exclude<Notification['kind'], 'node' | 'done'>,
    info: NotificationInfo,
  ): { title: string; body: string };
  chatSystem(info: ChatSystemInfo): string;
  /**
   * Text notifying the selected workflow alongside the message. This text is appended to the user's input and sent to
   * the agent, but is not recorded in the UI history.
   */
  chatTargets(workflows: { id: string; name: string }[]): string;
  chatNotification(kind: ChatNotice, info: ChatNotificationInfo): { title: string; body: string };
  reason: Reasons;
  rejection: Rejections;
}
