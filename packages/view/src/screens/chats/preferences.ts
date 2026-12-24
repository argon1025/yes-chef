import { isRecord } from '../../json';

const LAST_MODEL = 'yes-chef.assistant.last-model';
const effortKey = (agent: string, model: string) => 'yes-chef.assistant.effort.' + JSON.stringify([agent, model]);

export function lastEffort(agent: string, model: string) {
  try {
    return localStorage.getItem(effortKey(agent, model)) ?? '';
  } catch {
    return '';
  }
}

export function rememberEffort(agent: string, model: string, effort: string) {
  try {
    const key = effortKey(agent, model);
    if (effort) localStorage.setItem(key, effort);
    else localStorage.removeItem(key);
  } catch {
    // Chat settings still work when local storage is disabled.
  }
}

export function lastSelection() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(LAST_MODEL) ?? 'null');
    if (isRecord(saved) && typeof saved.agent === 'string' && typeof saved.model === 'string') {
      const { agent, model } = saved;
      return { agent, model, effort: lastEffort(agent, model), permission: '' };
    }
  } catch {
    // A malformed or unavailable browser cache should not block a new chat.
  }
}

export function rememberModel(agent: string, model: string) {
  try {
    localStorage.setItem(LAST_MODEL, JSON.stringify({ agent, model }));
  } catch {
    // Keep the selection in this conversation when storage is disabled.
  }
}
