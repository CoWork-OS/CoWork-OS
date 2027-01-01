import { describe, expect, it } from "vitest";
import { BUILD_INSTRUCTIONS } from "../../../shared/build-task";
import { evaluateToolAvailability } from "../tool-policy-engine";
import { hasWebPagePreviewIntent } from "../web-page-preview-intent";

describe("hasWebPagePreviewIntent", () => {
  it.each([
    `Make a tip calculator.\n\n${BUILD_INSTRUCTIONS}`,
    "Build a landing page for my bakery",
    "Create a small web app that tracks water intake",
    "The button in site/index.html does nothing",
    "Write an HTML page with a chart",
  ])("is on for %s", (text) => {
    expect(hasWebPagePreviewIntent(text)).toBe(true);
    expect(evaluateToolAvailability("preview_web_page", { taskText: text }).decision).toBe("allow");
  });

  it.each([
    "Write the quarterly report",
    "Summarize https://example.com/docs/index.html",
    "Open the website and tell me the opening hours",
    "Fix the failing parser test",
    "",
  ])("is off for %s", (text) => {
    expect(hasWebPagePreviewIntent(text)).toBe(false);
    expect(evaluateToolAvailability("preview_web_page", { taskText: text }).decision).toBe("defer");
  });
});
