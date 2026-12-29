const ACCENTED: Readonly<Record<string, string>> = {
  a: "á",
  c: "ç",
  e: "é",
  i: "í",
  n: "ñ",
  o: "ö",
  s: "š",
  u: "ü",
  y: "ý",
  A: "Á",
  C: "Ç",
  E: "É",
  I: "Í",
  N: "Ñ",
  O: "Ö",
  S: "Š",
  U: "Ü",
};

/**
 * A made-up translation for development builds. "Show {name}" becomes "[Šhöw {name}~~~]", so
 * plain text on a screen is text that is not in a catalog yet, and a missing bracket is text
 * that has no room to grow. Real translations are often a third longer than the English.
 */
export function toTestLanguage(text: string): string {
  const accented = text
    .split(/(\{\w+\})/)
    .map((part) => (part.startsWith("{") ? part : part.replace(/[a-z]/gi, (c) => ACCENTED[c] ?? c)))
    .join("");
  // In pieces, so that long text wraps as words do.
  const padding = "~".repeat(Math.ceil(text.length / 3)).replace(/~{6}(?=~)/g, "$& ");
  return `[${accented}${padding}]`;
}
