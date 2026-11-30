import { defineConfig } from "@lingui/cli";

/**
 * The app is written in French: French strings are the message ids, and the
 * other languages are translated from them. `npm run i18n:extract` updates the
 * catalogs in ui/locales after a change to the interface.
 */
export default defineConfig({
  sourceLocale: "fr",
  locales: ["fr", "en", "es", "de", "pt-BR"],
  fallbackLocales: { default: "en" },
  catalogs: [
    {
      path: "<rootDir>/ui/locales/{locale}",
      include: ["<rootDir>/ui"],
      exclude: ["**/node_modules/**"],
    },
  ],
});
