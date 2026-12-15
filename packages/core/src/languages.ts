// Each package uses Record<Language, ...> to catch missing translations when a language is added.
export const LANGUAGES = ['ko', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE = LANGUAGES[0];
export type DefaultLanguage = typeof DEFAULT_LANGUAGE;
