import type { ProfileInfo } from '../profiles/types.js';
import { diagnostic, messages, type Diagnostic } from '../errors.js';

type ProfileRef = Pick<ProfileInfo, 'id' | 'name'>;

// Shared failures use the same reason in requests, persisted events, and background work.
export const problems = {
  agentUnavailable: (detail: string) =>
    diagnostic('AGENT_UNAVAILABLE', `The agent could not be started. ${detail}`, { detail }),
  sessionUnavailable: (cause: 'missing' | 'agent' | 'model' | 'changed') => {
    switch (cause) {
      case 'missing':
        return diagnostic('SESSION_MISSING', 'No session was recorded for the selected node’s last completed run.');
      case 'agent':
        return diagnostic('SESSION_AGENT_MISMATCH', 'The session belongs to a different agent and cannot be reused.');
      case 'model':
        return diagnostic('SESSION_MODEL_MISMATCH', 'The session used a different model and cannot be reused.');
      case 'changed':
        return diagnostic('SESSION_CHANGED', 'The agent opened a different session. Execution stopped.');
    }
  },
  modelRequired: () => diagnostic('MODEL_REQUIRED', 'Select both an agent and a model.'),
  unknownAgent: (agent: string) => diagnostic('UNKNOWN_AGENT', `Unknown agent: ${agent}`, { agent }),
  processClosed: (detail: string | null) =>
    detail
      ? diagnostic('PROCESS_CLOSED', `The agent process ended. ${detail}`, { detail })
      : diagnostic('PROCESS_UNDECLARED', 'The agent process ended without declaring.'),
  turnFailed: (detail: string) => diagnostic('TURN_FAILED', `The agent could not finish. ${detail}`, { detail }),
  noDeclaration: () =>
    diagnostic(
      'NO_DECLARATION',
      'The agent stopped without declaring done or a question, even after being asked twice.',
    ),
  workflowMissing: (workflow: string) =>
    diagnostic('WORKFLOW_NOT_FOUND', `Workflow not found: ${workflow}`, { workflow }),
  workflowUnreadable: (workflow: string, detail?: string) =>
    diagnostic(
      'WORKFLOW_UNREADABLE',
      `The workflow definition could not be read: ${workflow}${detail ? ` (${detail})` : ''}`,
      { workflow, detail: detail ?? '' },
    ),
  nextNodeMissing: (node: string) =>
    diagnostic('NEXT_NODE_MISSING', `Node "${node}" was removed from the workflow, so the next node cannot be found.`, {
      node,
    }),
  nodeMissing: (node: string) => diagnostic('NODE_NOT_FOUND', `The workflow has no such node: ${node}`, { node }),
  notAgent: (node: string) => diagnostic('NOT_AGENT_NODE', `Node "${node}" is no longer an agent node.`, { node }),
  sharedUnavailable: (detail: string) =>
    diagnostic('SHARED_UNAVAILABLE', `Could not prepare the workflow's shared folder: ${detail}`, { detail }),
  pluginNodeMissing: (use: string) =>
    diagnostic(
      'PLUGIN_NODE_MISSING',
      `No loaded plugin provides the node ${use}. If you added the plugin, select Reload plugins on the Plugins screen.`,
      { use },
    ),
  pluginSourceMissing: (use: string) =>
    diagnostic(
      'PLUGIN_SOURCE_MISSING',
      `No loaded plugin provides the data source ${use}. If you added the plugin, select Reload plugins on the Plugins screen.`,
      { use },
    ),
  pluginInput: (use: string, errors: Diagnostic[]) =>
    diagnostic('PLUGIN_INPUT', `The input for ${use} does not match its input schema. ${messages(errors)}`, {
      use,
      detail: errors,
    }),
  pluginOutput: (use: string, errors: Diagnostic[]) =>
    diagnostic('PLUGIN_OUTPUT', `The result returned by ${use} does not match its output schema. ${messages(errors)}`, {
      use,
      detail: errors,
    }),
  pluginParams: (use: string, errors: Diagnostic[]) =>
    diagnostic('PLUGIN_PARAMS', `The settings (params) of ${use} do not match their format. ${messages(errors)}`, {
      use,
      detail: errors,
    }),
  pluginItems: (use: string, detail: Diagnostic | Diagnostic[]) =>
    diagnostic(
      'PLUGIN_ITEMS',
      `The list returned by ${use} could not be read. ${Array.isArray(detail) ? messages(detail) : detail.message}`,
      { use, detail },
    ),
  pluginFailed: (use: string, detail?: string) =>
    detail
      ? diagnostic('PLUGIN_ERROR', detail, { use })
      : diagnostic('PLUGIN_FAILED', `${use} failed without a reason.`, { use }),
  pluginState: (use: string, errors: Diagnostic[]) =>
    diagnostic('PLUGIN_STATE', `The polling state returned by ${use} cannot be saved. ${messages(errors)}`, {
      use,
      detail: errors,
    }),
  pluginPollMissing: (use: string) =>
    diagnostic(
      'PLUGIN_POLL_MISSING',
      `${use} has no function that checks for the response (poll), so it cannot keep waiting. If the plugin changed, rerun the node.`,
      { use },
    ),
  pluginPollReply: (use: string) =>
    diagnostic(
      'PLUGIN_POLL_REPLY',
      `The poll of ${use} returned something other than { done: false } or { done: true, result }.`,
      { use },
    ),
  profileNotChosen: (use: string) =>
    diagnostic(
      'PROFILE_REQUIRED',
      `No plugin configuration profile is selected. ${use} needs a plugin configuration profile.`,
      { use },
    ),
  profileMissing: (id: string) =>
    diagnostic('PROFILE_NOT_FOUND', `No saved plugin configuration profile has this ID: ${id}`, { id }),
  profileMismatch: ({ id, name }: ProfileRef, use: string) =>
    diagnostic('PROFILE_MISMATCH', `The selected plugin configuration profile ${id} is not of a type ${use} can use.`, {
      id,
      name,
      use,
    }),
  profileUnreadable: ({ id, name }: ProfileRef) =>
    diagnostic(
      'PROFILE_UNREADABLE',
      `The secrets of plugin configuration profile ${id} could not be decrypted. Edit the plugin configuration profile and enter the values again.`,
      { id, name },
    ),
  profileSecretMissing: ({ id, name }: ProfileRef, keys: string[]) =>
    diagnostic(
      'PROFILE_SECRET_MISSING',
      `Required secrets of plugin configuration profile ${id} are empty: ${keys.join(', ')}. Enter them in the plugin configuration profile.`,
      { id, name, keys },
    ),
  chatClosed: (detail: string | null) =>
    detail
      ? problems.processClosed(detail)
      : diagnostic('CHAT_CLOSED', 'The agent process ended before finishing its reply.'),
  chatInterruptedByExit: () => diagnostic('CHAT_INTERRUPTED_BY_EXIT', 'The app closed before the reply finished.'),
  interruptedByExit: () => diagnostic('INTERRUPTED_BY_EXIT', 'The task paused when the app closed.'),
  interruptedByUser: () => diagnostic('INTERRUPTED_BY_USER', 'The user paused the task.'),
  notJson: (detail: string) => diagnostic('OUTPUT_NOT_JSON', `The result is not JSON: ${detail}`, { detail }),
  listChanged: (workflow: string, trigger: string) =>
    diagnostic('LIST_CHANGED', 'The list source or task mode changed for ' + workflow + '/' + trigger + '.', {
      workflow,
      trigger,
    }),
  itemInput: (id: string, errors: Diagnostic[]) =>
    diagnostic(
      'ITEM_INPUT',
      `The input made from the data of item "${id}" does not match the workflow input schema. Fix the data. ${messages(errors)}`,
      { id, detail: errors },
    ),
};
