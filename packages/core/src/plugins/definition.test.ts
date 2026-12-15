import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '../languages.js';
import { readDefinition } from './definition.js';

const execute = async () => {};
const items = async () => [];

/** Definition aligned with the contract. Slight variations are applied per test. */
const valid = () => ({
  profiles: {
    bot: {
      name: '%profile.bot.name%',
      schema: {
        type: 'object',
        properties: {
          botToken: { type: 'string', format: 'password' },
          server: { type: 'string' },
        },
      },
    },
  },
  nodes: {
    'send-message': {
      name: 'Send a message',
      description: 'Send text to a chat',
      profile: 'bot',
      input: { type: 'object', properties: { text: { type: 'string' } } },
      output: { type: 'object', properties: { id: { type: 'number' } } },
      execute,
    },
  },
  sources: {
    'new-messages': {
      name: 'New messages',
      profile: 'bot',
      params: { type: 'object', properties: { chat: { type: 'string' } } },
      output: { type: 'object' },
      items,
    },
  },
});

/** The reason for a definition that must be returned to the caller. */
function errorOf(value: unknown): string {
  const result = readDefinition(value);
  if (!('error' in result))
    throw new Error('Unexpectedly accepted the definition');
  return result.error;
}

describe('readDefinition: accepts definition', () => {
  it('returns definition unchanged', () => {
    const definition = valid();

    const result = readDefinition(definition);

    expect(result).toEqual({ definition });
    if ('error' in result) return;
    expect(result.definition.nodes['send-message']).toBe(
      definition.nodes['send-message'],
    );
  });

  it('fills missing bundle with empty object', () => {
    expect(readDefinition({})).toEqual({
      definition: { profiles: {}, nodes: {}, sources: {} },
    });
  });

  it('accepts node and data source with no inputs, outputs, or settings', () => {
    const definition = {
      nodes: { ping: { name: 'Ping', execute } },
      sources: { all: { name: 'All', items } },
    };

    expect(readDefinition(definition)).toEqual({
      definition: { profiles: {}, ...definition },
    });
  });

  it('accepts execution function defined as a class method', () => {
    class Node {
      name = 'Node';
      execute() {}
    }

    expect('error' in readDefinition({ nodes: { a: new Node() } })).toBe(false);
  });
});

describe('readDefinition: shape', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['function', () => ({})],
    ['array', []],
    ['text', 'nodes'],
  ])('explains why %s is an invalid default export', (_, value) => {
    expect(errorOf(value)).toMatch('The default export must be an object');
  });

  it.each(['profiles', 'nodes', 'sources'])(
    'reports an error if %s is not an object',
    (key) => {
      expect(errorOf({ ...valid(), [key]: [] })).toMatch(
        `${key} must be an object`,
      );
    },
  );

  it('includes the invalid identifier in the error message', () => {
    const error = errorOf({
      nodes: { 'send message': { name: 'Send', execute } },
    });

    expect(error).toMatch('Node name "send message"');
  });

  it('returns error if definition is not an object', () => {
    expect(errorOf({ sources: { list: items } })).toMatch(
      'The definition of Data source "list" must be an object',
    );
  });

  it('keeps all invalid fields', () => {
    const error = errorOf({
      nodes: { a: { name: '', execute }, b: { name: 'B' } },
    });

    expect(error).toMatch('Node "a" must have a nonempty name');
    expect(error).toMatch('Node "b".execute');
  });
});

describe('reads definition: node', () => {
  const withNode = (node: Record<string, unknown>) => {
    const definition = valid();
    return {
      ...definition,
      nodes: {
        'send-message': { ...definition.nodes['send-message'], ...node },
      },
    };
  };

  it.each([
    ['None', undefined],
    ['empty string', ''],
    ['whitespace', '  '],
    ['number', 3],
    ['array', ['Send']],
  ])('returns error if name is %s', (_, name) => {
    expect(errorOf(withNode({ name }))).toBe(
      'Node "send-message" must have a nonempty name string.',
    );
  });

  it('returns error if description is not a string', () => {
    expect(errorOf(withNode({ description: 3 }))).toBe(
      'Node "send-message" must have a string description.',
    );
  });

  it.each([
    ['localized text', { ko: 'Send a message', en: 'Send message' }],
    ['text for one language only', { ko: 'Send a message' }],
  ])(
    'returns error if name and description are %s object with keys and file paths',
    (_, text) => {
      const error = errorOf(withNode({ name: text, description: text }));

      expect(error).toMatch(
        'Node "send-message" must have a nonempty name string. To localize a string',
      );
      expect(error).toMatch(
        'Node "send-message" must have a string description. To localize a string',
      );
      expect(error).toContain('"%key%"');
      expect(error).toContain(
        `package.nls.json and package.nls.{${LANGUAGES.join('|')}}.json`,
      );
    },
  );

  it('keeps the %key% in schema title and description as is', () => {
    const input = {
      type: 'object',
      title: '%node.send-message.input.title%',
      properties: {
        text: { type: 'string', description: '%node.send-message.text%' },
      },
    };

    expect(readDefinition(withNode({ input }))).toMatchObject({
      definition: { nodes: { 'send-message': { input } } },
    });
  });

  it('returns error if execute is not a function', () => {
    expect(errorOf(withNode({ execute: 'run' }))).toMatch(
      'Node "send-message".execute must be a function',
    );
  });

  it('receives poll and confirmation interval for polling nodes', () => {
    const poll = () => ({ done: false });
    for (const pollIntervalSeconds of [undefined, 1, 2.5, 600]) {
      expect(
        readDefinition(withNode({ poll, pollIntervalSeconds })),
      ).toMatchObject({
        definition: { nodes: { 'send-message': { poll } } },
      });
    }
  });

  it('returns error if poll is not a function', () => {
    expect(errorOf(withNode({ poll: { done: true } }))).toMatch(
      'Node "send-message".poll must be a function',
    );
  });

  it.each([0, 0.5, -1, Number.NaN, Number.POSITIVE_INFINITY, '5', null])(
    'returns error if pollIntervalSeconds is not a number greater than or equal to 1 (%s)',
    (pollIntervalSeconds) => {
      expect(
        errorOf(
          withNode({ poll: () => ({ done: false }), pollIntervalSeconds }),
        ),
      ).toMatch(
        `Node "send-message".pollIntervalSeconds must be a number of at least 1, received ${String(pollIntervalSeconds)}`,
      );
    },
  );

  it('returns error if input does not conform to the correct JSON Schema', () => {
    expect(errorOf(withNode({ input: { type: 'objekt' } }))).toMatch(
      'Invalid JSON Schema for Node "send-message".input',
    );
  });

  it('returns error if input top-level is not an object', () => {
    expect(errorOf(withNode({ input: { type: 'string' } }))).toMatch(
      'The root of Node "send-message".input must have type: "object"',
    );
  });

  it('returns error if output does not conform to the correct JSON Schema', () => {
    expect(errorOf(withNode({ output: 'number' }))).toMatch(
      'Invalid JSON Schema for Node "send-message".output',
    );
  });

  it('allows output top-level to not be an object', () => {
    const result = readDefinition(withNode({ output: { type: 'string' } }));

    expect('error' in result).toBe(false);
  });

  it('returns error if an invalid profile is specified', () => {
    expect(errorOf(withNode({ profile: 'server' }))).toMatch(
      'Node "send-message" refers to an unknown profile type: server',
    );
  });

  it('returns error if profile name is a default object property but not in profiles', () => {
    expect(errorOf(withNode({ profile: 'toString' }))).toMatch(
      'unknown profile type: toString',
    );
  });
});

