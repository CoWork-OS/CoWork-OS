import { describe, expect, it } from "vitest";
import { visualCheckStartUrl } from "../VisualChecks";

describe("opening a saved visual check path", () => {
  const current = "http://127.0.0.1:3456/after#result";
  it("offers a local route on the current managed port", () => {
    expect(visualCheckStartUrl(current, "/counter")).toBe("http://127.0.0.1:3456/counter");
  });
  it("does not replay parameters, fragments or other origins", () => {
    for (const path of [
      "//example.invalid",
      "/\\example.invalid",
      "https://example.invalid",
      "/path?a=b",
      "/path#token",
      "",
    ]) {
      expect(visualCheckStartUrl(current, path)).toBeUndefined();
    }
    expect(visualCheckStartUrl("https://example.invalid", "/counter")).toBeUndefined();
  });
});
