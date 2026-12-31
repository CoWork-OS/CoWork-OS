import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PullRequestFile, PullRequestThread } from "../../../../shared/pull-request-review";
import type { PlacedDraft } from "../../../state/pull-request-draft-store";
import { PatchLines } from "../../BranchReview/CandidatePatch";
import { GitHubMarkdown } from "../GitHubMarkdown";
import { lostReason, openAtFirst, placeDrafts, placeThreads } from "../place-drafts";

const show = (text: string) => renderToStaticMarkup(<GitHubMarkdown>{text}</GitHubMarkdown>);

describe("text that anyone can write on GitHub", () => {
  it("keeps its form", () => {
    const html = show("**Bold** and `code`\n\n- [x] done\n\n| a | b |\n| - | - |\n| 1 | 2 |");
    for (const part of ["<strong>Bold</strong>", "<code", "<table>", 'type="checkbox"'])
      expect(html).toContain(part);
  });

  it("loads no picture and runs no HTML", () => {
    const html = show(
      [
        "![A chart](https://spy.example/pixel.png)",
        "[![Build](https://spy.example/badge.svg)](https://ci.example/1)",
        '<img src="https://spy.example/2.png"><script>alert(1)</script>',
        "<details><summary>More</summary>",
        "",
        "Hidden text",
        "",
        "</details>",
      ].join("\n"),
    );
    expect(html).not.toMatch(/<(img|script|iframe|details)/);
    expect(html).toContain('href="https://spy.example/pixel.png"');
    expect(html).toContain("Picture: A chart");
    // A picture inside a link is the text of that link.
    expect(html).toMatch(
      /<a href="https:\/\/ci\.example\/1"[^>]*><span>Picture: Build<\/span><\/a>/,
    );
    expect(html).toContain("Hidden text");
  });

  it("links only to web addresses, and shows where a link leads", () => {
    const html = show(
      "[a](javascript:alert(1)) [b](file:///etc/hosts) [c](/relative) [https://good.example](https://bad.example/x)",
    );
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('title="https://bad.example/x"');
  });

  it("makes characters visible that reorder code", () => {
    const flip = String.fromCodePoint(0x202e);
    expect(show(`\`a${flip}b\``)).toContain("a[U+202E]b");
    expect(show(`\`\`\`js\na${flip}b\n\`\`\``)).toContain("a[U+202E]b");
  });
});

const file = (path: string, lines: number, patch?: string): PullRequestFile => ({
  path,
  status: "modified",
  additions: 1,
  deletions: 0,
  lines,
  ...(patch ? { patch } : {}),
});
const PATCH = "@@ -1,2 +1,2 @@\n one\n-two\n+2";

describe("the changes", () => {
  it("open as many files as fit, small ones after a large one too", () => {
    const files = [file("a", 100), file("huge", 9_000), file("b", 2_900), file("c", 1)];
    expect([...openAtFirst(files)]).toEqual(["a", "b"]);
  });

  it("offer a comment on every numbered line, on the side it belongs to", () => {
    for (const split of [false, true]) {
      const html = renderToStaticMarkup(
        <PatchLines
          text={PATCH}
          path="a.ts"
          split={split}
          hideSpace={false}
          query=""
          notes={{
            onAdd: () => undefined,
            below: (side, line) => side === "LEFT" && line === 2 && <p key="n">Below</p>,
          }}
        />,
      );
      expect(html.match(/aria-label="[^"]*"/g)).toEqual([
        'aria-label="Comment on line 1"',
        'aria-label="Comment on old line 2"',
        'aria-label="Comment on line 2"',
      ]);
      expect(html.match(/tabindex="0"/g)).toHaveLength(1);
      expect(html.match(/Below/g)).toHaveLength(1);
    }
  });

  it("show a conversation at its line, or above the file when the line isn't there", () => {
    const thread = (id: string, side: "LEFT" | "RIGHT", line?: number) =>
      ({ id, side, line }) as PullRequestThread;
    const { top, under } = placeThreads(
      [
        thread("a", "LEFT", 2),
        thread("b", "RIGHT", 2),
        thread("file", "RIGHT"),
        thread("c", "RIGHT", 9),
      ],
      PATCH,
    );
    expect(top.map(({ id }) => id)).toEqual(["file", "c"]);
    expect([...under].map(([key, list]) => [key, list[0].id])).toEqual([
      ["LEFT:2", "a"],
      ["RIGHT:2", "b"],
    ]);
  });

  it("say why a comment lost its line", () => {
    const draft = (id: string, path: string, line: number, quote: string): PlacedDraft => ({
      id,
      path,
      side: "RIGHT",
      line,
      quote,
      added: true,
    });
    const files = [file("a.ts", 4, PATCH), file("big", 0)];
    const drafts = [
      draft("moved", "a.ts", 7, "2"),
      draft("gone", "a.ts", 7, "seven"),
      draft("deleted", "b.ts", 1, "x"),
      draft("large", "big", 1, "x"),
    ];
    const placed = placeDrafts(drafts, files);
    expect(placed.get("moved")).toBe(2);
    expect(drafts.slice(1).map((one) => [placed.get(one.id), lostReason(one, files)])).toEqual([
      [undefined, "This line is no longer in the changes."],
      [undefined, "This file is no longer in the changes."],
      [undefined, "The changes in this file are too large to show."],
    ]);
  });
});
