import type { TextKey } from '../i18n';
import { Moon, Sun, type LucideIcon } from 'lucide-react';

export type ColorScheme = 'dark' | 'light';

export interface Theme {
  /** Value saved in the settings. The color mode of external components is chosen as a scheme. */
  id: string;
  scheme: ColorScheme;
  label: TextKey;
  Icon: LucideIcon;
  quick: boolean;
}

// The first entry is the default theme. Skin-specific colors override only the tokens in palette.css.
export const THEMES: readonly [Theme, ...Theme[]] = [
  { id: 'dark', scheme: 'dark', label: 'theme.dark', Icon: Moon, quick: true },
  { id: 'light', scheme: 'light', label: 'theme.light', Icon: Sun, quick: true },
];
