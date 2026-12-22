import type { DefaultLanguage, Diagnostic, Language, Notification } from '@yes-chef/core/api';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { ApiRequestError } from '../errors';
import { koDiagnostics, enDiagnostics, diagnosticList } from './diagnostics';
import { en } from './en';
import { ko, type TextKey } from './ko';

export type { Language, TextKey };

const DEFAULT_LANGUAGE: DefaultLanguage = 'ko';

type TextParams = Record<string, string | number>;
export type Translate = (key: TextKey | Diagnostic, params?: TextParams) => string;

function translator(
  language: Language,
  texts: Record<TextKey, string>,
  diagnostics: Record<string, string>,
): Translate {
  function format(phrase: string, values: NonNullable<Diagnostic['params']>, fallback?: string) {
    let missing = false;
    // Parenthesized details disappear as a unit when the provider gives an empty reason.
    const text = phrase.replace(/ \(\{(\w+)\}\)|\{(\w+)\}/g, (slot, optional, required) => {
      const name = optional ?? required;
      const value = Object.hasOwn(values, name) ? values[name] : undefined;
      if (value === undefined) {
        missing = true;
        return slot;
      }
      let rendered: string;
      if (Array.isArray(value)) {
        rendered = value.every((item) => typeof item !== 'object')
          ? diagnosticList(language, name, value)
          : (value as Diagnostic[]).map((item) => translate(item)).join(optional ? ' ' : '\n');
      } else {
        rendered = typeof value === 'object' ? translate(value) : String(value);
      }
      if (!optional) return rendered;
      return rendered.trim() ? ' (' + rendered.trim() + ')' : '';
    });
    return missing && fallback !== undefined ? fallback : text;
  }

  const translate: Translate = (key, params) => {
    if (typeof key === 'string') return params ? format(texts[key], params) : texts[key];
    if (!Object.hasOwn(diagnostics, key.code)) return key.message;
    return format(diagnostics[key.code]!, { ...key.params, ...params, message: key.message }, key.message);
  };
  return translate;
}

const TRANSLATORS: Record<Language, Translate> = {
  ko: translator('ko', ko, koDiagnostics),
  en: translator('en', en, enDiagnostics),
};
export const LANGUAGES = Object.keys(TRANSLATORS) as Language[];

export function createT(language: Language): Translate {
  return Object.hasOwn(TRANSLATORS, language) ? TRANSLATORS[language] : TRANSLATORS[DEFAULT_LANGUAGE];
}

export function errorText(t: Translate, error: unknown, params?: TextParams): string {
  if (!(error instanceof ApiRequestError)) return t('error.unknown');
  return [t(error.diagnostic, params), ...error.issues.map((issue) => t(issue))].join('\n');
}

export function notificationText(t: Translate, notice: Notification) {
  if (notice.kind === 'update') {
    return { title: t('update.available', { version: notice.version }), body: t('notifications.update') };
  }
  if (notice.kind === 'node') return { title: notice.title, body: notice.body };
  const tool = notice.tool ?? t('notifications.tool');
  const detail = notice.kind === 'error' && notice.error ? ' ' + t(notice.error) : '';
  if (notice.chatId !== undefined) {
    return { title: notice.chat, body: t(`notifications.chat.${notice.kind}`, { tool }) + detail };
  }
  const { task, workflowName, node } = notice;
  const named =
    workflowName &&
    task.startsWith(workflowName) &&
    (task.length === workflowName.length || /\s/.test(task[workflowName.length]!));
  return {
    title: named ? task : `[${workflowName}] ${task}`,
    body: t(`notifications.task.${notice.kind}`, { node, tool }) + detail,
  };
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
