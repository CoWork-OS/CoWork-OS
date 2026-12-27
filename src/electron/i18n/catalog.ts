import { DEFAULT_LANGUAGE, type SupportedLanguage } from "./language";
import en from "./locales/en";
import esES from "./locales/es-ES";

/**
 * Typed catalog API for the native desktop UI (main process).
 *
 * Mirrors the renderer catalog contract (`src/renderer/i18n/catalog.ts`) without
 * importing it: each language is a single flat module whose default export is one
 * object literal of string values with `as const`. `en` is the source of truth:
 * `DesktopCatalogKey` and the per-key parameter contract come from the English
 * catalog, and a compile-time guard requires both catalogs to have exactly the
 * same keys. Dynamic text is a template with named parameters (`{name}`); both
 * languages use the same parameter names and the API inserts values literally
 * (braces, `$` and other special characters in a value are never re-interpreted).
 * Conditional copy lives under separate flat keys (`.one` / `.many`); the consumer
 * picks the key. Pass the language explicitly and resolve it when emitting an
 * async notice, not at module load.
 */

/** Flat catalog: a dot-notation key maps directly to a string value. */
export type FlatCatalog = Record<string, string>;

export const catalogs: Record<SupportedLanguage, FlatCatalog> = {
  en,
  "es-ES": esES,
};

export function getCatalog(language: SupportedLanguage): FlatCatalog {
  // Own-property check: an inherited Object.prototype name must not resolve to
  // a function instead of falling back to the default catalog.
  return Object.hasOwn(catalogs, language) ? catalogs[language] : catalogs[DEFAULT_LANGUAGE];
}

/** Union of every flat key in the English (source) catalog. */
export type DesktopCatalogKey = keyof typeof en & string;

/** Compile-time guard: both catalogs declare exactly the same keys. */
type AssertKeyParity = keyof typeof en extends keyof typeof esES
  ? keyof typeof esES extends keyof typeof en
    ? true
    : never
  : never;
const assertKeyParity: AssertKeyParity = true;
void assertKeyParity;

/**
 * Named-parameter contract for template keys. Keys listed here require the
 * `params` argument; every other string key takes none.
 */
export interface DesktopCatalogParams {
  "tray.status.working.one": { count: number };
  "tray.status.working.many": { count: number };
  "tray.status.channelsConnected.one": { count: number };
  "tray.status.channelsConnected.many": { count: number };
  "quickInput.step": { id: number };
  "quickInput.createTaskFailed": { error: string };
  "browser.context.searchFor": { engine: string; text: string };
  "dialog.quit.detail.many": { count: number };
  "dialog.page.hostSays": { host: string };
  "dialog.mcpInstall.message": { name: string };
  "dialog.mcpInstall.publisher": { publisher: string };
  "dialog.mcpInstall.transport": { transport: string };
  "dialog.dreamReview.title.many": { count: number };
  "dialog.credentialFill.detailDestination": { origin: string };
  "dialog.credentialFill.detailItem": { label: string };
  "dialog.credentialFill.touchIdCode": { host: string };
  "dialog.credentialFill.touchIdLogin": { host: string };
}

export type DesktopCatalogParamKey = keyof DesktopCatalogParams & DesktopCatalogKey;

// Compile-time guard: every declared parameter key must exist in the catalog.
type AssertParamKeysExist = keyof DesktopCatalogParams extends DesktopCatalogKey ? true : never;
const assertParamKeysExist: AssertParamKeysExist = true;
void assertParamKeysExist;

/** Single-string keys that take no parameters. */
export type DesktopCatalogStringKey = Exclude<DesktopCatalogKey, DesktopCatalogParamKey>;

/** Fully typed translator bound to one language. */
export interface DesktopTranslator {
  (key: DesktopCatalogStringKey): string;
  <K extends DesktopCatalogParamKey>(key: K, params: DesktopCatalogParams[K]): string;
}

/**
 * Inserts named parameters into a template literally. A function replacer is used
 * so `$` sequences and braces inside a value are never re-interpreted. Throws when
 * the template references a parameter that was not provided, so a wiring error
 * surfaces instead of leaking a raw `{param}` into the UI.
 */
export function interpolate(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (_match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) {
      throw new Error(`Missing interpolation param "${name}" for template "${template}"`);
    }
    return String(params[name]);
  });
}

function resolve(
  language: SupportedLanguage,
  key: string,
  params?: Record<string, string | number>,
): string {
  const catalog = getCatalog(language);
  // Own-property check: "constructor"/"toString" are not catalog keys and must
  // throw the unknown-key error instead of resolving to Object.prototype members.
  if (!Object.hasOwn(catalog, key)) {
    throw new Error(`Unknown catalog key "${key}" for language "${language}"`);
  }
  const template = catalog[key];
  return params === undefined ? template : interpolate(template, params);
}

export function createTranslator(language: SupportedLanguage): DesktopTranslator {
  return ((key: string, params?: Record<string, string | number>) =>
    resolve(language, key, params)) as DesktopTranslator;
}

/** Typed translation for main-process code. Pass the language explicitly. */
export function translate(language: SupportedLanguage, key: DesktopCatalogStringKey): string;
export function translate<K extends DesktopCatalogParamKey>(
  language: SupportedLanguage,
  key: K,
  params: DesktopCatalogParams[K],
): string;
export function translate(
  language: SupportedLanguage,
  key: string,
  params?: Record<string, string | number>,
): string {
  return resolve(language, key, params);
}
