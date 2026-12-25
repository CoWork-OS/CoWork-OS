import { describe, expect, it } from "vitest";
import { MEDIA_URL_TTL_MS } from "../../../shared/media-url";
import { hasMediaUrlExpired } from "../videoPlayback";

describe("hasMediaUrlExpired", () => {
  it("is true for a streamed file whose address has run out", () => {
    expect(hasMediaUrlExpired("media://local/token", 0, MEDIA_URL_TTL_MS)).toBe(true);
  });

  it("is false while the address works, and for a file held in memory", () => {
    expect(hasMediaUrlExpired("media://local/token", 0, MEDIA_URL_TTL_MS / 2)).toBe(false);
    expect(hasMediaUrlExpired("blob:clip", 0, MEDIA_URL_TTL_MS * 2)).toBe(false);
  });
});
