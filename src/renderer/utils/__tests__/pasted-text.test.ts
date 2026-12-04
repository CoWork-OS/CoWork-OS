import { describe, expect, it } from "vitest";
import {
  LONG_PASTE_MIN_CHARS,
  LONG_PASTE_MIN_LINES,
  LONG_PASTE_MAX_CHARS,
  appendPastedText,
  isLongPaste,
  isTooLargeToPaste,
  nextPastedTextName,
  pastedTextAttachment,
} from "../pasted-text";

describe("long paste", () => {
  it("treats many characters or many lines as long", () => {
    expect(isLongPaste("short note")).toBe(false);
    expect(isLongPaste("x".repeat(LONG_PASTE_MIN_CHARS))).toBe(true);
    expect(isLongPaste("line\n".repeat(LONG_PASTE_MIN_LINES - 2))).toBe(false);
    expect(isLongPaste("l\n".repeat(LONG_PASTE_MIN_LINES))).toBe(true);
  });

  it("refuses a paste too large to encode without stalling the window", () => {
    expect(isTooLargeToPaste("x".repeat(LONG_PASTE_MIN_CHARS))).toBe(false);
    expect(isTooLargeToPaste({ length: LONG_PASTE_MAX_CHARS + 1 } as string)).toBe(true);
  });

  it("names pasted files without clashing", () => {
    expect(nextPastedTextName([])).toBe("Pasted text.txt");
    expect(nextPastedTextName(["Pasted text.txt"])).toBe("Pasted text 2.txt");
    expect(nextPastedTextName(["Pasted text.txt", "Pasted text 2.txt"])).toBe("Pasted text 3.txt");
  });

  it("encodes the text as a UTF-8 text file", () => {
    const text = "Grüße 👋\n".repeat(3);
    const attachment = pastedTextAttachment(text, [], 1);
    expect(attachment.name).toBe("Pasted text.txt");
    expect(attachment.mimeType).toBe("text/plain");
    expect(attachment.size).toBe(new TextEncoder().encode(text).length);
    expect(Buffer.from(attachment.dataBase64 ?? "", "base64").toString("utf8")).toBe(text);
  });

  it("puts the text back at the end of the message on its own line", () => {
    expect(appendPastedText("", "pasted")).toBe("pasted");
    expect(appendPastedText("Look at this:", "pasted")).toBe("Look at this:\npasted");
    expect(appendPastedText("Look:\n", "pasted")).toBe("Look:\npasted");
  });
});
