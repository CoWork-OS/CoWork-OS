import { translate } from "../i18n/catalog";
import { DEFAULT_LANGUAGE, type SupportedLanguage } from "../i18n/language";

/**
 * The quick input window's own copy, bundled for the HTML builder and the
 * live DOM updates. Parameterized lines (step header, create-task error) are
 * read through `translate` at the call site instead.
 */
export function quickInputCopy(language: SupportedLanguage = DEFAULT_LANGUAGE) {
  return {
    windowTitle: translate(language, "quickInput.windowTitle"),
    close: translate(language, "quickInput.close"),
    copyResponse: translate(language, "quickInput.copyResponse"),
    openInMain: translate(language, "quickInput.openInMain"),
    newTask: translate(language, "quickInput.newTask"),
    send: translate(language, "quickInput.send"),
    placeholder: translate(language, "quickInput.placeholder"),
    processing: translate(language, "quickInput.processing"),
    thinking: translate(language, "quickInput.thinking"),
    you: translate(language, "quickInput.you"),
    plan: translate(language, "quickInput.plan"),
    unknownError: translate(language, "quickInput.unknownError"),
  } as const;
}

export type QuickInputCopy = ReturnType<typeof quickInputCopy>;
