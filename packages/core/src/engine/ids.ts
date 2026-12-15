import { randomInt } from 'node:crypto';

export type IdKind = 'task' | 'run' | 'workflow' | 'profile' | 'chat';

// Overlapping run IDs could deliver a declaration to the wrong task, so runs use a longer suffix.
export function randomId(kind: IdKind): string {
  const length = kind === 'run' ? 12 : 8;
  const id = Array.from({ length }, () => randomInt(36).toString(36)).join('');
  return `${kind}_${id}`;
}
