import React from "react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { buildFileViewerMarkdownComponents } from "../file-viewer-markdown";
import { buildMarkdownComponents } from "../markdown-components";

const TABLE = "| Effort | Cost |\n| --- | ---: |\n| low | $7.65 |";
const noop = () => {};

describe("Markdown tables", () => {
  it.each([
    ["session answers", buildMarkdownComponents({})],
    [
      "opened files",
      buildFileViewerMarkdownComponents({
        filePath: "/tmp/a.md",
        onOpenFile: noop,
        onOpenFragment: noop,
        onOpenExternal: async () => {},
        onError: noop,
      }),
    ],
    ["side chat, which passes no components", undefined],
  ])("are framed in %s and keep the column alignment", (_name, components) => {
    const markup = renderToStaticMarkup(
      React.createElement(MarkdownRenderer, { children: TABLE, components }),
    );

    expect(markup).toContain('<div class="markdown-table-wrapper"><table><thead>');
    expect(markup).toContain('<td style="text-align:right">$7.65</td>');
    expect(markup).not.toContain("node=");
  });

  it("puts the same space above and below the frame", () => {
    const source = readFileSync(
      fileURLToPath(new URL("../MainContent/main-content.css", import.meta.url)),
      "utf8",
    );

    // A margin on the table itself sits inside the scroll box and adds to the text's own margin.
    expect(source).toMatch(/\.markdown-content \.markdown-table-wrapper \{[^}]*margin: 16px 0;/s);
    expect(source).toMatch(
      /\.markdown-content \.markdown-table-wrapper > table \{[^}]*margin: 0;/s,
    );
  });
});
