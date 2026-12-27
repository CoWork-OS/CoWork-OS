import { useMemo } from "react";
import { createTranslator, type Translator } from "./catalog";
import type { SupportedLanguage } from "./index";
import { useLanguage } from "./useLanguage";

/**
 * React binding for the catalog API. `t` is rebuilt whenever the language changes, so a
 * mounted component re-resolves its strings on the next render instead of keeping the
 * language it mounted with.
 */
export function useTranslation(): { t: Translator; language: SupportedLanguage } {
  const language = useLanguage();
  const t = useMemo(() => createTranslator(language), [language]);
  return { t, language };
}
