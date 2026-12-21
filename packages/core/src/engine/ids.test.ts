import { describe, expect, it } from 'vitest';
import { ID_PATTERN } from '@yes-chef/workflow';
import { randomId } from './ids.js';

describe('randomId', () => {
  it('generates {type} and base36 characters: 12 for node execution, 8 for others', () => {
    for (let index = 0; index < 200; index += 1) {
      expect(randomId('task')).toMatch(/^task_[0-9a-z]{8}$/);
      expect(randomId('run')).toMatch(/^run_[0-9a-z]{12}$/);
      expect(randomId('workflow')).toMatch(/^workflow_[0-9a-z]{8}$/);
      expect(randomId('profile')).toMatch(/^profile_[0-9a-z]{8}$/);
      expect(randomId('chat')).toMatch(/^chat_[0-9a-z]{8}$/);
    }
  });

  it('generated ID follows workflow node ID rules and can be used as a folder name', () => {
    for (const kind of [
      'task',
      'run',
      'workflow',
      'profile',
      'chat',
    ] as const) {
      expect(randomId(kind)).toMatch(ID_PATTERN);
    }
  });

  it('changes each time it is called', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => randomId('run')));
    expect(ids.size).toBe(1000);
  });
});
