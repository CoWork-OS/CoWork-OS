import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CollapsibleUserBubble } from "../message-ui";

const render = (quote?: string) =>
  renderToStaticMarkup(createElement(CollapsibleUserBubble, { quote, children: "do it" }));

describe("a reply to part of an answer", () => {
  it("shows the quote above the reply, inside the same message bubble", () => {
    const html = render("Where should I copy the video?\n\nI'd suggest Movies.");
    expect(html).toMatch(
      /user-bubble[^>]*><div class="user-quote"[^>]*><span class="user-quote-text">Where should I copy the video\? I&#x27;d suggest Movies\.<\/span><\/div>do it/,
    );
  });

  it("adds nothing to a message without a quote", () => {
    expect(render()).not.toContain("user-quote");
  });
});
