import type { ReactNode } from 'react';
import { useConfig } from '../api';
import { I18nProvider } from '../i18n';
import { ThemeProvider } from '../theme';

export function Preferences({ children }: { children: ReactNode }) {
  const { data } = useConfig();
  return (
    <I18nProvider language={data?.language}>
      <ThemeProvider id={data?.theme}>{children}</ThemeProvider>
    </I18nProvider>
  );
}
