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
      {
        code: 'value-type',
        message: '/token must be string',
        params: { path: ['token'], types: ['string'] },
      },
    ]);
    expect(validateValue(schema, {})).toEqual([
      {
        code: 'value-required',
        message: "(root) must have required property 'token'",
        params: { path: ['token'] },
      },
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
      expect(JSON.stringify(problem)).not.toContain(token);
      expect(problem.message.startsWith('/token ')).toBe(true);
    }
  });

  it('keeps the property name and reason unchanged for secret field issues', () => {
    const problems = validateValue(
      { properties: { token: { type: 'string' }, port: { type: 'integer' } } },
      { token: 2, port: 'x' },
    );
    expect(problems).toHaveLength(2);
    expect(maskSecretProblems(problems, ['token'])).toEqual(problems);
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
    expect(problems[0]?.params?.path).toEqual(['token', token]);
    const masked = maskSecretProblems(problems, ['token']);
    expect(masked).toHaveLength(1);
    expect(JSON.stringify(masked)).not.toContain(token);
    expect(masked[0]).toMatchObject({
      code: 'profile-secret-invalid',
      params: { path: ['token'] },
    });
  });

  it('masks nested issues once per secret without affecting similarly named fields', () => {
    const nested = { type: 'object', additionalProperties: { type: 'string' } };
    const problems = validateValue(
      { properties: { token: nested, tokenizer: nested } },
      { token: { a: 1, b: 1 }, tokenizer: { x: 1 } },
    );
    expect(problems).toHaveLength(3);
    const masked = maskSecretProblems(problems, ['token']);
    expect(masked).toHaveLength(2);
    expect(masked[0]?.params).toEqual({ path: ['token'] });
    expect(masked[1]).toEqual(problems[2]);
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
    expect(masked[0]).toMatchObject({
      code: 'profile-secret-invalid',
      message: '/a~1b~0c Invalid secret payload',
      params: { path: ['a/b~c'] },
    });
    expect(JSON.stringify(masked)).not.toContain(token);
  });

  it('keeps top-level issues unchanged', () => {
    const problems = validateValue({ type: 'object', required: ['token'] }, {});
    expect(maskSecretProblems(problems, ['token'])).toEqual(problems);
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