describe('reads definition: data source', () => {
  const withSource = (source: Record<string, unknown>) => {
    const definition = valid();
    return {
      ...definition,
      sources: {
        'new-messages': {
          ...definition.sources['new-messages'],
          ...source,
        },
      },
    };
  };

  it('returns error if name is missing', () => {
    expect(errorOf(withSource({ name: undefined }))).toMatch(
      'Data source "new-messages" must have a nonempty name',
    );
  });

  it('returns error if items is not a function', () => {
    expect(errorOf(withSource({ items: [] }))).toMatch(
      'Data source "new-messages".items must be a function',
    );
  });

  it('returns error if params do not conform to valid JSON Schema', () => {
    expect(errorOf(withSource({ params: { required: 'chat' } }))).toMatch(
      'Invalid JSON Schema for Data source "new-messages".params',
    );
  });

  it('returns error if params top level is not an object', () => {
    expect(errorOf(withSource({ params: { type: 'array' } }))).toMatch(
      'The root of Data source "new-messages".params must have type: "object"',
    );
  });

  it('returns error if output does not conform to valid JSON Schema', () => {
    expect(errorOf(withSource({ output: { type: 1 } }))).toMatch(
      'Invalid JSON Schema for Data source "new-messages".output',
    );
  });

  it('returns error if profile is not defined in profiles', () => {
    expect(errorOf(withSource({ profile: 'server' }))).toMatch(
      'Data source "new-messages" refers to an unknown profile type: server',
    );
  });
});

describe('reads plugin profile type', () => {
  const withProfile = (profile: Record<string, unknown>) => {
    const definition = valid();
    return {
      ...definition,
      profiles: { bot: { ...definition.profiles.bot, ...profile } },
    };
  };

  it('returns error if name is missing', () => {
    expect(errorOf(withProfile({ name: undefined }))).toMatch(
      'Profile type "bot" must have a nonempty name',
    );
  });

  it('returns error if name is provided as an object with %key% instruction', () => {
    expect(errorOf(withProfile({ name: { en: 'Bot' } }))).toMatch(
      /Profile type "bot" must have a nonempty name string\. .*"%key%"/,
    );
  });

  it('returns error if schema is missing', () => {
    expect(errorOf(withProfile({ schema: undefined }))).toMatch(
      'Invalid JSON Schema for Profile type "bot".schema',
    );
  });

  it('returns error if schema top level is not an object', () => {
    expect(errorOf(withProfile({ schema: { type: 'string' } }))).toMatch(
      'The root of Profile type "bot".schema must have type: "object"',
    );
  });

  it('returns error if password property is not of type text', () => {
    const schema = {
      type: 'object',
      properties: { pin: { type: 'number', format: 'password' } },
    };

    expect(errorOf(withProfile({ schema }))).toMatch(
      'Profile type "bot" property pin with format: "password" must have type: "string".',
    );
  });
});

it('returns profile-specific instructions and buttons only and requires execution function and result message', () => {
  const {
    profiles: { bot },
  } = valid();
  const action = {
    kind: 'button',
    text: 'Button',
    success: 'Success',
    failure: 'Failed',
    execute,
  };
  const read = (patch: object) =>
    readDefinition({
      profiles: { bot: { ...bot, details: { example: patch } } },
    });
  expect(read({ kind: 'input', text: 'x' })).toHaveProperty('error');
  expect(read({ ...action, execute: true })).toHaveProperty('error');
  expect(read({ ...action, success: ' ' })).toHaveProperty('error');
  expect(read({ ...action, failure: undefined })).toHaveProperty('error');
  expect(read(action)).toHaveProperty('definition');
  expect(read({ kind: 'label', text: 'Help' })).toHaveProperty('definition');
});
