import { describe, expect, it } from 'vitest';
import {
  corePlugin,
  profileInfo,
  profileList,
  telegramPlugin,
} from '../../test/records';
import { groupProfiles, profileSummary, SUMMARY_LIMIT } from './profiles';

describe('groupProfiles', () => {
  it('groups plugin profiles by declared types, ordered by plugin and type', () => {
    const groups = groupProfiles(telegramPlugin(), profileList());

    expect(groups.types).toHaveLength(1);
    expect(groups.types[0]!.type.name).toBe('bot');
    expect(groups.types[0]!.profiles.map((profile) => profile.id)).toEqual([
      'p-1',
      'p-2',
    ]);
    expect(groups.unknown).toEqual([]);
  });

  it('keeps empty list for types with no saved plugin profiles', () => {
    const groups = groupProfiles(telegramPlugin(), []);

    expect(groups.types).toEqual([
      { type: telegramPlugin().profiles[0], profiles: [] },
    ]);
  });

  it('separately collects plugin profiles for types no longer declared by plugins', () => {
    const old = profileInfo({
      id: 'p-old',
      type: 'webhook',
      name: 'Old webhook',
    });

    const groups = groupProfiles(telegramPlugin(), [...profileList(), old]);

    expect(groups.unknown).toEqual([old]);
  });

  it('returns empty type list and unknown type for plugin settings', () => {
    const stray = profileInfo({ id: 'p-9', plugin: 'chef-core', type: 'x' });

    const groups = groupProfiles(corePlugin(), [...profileList(), stray]);

    expect(groups).toEqual({ types: [], unknown: [stray] });
  });
});

describe('profileSummary', () => {
  it('keeps name and value visible except secret field shows only name', () => {
    expect(profileSummary(profileInfo())).toEqual([
      {
        key: 'apiUrl',
        secret: false,
        value: 'https://api.telegram.org',
        full: 'https://api.telegram.org',
      },
      { key: 'botToken', secret: true },
    ]);
  });

  it('formats non-text value as JSON', () => {
    const profile = profileInfo({
      values: { retries: 3, verbose: true, tags: ['a', 'b'], none: null },
      secrets: [],
    });

    expect(
      profileSummary(profile).map((part) => !part.secret && part.value),
    ).toEqual(['3', 'true', '["a","b"]', 'null']);
  });

  it(`truncates long value to ${SUMMARY_LIMIT} characters with ellipsis and stores full value separately`, () => {
    const long = 'x'.repeat(SUMMARY_LIMIT + 10);
    const [part] = profileSummary(
      profileInfo({ values: { url: long }, secrets: [] }),
    );

    expect(part).toEqual({
      key: 'url',
      secret: false,
      value: `${'x'.repeat(SUMMARY_LIMIT - 1)}…`,
      full: long,
    });
  });

  it('keeps value unchanged if exactly at length limit', () => {
    const exact = 'y'.repeat(SUMMARY_LIMIT);
    const [part] = profileSummary(
      profileInfo({ values: { url: exact }, secrets: [] }),
    );

    expect(part).toMatchObject({ value: exact });
  });

  it('hides value even when provided for secret field name', () => {
    const profile = profileInfo({
      values: { botToken: 'leaked', apiUrl: 'https://a' },
      secrets: ['botToken'],
    });

    expect(profileSummary(profile)).toEqual([
      { key: 'botToken', secret: true },
      { key: 'apiUrl', secret: false, value: 'https://a', full: 'https://a' },
    ]);
  });

  it('hides value for property with secret format: password', () => {
    const plugin = telegramPlugin();
    const profile = profileInfo({
      values: { botToken: 'leaked' },
      secrets: [],
    });

    expect(profileSummary(profile, plugin.profiles[0]!.schema)).toEqual([
      { key: 'botToken', secret: true },
    ]);
  });

  it('returns empty list when neither value nor secret exists', () => {
    expect(profileSummary(profileInfo({ values: {}, secrets: [] }))).toEqual(
      [],
    );
  });
});
