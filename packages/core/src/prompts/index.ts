import type { Language } from '../languages.js';
import { en } from './en.js';
import { ko } from './ko.js';
import type { Prompts } from './types.js';

export type { ChatNotice, Prompts } from './types.js';

const translations: Record<Language, Prompts> = { ko, en };

/** Built-in text for the selected language */
export function prompts(language: Language): Prompts {
  return translations[language];
}
