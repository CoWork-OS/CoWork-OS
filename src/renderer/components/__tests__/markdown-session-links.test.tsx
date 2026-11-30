import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { buildMarkdownComponents } from "../markdown-components";

const ID = "0b8f6a52-6f0e-4c4f-9a59-1d2a3b4c5d6e";

describe("session links in messages", () => {
  it("keeps an exact session link and shows it as a session chip", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownRenderer, {
        components: buildMarkdownComponents({}),
        children: `Continue [Fix the login bug](cowork://tasks/${ID}) please`,
      }),
    );
    expect(html).toContain(`href="cowork://tasks/${ID}"`);
    expect(html).toContain("session-link");
    expect(html).toContain("Fix the login bug");
  });

  it("still drops other links with that scheme", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownRenderer, {
        components: buildMarkdownComponents({}),
        children: "[x](cowork://settings/reset) [y](cowork://tasks/../../x)",
      }),
    );
    expect(html).not.toContain("cowork://settings");
    expect(html).not.toContain("cowork://tasks/..");
  });
});
