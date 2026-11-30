import { I18nProvider } from "@lingui/react";
import { useEffect, useState } from "react";
import { activate, i18n, initialLocale } from "../i18n";
import { followLanguageMenu, showLanguage } from "../i18n/menu";
import Converter from "./Converter";
import DevBadge from "./DevBadge";
import UpdateBanner from "./UpdateBanner";

/** Loads the interface's language before showing it, then the converter. */
export default function App() {
  const [ready, setReady] = useState(false);
  const [converting, setConverting] = useState(false);
  useEffect(() => {
    activate(initialLocale())
      .catch(() => activate("en"))
      .then(showLanguage)
      .finally(() => setReady(true));
    const unlisten = followLanguageMenu().catch(() => null);
    return () => {
      void unlisten.then((stop) => stop?.());
    };
  }, []);
  if (!ready) return null;
  return (
    <I18nProvider i18n={i18n}>
      <Converter onRunningChange={setConverting} />
      <UpdateBanner converting={converting} />
      <DevBadge />
    </I18nProvider>
  );
}
