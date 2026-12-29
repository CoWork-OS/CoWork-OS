import { useMemo } from "react";
import { useLanguageState } from "./language";
import { translator, type Catalog, type Messages, type Translate } from "./messages";

export { LANGUAGE_NAMES, SUPPORTED_LANGUAGES, changeLanguage } from "./language";
export type { SupportedLanguage } from "./language";

/**
 * The text of a screen in the chosen language:
 *
 *   const t = useText(general);
 *   t("codeEditor");
 *   t("setupHintCompleted", { date });
 *
 * How to add a string or a language: docs/development.md, "Interface text and languages".
 */
export function useText<M extends Messages>(catalog: Catalog<M>): Translate<M> {
  const state = useLanguageState();
  return useMemo(() => translator(catalog, state), [catalog, state]);
}

/** The language on screen now. */
export function useLanguage() {
  return useLanguageState().language;
}
