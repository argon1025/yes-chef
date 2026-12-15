import type { DefaultLanguage, Issue, Language } from '@yes-chef/core/api';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { ApiRequestError } from '../errors';
import { en } from './en';
import { ko, type TextKey } from './ko';

export type { Language, TextKey };

const DEFAULT_LANGUAGE: DefaultLanguage = 'ko';

type TextParams = Record<string, string | number>;

export type Translate = (key: TextKey, params?: TextParams) => string;

function translator(texts: Record<TextKey, string>): Translate {
  return (key, params) => {
    const text = texts[key] ?? key;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (slot, name: string) =>
      Object.hasOwn(params, name) ? String(params[name]) : slot,
    );
  };
}

const TRANSLATORS: Record<Language, Translate> = { ko: translator(ko), en: translator(en) };
export const LANGUAGES = Object.keys(TRANSLATORS) as Language[];

export function createT(language: Language): Translate {
  return Object.hasOwn(TRANSLATORS, language) ? TRANSLATORS[language] : TRANSLATORS[DEFAULT_LANGUAGE];
}

function isTextKey(key: string): key is TextKey {
  return Object.hasOwn(ko, key);
}

export function issueText(t: Translate, issue: Issue): string {
  // For format errors, the original CLI array index is appended in the source. On the screen, it is guided by
  // owner and field.
  if (issue.code === 'shape' && issue.path) {
    const path = issue.path;
    const selection =
      issue.node !== undefined && path.length === 1
        ? path[0]
        : issue.trigger !== undefined && path.length === 3 && path[0] === 'from' && path[1] === 'agent'
          ? path[2]
          : undefined;
    if (selection === 'agent') return t('validation.selectAgent');
    if (selection === 'model') return t('validation.selectModel');
    if (issue.node !== undefined && path.length === 2 && path[0] === 'session' && path[1] === 'from')
      return t('validation.selectSession');
  }
  const key = `issue.${issue.code}`;
  return isTextKey(key) ? t(key, { message: issue.message }) : issue.message;
}

export function errorText(t: Translate, error: unknown): string {
  if (!(error instanceof ApiRequestError)) return t('error.unknown');
  return t(`error.${error.code}`, { message: error.message });
}

const LanguageContext = createContext<Language>(DEFAULT_LANGUAGE);

export function I18nProvider({ language = DEFAULT_LANGUAGE, children }: { language?: Language; children: ReactNode }) {
  useEffect(() => {
    // The screen reader adjusts the document language to ensure proper pronunciation.
    document.documentElement.lang = language;
  }, [language]);

  return <LanguageContext value={language}>{children}</LanguageContext>;
}

export function useLanguage(): Language {
  return useContext(LanguageContext);
}

export function useT(): Translate {
  return createT(useLanguage());
}
