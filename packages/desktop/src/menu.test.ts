import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it } from 'vitest';
import { menuTemplate, type MenuOptions } from './menu.js';
import { textsFor } from './texts.js';

function options(overrides: Partial<MenuOptions> = {}): MenuOptions {
  return {
    platform: 'darwin',
    dev: false,
    texts: textsFor('ko').menu,
    appName: 'Yes Chef',
    ...overrides,
  };
}

/** Expands all items in the menu */
function items(
  template: MenuItemConstructorOptions[],
): MenuItemConstructorOptions[] {
  return template.flatMap((item) => [
    item,
    ...(Array.isArray(item.submenu) ? items(item.submenu) : []),
  ]);
}

const roles = (template: MenuItemConstructorOptions[]) =>
  items(template).flatMap((item) => (item.role ? [item.role] : []));

describe('menuTemplate', () => {
  it.each(['darwin', 'win32'] as const)(
    'supports undo, redo, cut, copy, paste, and select all on %s',
    (platform) => {
      expect(roles(menuTemplate(options({ platform })))).toEqual(
        expect.arrayContaining([
          'undo',
          'redo',
          'cut',
          'copy',
          'paste',
          'selectAll',
        ]),
      );
    },
  );

  it('keeps developer tools and refresh available only in development', () => {
    const devOnly = ['reload', 'forceReload', 'toggleDevTools'];
    for (const platform of ['darwin', 'win32'] as const) {
      expect(roles(menuTemplate(options({ platform, dev: true })))).toEqual(
        expect.arrayContaining(devOnly),
      );
      const shipped = roles(menuTemplate(options({ platform })));
      for (const role of devOnly) expect(shipped).not.toContain(role);
    }
  });

  it('shows app menu at the front on macOS with exit option there', () => {
    const [first] = menuTemplate(options());
    expect(first!.label).toBe('Yes Chef');
    expect(roles([first!])).toEqual(
      expect.arrayContaining(['about', 'hide', 'hideOthers', 'unhide', 'quit']),
    );
  });

  it('places Quit in the File menu on Windows', () => {
    const template = menuTemplate(options({ platform: 'win32' }));
    expect(template[0]!.label).toBe('파일');
    expect(roles([template[0]!])).toEqual(['quit']);
    expect(roles(template)).not.toContain('about');
  });

  it('displays item names in selected language', () => {
    const ko = items(menuTemplate(options()));
    const en = items(menuTemplate(options({ texts: textsFor('en').menu })));
    expect(ko.find((item) => item.role === 'copy')!.label).toBe(
      textsFor('ko').menu.copy,
    );
    expect(en.find((item) => item.role === 'copy')!.label).toBe('Copy');
    expect(en.find((item) => item.role === 'quit')!.label).toBe(
      'Quit Yes Chef',
    );
  });
});
