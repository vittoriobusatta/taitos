import { I18nProvider } from "@lingui/react";
import { useEffect, useState } from "react";
import { activate, i18n, initialLocale } from "../i18n";
import Converter from "./Converter";

/** Loads the interface's language before showing it, then the converter. */
export default function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    activate(initialLocale())
      .catch(() => activate("en"))
      .finally(() => setReady(true));
  }, []);
  if (!ready) return null;
  return (
    <I18nProvider i18n={i18n}>
      <Converter />
    </I18nProvider>
  );
}
