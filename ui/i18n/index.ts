/**
 * The languages of the app, and which one it speaks.
 *
 * The interface is written in French (the source catalog) and translated with
 * Lingui: strings are marked with the `t`, `plural` and `Trans` macros, and
 * `npm run i18n:extract` collects them into `ui/locales/*.po`.
 *
 * The app follows the system's language; a choice made in the Language menu
 * replaces it and is remembered on this computer.
 */

import { i18n } from "@lingui/core";

export const LOCALES = ["fr", "en", "es", "de", "pt-BR"] as const;
export type Locale = (typeof LOCALES)[number];

/** Each language in its own words, for the language menu. */
export const LOCALE_NAMES: Record<Locale, string> = {
  fr: "Français",
  en: "English",
  es: "Español",
  de: "Deutsch",
  "pt-BR": "Português (Brasil)",
};

/** Used when the system speaks none of the languages above. */
const FALLBACK: Locale = "en";
const STORAGE_KEY = "taitos.locale";

/** The closest language the app speaks: `fr-CA` → `fr`, `pt-PT` → `pt-BR`. */
export function matchLocale(tag: string): Locale | null {
  const lower = tag.toLowerCase();
  const exact = LOCALES.find((locale) => locale.toLowerCase() === lower);
  if (exact) return exact;
  const language = lower.split(/[-_]/)[0];
  return LOCALES.find((locale) => locale.toLowerCase().split("-")[0] === language) ?? null;
}

export function systemLocale(): Locale {
  const wanted = typeof navigator === "undefined" ? [] : [...(navigator.languages ?? []), navigator.language];
  for (const tag of wanted) {
    const match = tag ? matchLocale(tag) : null;
    if (match) return match;
  }
  return FALLBACK;
}

/** The language picked by hand on this computer, if any. */
export function savedLocale(): Locale | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved && (LOCALES as readonly string[]).includes(saved) ? (saved as Locale) : null;
  } catch {
    return null;
  }
}

export const initialLocale = (): Locale => savedLocale() ?? systemLocale();

/** The latest language asked for: a catalog that arrives after a newer request is ignored. */
let latestRequest = 0;

/** Loads a language's catalog and switches the whole interface to it. */
export async function activate(locale: Locale) {
  const request = ++latestRequest;
  const { messages } = await import(`../locales/${locale}.po`);
  if (request !== latestRequest) return;
  i18n.loadAndActivate({ locale, messages });
  document.documentElement.lang = locale;
}

/** Remembers a language picked by hand; null goes back to the system's. */
export async function chooseLocale(locale: Locale | null) {
  try {
    if (locale) localStorage.setItem(STORAGE_KEY, locale);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Not remembered: the choice still applies until the app is closed.
  }
  await activate(locale ?? systemLocale());
}

export const currentLocale = () => i18n.locale as Locale;

/** French writes its own placeholders in name patterns (`{nom}`); the other languages use English ones. */
export const frenchTokens = () => currentLocale() === "fr";

export { i18n };
