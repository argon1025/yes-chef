import type { JsonSchema } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { missingSecrets, requiredSecrets } from './secrets';

const schema: JsonSchema = {
  type: 'object',
  properties: {
    botToken: { type: 'string', format: 'password' },
    webhook: { type: 'string', format: 'password' },
    apiUrl: { type: 'string' },
    nested: {
      type: 'object',
      properties: { key: { type: 'string', format: 'password' } },
    },
  },
  required: ['botToken', 'apiUrl', 'nested'],
};

describe('requiredSecrets', () => {
  it('returns only top-level required and secret properties', () => {
    expect(requiredSecrets(schema)).toEqual(['botToken']);
  });

  it('returns empty list if schema or property is missing', () => {
    expect(requiredSecrets(undefined)).toEqual([]);
    expect(requiredSecrets({ type: 'object' })).toEqual([]);
  });

  it('returns empty list if required is missing', () => {
    expect(
      requiredSecrets({
        properties: { token: { type: 'string', format: 'password' } },
      }),
    ).toEqual([]);
  });
});

describe('missingSecrets', () => {
  it('returns required secrets excluding stored secret names', () => {
    expect(missingSecrets(schema, [])).toEqual(['botToken']);
    expect(missingSecrets(schema, ['botToken'])).toEqual([]);
    expect(missingSecrets(schema, ['webhook'])).toEqual(['botToken']);
  });
});
