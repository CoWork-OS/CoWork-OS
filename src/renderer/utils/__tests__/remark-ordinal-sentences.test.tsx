import React from "react";
import ReactMarkdown from "react-markdown";
import { renderToStaticMarkup } from "react-dom/server";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { MarkdownRenderer } from "../../components/MarkdownRenderer";

const render = (markdown: string) =>
  renderToStaticMarkup(React.createElement(MarkdownRenderer, { children: markdown }));

const renderPlain = (markdown: string) =>
  renderToStaticMarkup(
    React.createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], children: markdown }),
  );

describe("remarkOrdinalSentences", () => {
  it("shows a Turkish sentence that opens with an ordinal as a sentence", () => {
    expect(
      render("49. kare üretildi ve PNG bütünlük kontrolünden geçti. Yerel inceleme engellendi."),
    ).toBe(
      "<p>49. kare üretildi ve PNG bütünlük kontrolünden geçti. Yerel inceleme engellendi.</p>",
    );
  });

  it.each([
    ["a capitalized German noun", "24. Dezember ist ein Feiertag.", "24. Dezember"],
    ["formatting after the number", "3. **bölüm** hazır.", "3. <strong>bölüm</strong> hazır."],
    ["the first ordinal", "1. kare üretildi.", "<p>1. kare üretildi.</p>"],
    ["a sentence between paragraphs", "Merhaba.\n\n49. kare hazır.\n\nDevam.", "<p>49. kare"],
    ["a sentence inside a bullet", "- 49. kare hazır.\n- 51. kare hazır.", "<li>49. kare hazır."],
    ["a sentence inside a quote", "> 49. kare hazır.", "<p>49. kare hazır.</p>"],
  ])("keeps the number in the text for %s", (_name, markdown, expected) => {
    const markup = render(markdown);
    expect(markup).toContain(expected);
    expect(markup).not.toContain("<ol");
  });

  it.each([
    ["a list from 1", "1. Install\n2. Build\n3. Test"],
    ["a list that starts later", "49. kare üretildi.\n50. kare üretildi."],
    ["steps split by a code block", "1. install it.\n\n```sh\nnpm ci\n```\n\n2. run it."],
    ["steps split by bullets", "4. **Build**\n- app\n- web\n\n5. **Test**\n- unit"],
    ["one item with nested bullets", "5. Rotate the keys\n   - staging\n   - production"],
    ["one item with a second paragraph", "5. Rotate the keys.\n\n   Then restart."],
    ["the first item of a list that is still arriving", "1. Install the app."],
    ["an unfinished lowercase first item", "1. install the"],
    ["a parenthesis marker", "5) Rotate the keys"],
    ["a task item", "5. [ ] Rotate the keys"],
  ])("leaves %s as it was", (_name, markdown) => {
    const markup = render(markdown);
    expect(markup).toContain("<ol");
    expect(markup).toBe(renderPlain(markdown));
  });
});
