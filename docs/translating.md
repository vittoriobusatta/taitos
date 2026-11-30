# Translating Taitos

The interface speaks French, English, Spanish, German and Portuguese (Brazil).
It follows the system's language, falls back to English when the system speaks
none of them, and the Language menu of the menu bar (in the app menu on macOS)
picks another one; the choice is remembered on that computer. Rust builds that
menu with English labels, and the interface rewrites them in its language
(`ui/i18n/menu.ts`).

Translations use [Lingui](https://lingui.dev). The interface is written in
French: French strings are the message ids, and each language has a catalog in
`ui/locales/<locale>.po`, a standard gettext file that any PO editor (Poedit,
Weblate, Crowdin…) opens.

## Fix or improve a translation

Edit `msgstr` in `ui/locales/<locale>.po`, keeping every `{placeholder}` and
plural form as it is. Run `npm run build` to check that the catalog still
compiles. No other step is needed: the build compiles the catalogs.

## Add or change text in the interface

Mark the string with a Lingui macro from `@lingui/core/macro`:

```tsx
import { plural, t } from "@lingui/core/macro";

t`Choisir des fichiers`;
plural(count, { one: "# fichier", other: "# fichiers" });
t({ message: "Légère", comment: "Quality preset" }); // a note for translators
```

Then run `npm run i18n:extract` to add it to every catalog, and translate the
new entries (`msgstr ""`) in each `.po` file.

Constant tables of labels use getters (`get label() { return t\`…\` }`) so that
they are read in the current language, not in the one active when the module
loaded.

Sizes and percentages go through `sizeLabel` and `deltaLabel`
(`ui/components/converter/model.ts`): they write numbers the way the language
does (`3,9 Mo`, `3.9 MB`).

## Errors from Rust

The conversion library reports errors as English sentences, the same ones the
command line prints. `ui/i18n/errors.ts` translates the known ones; a new error
message in Rust that users can meet should get a rule there.

## Add a language

1. Add its code to `locales` in `lingui.config.ts`, to `LOCALES` and
   `LOCALE_NAMES` in `ui/i18n/index.ts`, and to `CFBundleLocalizations` in
   `src-tauri/Info.plist` (macOS only tells the app about languages it lists).
2. Run `npm run i18n:extract`, then translate `ui/locales/<code>.po`.

## Name patterns

Batch file names use placeholders. The French interface shows `{nom}`,
`{largeur}` and `{qualité}`; the other languages show `{name}`, `{width}` and
`{quality}`. Both spellings work everywhere, including the command line.
