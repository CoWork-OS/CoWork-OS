import { describe, expect, it } from "vitest";
import { decodeText, looksLikeText } from "../text-preview";

describe("text preview of files with an unknown type", () => {
  it("takes UTF-8, UTF-16 and older Western text for text", () => {
    const samples: Array<[Uint8Array, string]> = [
      [Buffer.from("FROM node:24\n# İstanbul\n"), "FROM node:24\n# İstanbul\n"],
      [Buffer.from("\ufeffhello", "utf16le"), "hello"],
      [Buffer.from([0xfe, 0xff, 0x00, 0x68, 0x00, 0x69]), "hi"],
      [Buffer.from("café", "latin1"), "café"],
      [new Uint8Array(), ""],
    ];
    for (const [bytes, text] of samples) {
      expect(looksLikeText(bytes)).toBe(true);
      expect(decodeText(bytes)).toBe(text);
    }
  });

  it("does not take binary data for text", () => {
    expect(looksLikeText(Buffer.from("PK\x03\x04rest"))).toBe(false);
    expect(looksLikeText(Buffer.from("SQLite format 3\0"))).toBe(false);
  });
});
