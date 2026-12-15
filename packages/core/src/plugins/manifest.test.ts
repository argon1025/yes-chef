import { describe, expect, it } from 'vitest';
import { checkApiVersion, parseManifest } from './manifest.js';

/** Parse a valid fixture and return its manifest. */
function manifestOf(json: unknown) {
  const result = parseManifest(JSON.stringify(json));
  if ('error' in result) throw new Error(result.error);
  return result.manifest;
}

describe('parseManifest', () => {
  it('reads standard fields and yesChef fields', () => {
    expect(
      manifestOf({
        name: 'yes-chef-plugin-telegram',
        version: '1.2.0',
        description: 'Telegram',
        author: 'Alex Hong <hong@example.com>',
        homepage: 'https://example.com',
        license: 'MIT',
        main: 'dist/index.js',
        yesChef: {
          apiVersion: 1,
          name: '%plugin.name%',
          description: 'Sends via a bot',
          icon: 'icon.svg',
        },
      }),
    ).toEqual({
      meta: {
        name: '%plugin.name%',
        description: 'Sends via a bot',
        version: '1.2.0',
        author: 'Alex Hong <hong@example.com>',
        homepage: 'https://example.com',
        license: 'MIT',
      },
      icon: 'icon.svg',
      main: 'dist/index.js',
      apiVersion: 1,
    });
  });

  it('uses standard description if yesChef.description is missing', () => {
    expect(manifestOf({ description: 'Description' }).meta.description).toBe(
      'Description',
    );
  });

  it('uses name if author is an object', () => {
    expect(
      manifestOf({ author: { name: 'Alex Hong', email: 'hong@example.com' } })
        .meta.author,
    ).toBe('Alex Hong');
  });

  it('defaults to index.js if main is missing', () => {
    expect(manifestOf({}).main).toBe('index.js');
  });

  it('treats malformed fields as absent', () => {
    expect(
      manifestOf({
        version: 1,
        author: ['Alex Hong'],
        homepage: {},
        license: null,
        main: 3,
        yesChef: { name: '', description: 5 },
      }),
    ).toEqual({ meta: {}, main: 'index.js' });
  });

  it('reads BOM added by Windows editor', () => {
    const result = parseManifest(
      `\uFEFF${JSON.stringify({ version: '1.0.0' })}`,
    );

    expect(result).toEqual({
      manifest: { meta: { version: '1.0.0' }, main: 'index.js' },
    });
  });

  it('returns error if not JSON', () => {
    expect(parseManifest('{ "name": ')).toEqual({
      error: expect.stringContaining('Invalid JSON in package.json'),
    });
  });

  it('returns error if top-level is not an object', () => {
    expect(parseManifest('[]')).toEqual({
      error: 'The root of package.json must be an object.',
    });
  });

  it('rejects translation objects and suggests %key% references to a message file', () => {
    const result = parseManifest(
      JSON.stringify({
        yesChef: {
          apiVersion: 1,
          name: { ko: 'Telegram', en: 'Telegram' },
          description: { ko: 'Bot', en: 'Bot' },
        },
      }),
    );

    expect(result).toEqual({
      error: expect.stringContaining(
        'Use strings for yesChef.name, yesChef.description in package.json.',
      ),
    });
    if (!('error' in result)) return;
    expect(result.error).toContain('"%key%"');
    expect(result.error).toContain('package.nls.json');
  });

  it('rejects an object in the top-level description field', () => {
    expect(
      parseManifest(JSON.stringify({ description: { en: 'Bot' } })),
    ).toEqual({
      error: expect.stringContaining(
        'Use strings for description in package.json.',
      ),
    });
  });
});

describe('checkApiVersion', () => {
  it('returns null for the supported plugin API version', () => {
    expect(checkApiVersion(1)).toBeNull();
  });

  it('reports the supported version if apiVersion is missing', () => {
    expect(checkApiVersion(undefined)).toBe(
      'Missing yesChef.apiVersion in package.json. This app supports API version 1.',
    );
  });

  it.each([2, '1', 0])(
    'reports the supported version when rejecting %j',
    (version) => {
      expect(checkApiVersion(version)).toBe(
        `Unsupported plugin API version ${JSON.stringify(version)}. This app supports API version 1.`,
      );
    },
  );
});
