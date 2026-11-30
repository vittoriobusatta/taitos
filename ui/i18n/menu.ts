/**
 * The Language and Appearance menus, and Check for Updates…, of the app's native menu bar.
 *
 * Rust builds them before the interface knows its language, with English labels;
 * the interface then writes them in its language and ticks its language, and is
 * told when another language is picked there. Rust handles the Appearance choice
 * on its own: the interface follows it through `prefers-color-scheme`.
 */

import { t } from "@lingui/core/macro";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { LOCALES, LOCALE_NAMES, chooseLocale, savedLocale, systemLocale, type Locale } from ".";

/** Ticks the current language, and writes the menus' labels in the interface's language. */
export function showLanguage() {
  invoke("show_check_updates", {
    label: t({ message: "Rechercher les mises à jour…", comment: "App menu item, after About Taitos" }),
  }).catch(() => {
    // Outside the app (a browser), there is no native menu.
  });
  invoke("show_appearance", {
    title: t`Apparence`,
    labels: [
      t({ message: "Système", comment: "Appearance menu: follow the system's light or dark mode" }),
      t({ message: "Clair", comment: "Appearance menu: light mode" }),
      t({ message: "Sombre", comment: "Appearance menu: dark mode" }),
    ],
  }).catch(() => {
    // Outside the app (a browser), there is no native menu.
  });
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
