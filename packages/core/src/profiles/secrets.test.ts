import { describe, expect, it } from 'vitest';
import { validateValue } from '../json-schema.js';
import {
  maskSecretProblems,
  missingSecrets,
  requiredSecretKeys,
  secretKeys,
  withoutRequiredSecrets,
} from './secrets.js';

describe('secretKeys', () => {
  it('selects format password from top-level properties in order of appearance', () => {
    expect(
      secretKeys({
        type: 'object',
        properties: {
          host: { type: 'string' },
          token: { type: 'string', format: 'password' },
          port: { type: 'integer' },
          secret: { type: 'string', format: 'password' },
        },
      }),
    ).toEqual(['token', 'secret']);
  });

  it('does not select password property from nested objects', () => {
    expect(
      secretKeys({
        type: 'object',
        properties: {
          auth: {
            type: 'object',
            properties: { token: { type: 'string', format: 'password' } },
          },
        },
      }),
    ).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['missing properties', { type: 'object' }],
    ['non-object properties', { properties: ['token'] }],
    ['boolean property schema', { properties: { a: true, b: false } }],
    ['null property schema', { properties: { a: null } }],
    ['other format', { properties: { a: { format: 'email' } } }],
  ])('%s is an empty list', (_, schema) => {
    expect(secretKeys(schema)).toEqual([]);
  });
});

describe('validates value with password format', () => {
  const schema = {
    type: 'object',
    properties: { token: { type: 'string', format: 'password' } },
    required: ['token'],
  };

  it('returns any text without throwing errors for unknown formats', () => {
    expect(validateValue(schema, { token: 'Sample text 123 !@#' })).toEqual([]);
    expect(validateValue(schema, { token: '' })).toEqual([]);
  });

  it('keeps external rules unchanged', () => {
    expect(validateValue(schema, { token: 1 })).toEqual([
      '/token must be string',
    ]);
    expect(validateValue(schema, {})).toEqual([
      "(root) must have required property 'token'",
    ]);
  });
});

describe('maskSecretProblems', () => {
  const token = 's3cr3t-value';

  it.each<[string, Record<string, unknown>]>([
    ['enum', { type: 'string', format: 'password', enum: ['a', 'b'] }],
    ['const', { type: 'string', format: 'password', const: 'a' }],
    ['pattern', { type: 'string', format: 'password', pattern: '^x' }],
    ['maxLength', { type: 'string', format: 'password', maxLength: 2 }],
    ['type', { type: 'integer', format: 'password' }],
    ['not', { format: 'password', not: { type: 'string' } }],
    ['oneOf', { format: 'password', oneOf: [{ const: 'a' }, { const: 'b' }] }],
  ])("does not inject value into Ajv's %s error", (_, property) => {
    const problems = validateValue(
      { type: 'object', properties: { token: property } },
      { token },
    );
    expect(problems.length).toBeGreaterThan(0);
    const masked = maskSecretProblems(problems, ['token']);
    for (const problem of masked) {
      expect(problem).not.toContain(token);
      expect(problem.startsWith('/token ')).toBe(true);
    }
  });

  it('keeps the property name and reason unchanged for secret field issues', () => {
    expect(
      maskSecretProblems(
        ['/token must be string', '/port must be integer'],
        ['token'],
      ),
    ).toEqual(['/token must be string', '/port must be integer']);
  });

  it('removes internal location and keeps only the property name', () => {
    const problems = validateValue(
      {
        type: 'object',
        properties: {
          token: {
            format: 'password',
            type: 'object',
            additionalProperties: { type: 'string' },
          },
        },
      },
      { token: { [token]: 1 } },
    );
    expect(problems).toEqual([`/token/${token} must be string`]);
    const masked = maskSecretProblems(problems, ['token']);
    expect(masked).toHaveLength(1);
    expect(masked[0]).not.toContain(token);
    expect(masked[0]?.startsWith('/token ')).toBe(true);
  });

  it('keeps only one issue for multiple same problems in secret field', () => {
    const masked = maskSecretProblems(
      ['/token/a must be string', '/token/b must be string'],
      ['token'],
    );
    expect(masked).toHaveLength(1);
  });

  it('leaves other similar properties untouched', () => {
    expect(
      maskSecretProblems(['/tokenizer/x must be string'], ['token']),
    ).toEqual(['/tokenizer/x must be string']);
  });

  it('recognizes property names changed via JSON pointer (~, /)', () => {
    const problems = validateValue(
      {
        type: 'object',
        properties: {
          'a/b~c': { type: 'object', format: 'password', required: ['x'] },
          'a/b~c-2': {
            type: 'object',
            format: 'password',
            additionalProperties: { type: 'string' },
          },
        },
      },
      { 'a/b~c': {}, 'a/b~c-2': { [token]: 1 } },
    );
    const masked = maskSecretProblems(problems, ['a/b~c', 'a/b~c-2']);
    expect(masked).toContain("/a~1b~0c must have required property 'x'");
    expect(masked.join('\n')).not.toContain(token);
  });

  it('keeps top-level issues unchanged', () => {
    expect(
      maskSecretProblems(
        ["(root) must have required property 'token'"],
        ['token'],
      ),
    ).toEqual(["(root) must have required property 'token'"]);
  });
});

const BOT = {
  type: 'object',
  properties: {
    server: { type: 'string' },
    token: { type: 'string', format: 'password' },
    webhook: { type: 'string', format: 'password' },
  },
  required: ['server', 'token'],
};

describe('validates required secret fields', () => {
  it('keeps only the secret field marked as required', () => {
    expect(requiredSecretKeys(BOT)).toEqual(['token']);
    expect(requiredSecretKeys({ ...BOT, required: undefined })).toEqual([]);
  });

  it('returns empty secret for required secret not in stored secret name', () => {
    expect(missingSecrets(BOT, [])).toEqual(['token']);
    expect(missingSecrets(BOT, ['webhook'])).toEqual(['token']);
    expect(missingSecrets(BOT, ['token'])).toEqual([]);
  });

  it('keeps schema validation without secrets, only removing secret required fields', () => {
    const relaxed = withoutRequiredSecrets(BOT);
    expect(relaxed.required).toEqual(['server']);
    expect(relaxed.properties).toBe(BOT.properties);
    expect(validateValue(relaxed, { server: 'a' })).toEqual([]);
    expect(validateValue(relaxed, {})).not.toEqual([]);
    expect(BOT.required).toEqual(['server', 'token']);
  });

  it('keeps schema unchanged when required is absent', () => {
    const schema = { type: 'object', properties: {} };
    expect(withoutRequiredSecrets(schema)).toBe(schema);
  });
});
