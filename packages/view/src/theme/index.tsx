import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { THEMES, type Theme } from './catalog';

export const QUICK_THEMES = THEMES.filter((theme) => theme.quick);

export function resolveTheme(id?: string | null) {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}

const ThemeContext = createContext<Theme>(THEMES[0]);
export const useTheme = () => useContext(ThemeContext);

// Stores the last displayed color before the first settings response. Saving and synchronization are handled by
// the app settings.
const CACHE_KEY = 'yes-chef.theme';
function cachedTheme() {
  try {
    return resolveTheme(localStorage.getItem(CACHE_KEY));
  } catch {
    return THEMES[0];
  }
}

export function ThemeProvider({ id, children }: { id?: string; children: ReactNode }) {
  const [initial] = useState(cachedTheme);
  const theme = id === undefined ? initial : resolveTheme(id);
  useLayoutEffect(() => {
    // Applies the same color to portal-opened menus and dialog boxes, as well as browser's default input elements.
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    root.dataset.scheme = theme.scheme;
    try {
      localStorage.setItem(CACHE_KEY, theme.id);
    } catch {
      // Even if the browser blocks the storage, the app settings remain in effect.
    }
  }, [theme]);

  return <ThemeContext value={theme}>{children}</ThemeContext>;
}
export { THEMES, type ColorScheme } from './catalog';
