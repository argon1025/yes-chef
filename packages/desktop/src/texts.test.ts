import { describe, expect, it } from 'vitest';
import { languageFromConfig, textsFor } from './texts.js';

describe('textsFor', () => {
  it('selects between Korean and English menu text based on language setting', () => {
    expect(textsFor('ko').close.quit).toBe('종료');
    expect(textsFor('en').close.quit).toBe('Quit');
    expect(textsFor('ko').menu.edit).toBe('편집');
    expect(textsFor('en').menu.edit).toBe('Edit');
  });

  it('shares the same menu item between both language menus', () => {
    expect(Object.keys(textsFor('en').menu).sort()).toEqual(
      Object.keys(textsFor('ko').menu).sort(),
    );
  });

  it('includes the number of nodes to stop in the exit confirmation, using singular in English for one', () => {
    expect(textsFor('ko').close.message(3)).toContain('3');
    expect(textsFor('en').close.message(1)).toBe(
      '1 node in progress will be interrupted.',
    );
    expect(textsFor('en').close.message(2)).toBe(
      '2 nodes in progress will be interrupted.',
    );
  });

  it('explains that the session can be resumed and continued after restart', () => {
    expect(textsFor('ko').close.detail).toContain('재개');
    expect(textsFor('en').close.detail).toContain('Resume');
  });
});

describe('languageFromConfig', () => {
  it('if the config language is en, it is English', () => {
    expect(languageFromConfig('{"language":"en"}')).toBe('en');
  });

  it('defaults to Korean if file is missing, unreadable, or unknown language', () => {
    expect(languageFromConfig(null)).toBe('ko');
    expect(languageFromConfig('{')).toBe('ko');
    expect(languageFromConfig('null')).toBe('ko');
    expect(languageFromConfig('{"language":"xx"}')).toBe('ko');
  });
});
