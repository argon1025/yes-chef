import type { MenuItemConstructorOptions as Item } from 'electron';
import type { MenuTexts } from './texts.js';

export interface MenuOptions {
  platform: NodeJS.Platform;
  dev: boolean;
  texts: MenuTexts;
  appName: string;
}

// The menu's role and translation key must match.
type Role = Extract<keyof MenuTexts, Item['role']>;
export function menuTemplate({ platform, dev, texts, appName }: MenuOptions): Item[] {
  const mac = platform === 'darwin';
  const group = (label: string, ...roles: (Role | '-' | false)[]): Item => ({
    label,
    submenu: roles
      .filter((role) => role !== false)
      .map((role): Item => (role === '-' ? { type: 'separator' } : { role, label: texts[role] })),
  });
  const tools: Role[] = dev ? ['reload', 'forceReload', 'toggleDevTools'] : [];
  return [
    mac
      ? group(appName, 'about', '-', 'services', '-', 'hide', 'hideOthers', 'unhide', '-', 'quit')
      : group(texts.file, 'quit'),
    group(
      texts.edit,
      'undo',
      'redo',
      '-',
      'cut',
      'copy',
      'paste',
      mac && 'pasteAndMatchStyle',
      'delete',
      '-',
      'selectAll',
    ),
    group(texts.view, ...tools, dev && '-', 'resetZoom', 'zoomIn', 'zoomOut', '-', 'togglefullscreen'),
    mac
      ? { ...group(texts.window, 'minimize', 'zoom', '-', 'front'), role: 'window' }
      : group(texts.window, 'minimize', 'close'),
  ];
}
