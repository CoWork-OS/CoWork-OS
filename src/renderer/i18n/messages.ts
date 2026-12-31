import { createElement, Fragment, type ReactNode } from "react";
import type { LanguageState } from "./language";
import { TEST_LANGUAGE } from "./language";
import { toTestLanguage } from "./test-language";

/** A message that depends on `{count}`: one text for each plural form the language has. */
export type PluralMessage = { readonly other: string } & {
  readonly [Form in Exclude<Intl.LDMLPluralRule, "other">]?: string;
};
export type Message = string | PluralMessage;
export type Messages = Readonly<Record<string, Message>>;

/** The English text of one screen. */
export interface Catalog<M extends Messages = Messages> {
  /** The name of its file, which its translations share. */
  readonly name: string;
  readonly messages: M;
}

export function defineMessages<const M extends Messages>(name: string, messages: M): Catalog<M> {
  return { name, messages };
}

/** What a translation of a catalog may hold: any of its keys. The missing ones show English. */
export type TranslationOf<C extends Catalog> = {
  readonly [Key in keyof C["messages"]]?: C["messages"][Key] extends string
    ? string
    : PluralMessage;
};

type NamesIn<Text> = Text extends `${string}{${infer Name}}${infer Rest}`
  ? Name | NamesIn<Rest>
  : never;
/** The placeholders of a message: "Open {file}" has `file`. */
type Placeholders<M> = M extends string ? NamesIn<M> : "count" | NamesIn<M[keyof M]>;
type PlainKey<M> = {
  [Key in keyof M]: [Placeholders<M[Key]>] extends [never] ? Key : never;
}[keyof M];
type Values<M, Value> = {
  readonly [Name in Placeholders<M>]: Name extends "count" ? number : Value;
};

export interface Translate<M extends Messages = Messages> {
  (key: PlainKey<M>): string;
  <Key extends keyof M>(key: Key, values: Values<M[Key], string | number>): string;
  /** With an element among the values, such as a `<code>`. */
  <Key extends keyof M>(key: Key, values: Values<M[Key], ReactNode>): ReactNode;
  /** For dates and other `Intl` formats, so they match the language of the text. */
  readonly locale: string;
}

const PLACEHOLDER = /\{(\w+)\}/;

function fill(text: string, values: Record<string, ReactNode>, locale: string): ReactNode {
  // Splitting on a group puts the names at the odd places.
  const parts = text.split(PLACEHOLDER).map((part, index): ReactNode => {
    if (index % 2 === 0) return part;
    if (!(part in values)) return `{${part}}`;
    const value = values[part];
    return typeof value === "number" ? new Intl.NumberFormat(locale).format(value) : value;
  });
  if (parts.every((part) => typeof part === "string")) return parts.join("");
  return createElement(Fragment, null, ...parts);
}

function inForm(message: Message, count: unknown, locale: string): string {
  if (typeof message === "string") return message;
  return message[new Intl.PluralRules(locale).select(Number(count))] ?? message.other;
}

export function translator<M extends Messages>(
  catalog: Catalog<M>,
  { language, locale, translations }: LanguageState,
): Translate<M> {
  const translate = (key: string, values: Record<string, ReactNode> = {}): ReactNode => {
    const translated = translations[catalog.name]?.[key] as Message | undefined;
    // A key built from a saved value may be one this version doesn't have.
    const english: Message = catalog.messages[key] ?? "";
    // English text needs English plural forms, whatever the chosen language is.
    let text = translated
      ? inForm(translated, values.count, locale)
      : inForm(english, values.count, "en");
    if (import.meta.env.DEV && language === TEST_LANGUAGE) text = toTestLanguage(text);
    return fill(text, values, locale);
  };
  return Object.assign(translate, { locale }) as Translate<M>;
}
