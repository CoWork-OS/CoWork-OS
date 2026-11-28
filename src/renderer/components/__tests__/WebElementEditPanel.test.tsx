import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WebElementEditPanel } from "../WebElementEditPanel";

const render = (overrides: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(WebElementEditPanel, {
      fileName: "site/index.html",
      element: { selector: "main > button", tag: "button", text: "Get started", html: "<button>" },
      sending: false,
      error: "",
      onSend: () => {},
      onPickAgain: () => {},
      onCancel: () => {},
      ...overrides,
    }),
  );

describe("WebElementEditPanel", () => {
  it("names the picked element and asks what should change", () => {
    const html = render();
    expect(html).toContain("&lt;button&gt;");
    expect(html).toContain("“Get started”");
    expect(html).toContain('placeholder="What should change here?"');
    expect(html).toContain("Pick another");
    // Everything sent along with the request is shown.
    expect(html).toContain("Sent with your request");
    expect(html).toContain("This is about one element of `site/index.html`");
    expect(html).toContain("- Selector: `main &gt; button`");
    // Nothing typed yet: Send is disabled.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send<\/button>/);
  });

  it("falls back to the selector for an element without text, and shows errors", () => {
    const html = render({
      element: { selector: "section > img", tag: "img", text: "", html: "<img>" },
      error: "Could not send the change. Please try again.",
    });
    expect(html).toContain("section &gt; img");
    expect(html).toContain('role="alert"');
  });
});
