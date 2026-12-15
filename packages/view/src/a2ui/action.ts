/** Converts a button press in an A2UI surface into the message sent to the agent's session. */
import type { ActionPayload } from '@a2ui/web_core';
import type { MessageRequest } from '@yes-chef/core/api';

type ActionInput = Pick<ActionPayload, 'surfaceId' | 'sourceComponentId' | 'name' | 'context'>;

export function actionMessage({ name, surfaceId, sourceComponentId, context }: ActionInput, timestamp: string): string {
  return JSON.stringify({ version: '1.0', action: { name, surfaceId, sourceComponentId, timestamp, context } });
}

function valueText(value: unknown): string {
  if (Array.isArray(value)) return value.map(valueText).join(', ');
  if (typeof value === 'object' && value !== null) return JSON.stringify(value);
  return String(value);
}

/**
 * A short text to display instead of the conversation. If the agent has a `userMessage`, use that. otherwise, use
 * the button's name (or the action name if unknown).
 */
export function actionDisplay(
  action: Pick<ActionPayload, 'name' | 'context' | 'userMessage'>,
  label: string | undefined,
): string {
  const message = action.userMessage?.trim();
  if (message) return message;
  const values = Object.entries(action.context)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}: ${valueText(value)}`);
  return [label?.trim() || action.name, ...values].join(' · ');
}

/** Create a request to pass a single action to `useSendMessage`. */
export function actionRequest(action: ActionPayload, label: string | undefined): MessageRequest {
  return { text: actionMessage(action, action.timestamp), display: actionDisplay(action, label) };
}
