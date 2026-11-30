/**
 * The Language menu of the app's native menu bar.
 *
 * Rust builds it before the interface knows its language, with English labels;
 * the interface then writes them in its language and ticks its choice, and is
 * told when another language is picked there.
 */

import { t } from "@lingui/core/macro";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { LOCALES, LOCALE_NAMES, chooseLocale, savedLocale, systemLocale, type Locale } from ".";

/** Ticks the current choice, and writes the menu's labels in the interface's language. */
export function showLanguage() {
  return invoke("show_language", {
    choice: savedLocale() ?? "system",
    title: t`Langue`,
    system: `${t`Langue du système`} (${LOCALE_NAMES[systemLocale()]})`,
  }).catch(() => {
    // Outside the app (a browser), there is no native menu.
  });
}

/** Switches language when one is picked in the menu. Returns the unsubscribe function. */
export function followLanguageMenu() {
  return listen<string>("language-chosen", async ({ payload }) => {
    const locale = (LOCALES as readonly string[]).includes(payload) ? (payload as Locale) : null;
    await chooseLocale(locale);
    await showLanguage();
  });
}
