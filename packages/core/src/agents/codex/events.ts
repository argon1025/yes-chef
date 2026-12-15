import { isObject, type Fields } from '../../json.js';
import type { AgentEvent, SubagentStatus } from '../adapter.js';

type Emit = (event: AgentEvent) => void;

// The body should be delivered only once as a completed item to fully parse the A2UI block.
export function itemEvent(item: Fields, completed: boolean, emit: Emit) {
  const tool = (name: string, input: unknown, startsSubagent = false) =>
    emit({ type: 'tool', name, input, startsSubagent });
  if (completed) {
    if (item.type === 'agentMessage' && typeof item.text === 'string') emit({ type: 'text', text: item.text });
    if (item.type === 'collabAgentToolCall' && isObject(item.agentsStates)) {
      for (const [id, state] of Object.entries(item.agentsStates)) {
        if (!isObject(state)) continue;
        const status = agentStatus(state.status);
        if (!status) continue;
        emit({
          type: 'subagent',
          agent: {
            id,
            parentId: null,
            status,
            title: typeof item.prompt === 'string' ? item.prompt : 'Codex',
            kind: null,
            model: typeof item.model === 'string' ? item.model : null,
            tokens: null,
            toolUses: null,
            durationMs: null,
          },
        });
      }
    }
    return;
  }
  switch (item.type) {
    case 'commandExecution':
      return tool('commandExecution', { command: item.command, cwd: item.cwd });
    case 'fileChange':
      return tool('fileChange', { changes: item.changes });
    case 'mcpToolCall':
      return tool(`${item.server}.${item.tool}`, item.arguments);
    case 'dynamicToolCall':
      return tool(String(item.tool), item.arguments);
    case 'webSearch':
      return tool('webSearch', { query: item.query });
    case 'imageView':
      return tool('imageView', { path: item.path });
    case 'collabAgentToolCall':
      return tool(String(item.tool), { prompt: item.prompt, model: item.model }, item.tool === 'spawnAgent');
  }
}

function agentStatus(status: unknown): SubagentStatus | undefined {
  switch (status) {
    case 'running':
    case 'pendingInit':
      return 'running';
    case 'completed':
      return 'done';
    case 'interrupted':
    case 'shutdown':
      return 'stopped';
    case 'errored':
    case 'notFound':
      return 'failed';
  }
}
