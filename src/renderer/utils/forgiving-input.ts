/** Dictation ends a short phrase with a full stop, which would then find nothing. */
export function dropSpokenEnding(query: string): string {
  return query.replace(/(?<=[\p{L}\p{N}])[.,!?。、！？؟،۔]+\s*$/u, "");
}

/** Arabic and Persian digits as 0-9. */
export function asciiDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 0xf));
}

/** A number field takes only 0-9 and ignores the digits of an Arabic or Persian keyboard. */
export function acceptLocalDigits(root: Document): void {
  root.addEventListener("beforeinput", (event) => {
    const field = event.target;
    if (!(field instanceof HTMLInputElement) || field.type !== "number" || !event.data) return;
    const digits = asciiDigits(event.data);
    if (digits === event.data) return;
    event.preventDefault();
    root.execCommand("insertText", false, digits);
  });
}
