export type TextDirection = "ltr" | "rtl";

const RTL_LETTERS =
  "\\p{Script=Arabic}\\p{Script=Hebrew}\\p{Script=Syriac}\\p{Script=Thaana}\\p{Script=Nko}\\p{Script=Adlam}";
const RTL_LETTER = new RegExp(`(?=\\p{L})[${RTL_LETTERS}]`, "u");
const LETTERS = /\p{L}/gu;
/** Quoted words say nothing about the language of the sentence around them. */
const QUOTED = /«[^«»]*»|“[^“”]*”|„[^„“”]*[“”]|"[^"]*"/gu;

export function hasRightToLeftText(text: string): boolean {
  return RTL_LETTER.test(text);
}

function directionOfWords(text: string): TextDirection | null {
  let first: TextDirection | null = null;
  let balance = 0;
  for (const [letter] of text.matchAll(LETTERS)) {
    const rtl = RTL_LETTER.test(letter);
    first ??= rtl ? "rtl" : "ltr";
    balance += rtl ? 1 : -1;
  }
  if (!first) return null;
  return first === "rtl" || balance > 0 ? "rtl" : "ltr";
}

/**
 * The direction a line of prose reads in, or null when it has no letters. An Arabic sentence that
 * opens with a product name ("React هي مكتبة") still reads right to left, which the first letter
 * alone (`dir="auto"`) gets wrong. An English sentence that quotes Arabic stays left to right.
 */
export function textDirection(text: string): TextDirection | null {
  if (!hasRightToLeftText(text)) return /\p{L}/u.test(text) ? "ltr" : null;
  return directionOfWords(text.replace(QUOTED, " ")) ?? directionOfWords(text);
}

/** For `dir` on a title: only right-to-left text needs it in this left-to-right app. */
export function titleDirection(text: string): "rtl" | undefined {
  return textDirection(text) === "rtl" ? "rtl" : undefined;
}
