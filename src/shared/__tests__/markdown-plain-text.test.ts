import { describe, expect, it } from "vitest";
import { markdownToPlainText } from "../markdown-plain-text";

describe("markdownToPlainText", () => {
  it("cleans an answer with a heading, bold text and blank lines", () => {
    expect(
      markdownToPlainText(
        "## Top-level folders\n\n**Total: 43 folders** (33 regular and 10 hidden)\n\n- `src`\n- *docs*",
      ),
    ).toBe("Top-level folders\nTotal: 43 folders (33 regular and 10 hidden)\n• src\n• docs");
  });

  it.each([
    ["***Done*** and ~~old~~ __very new__ _text_", "Done and old very new text"],
    ["**uses `npm run dev` now**", "uses npm run dev now"],
    ["**outer *inner***", "outer inner"],
    ["See [the plan](https://example.com/a_(b)) ![chart](x.png)", "See the plan chart"],
    ["<https://example.com/a_b_c>", "https://example.com/a_b_c"],
    ["> quoted\n>> deeper", "quoted\ndeeper"],
    ["- [x] Built\n- [ ] Shipped\n1. First", "☑ Built\n☐ Shipped\n1. First"],
    ["Title\n===\ntext\n\n---\n\n* * *\nend", "Title\ntext\nend"],
    ["| Name | Size |\n|---|:---:|\n| **a** | 1 |", "Name · Size\na · 1"],
    ["Run:\n```bash\n# list *all*\nls **/*.ts\n```\nDone", "Run:\n# list *all*\nls **/*.ts\nDone"],
    ["\\*not bold\\* and \\_plain\\_", "*not bold* and _plain_"],
    ["**src**/file and **Cost: $5**\\\nnext", "src/file and Cost: $5\nnext"],
    ["[![build](a.svg)](https://ci.example)", "build"],
    ["Line one\r\n\r\n**Line two**", "Line one\nLine two"],
  ])("converts %j", (markdown, plain) => {
    expect(markdownToPlainText(markdown)).toBe(plain);
  });

  it.each([
    "Edit __init__.py in my_pkg and some_other_name",
    "2 * 3 * 4 = 24 and 2 ** 3",
    "Changed src/**/*.ts and lib/**/*.tsx",
    "Changed src/*.ts and lib/*.ts",
    "Changed **/*.ts,src/**/*.tsx",
    "Matched *.ts, *.tsx and *.css",
    "/tmp/_cache_/x is full",
    "C:\\Users\\me\\file.txt",
    "Issue #12 is fixed. C# too",
    "a | b",
  ])("leaves %j alone", (text) => {
    expect(markdownToPlainText(text)).toBe(text);
  });

  it.each([
    ["Found **43 folders in the pro…", "Found 43 folders in the pro…"],
    ["Found **43 folders*…", "Found 43 folders…"],
    ["Found it **…", "Found it…"],
    ["Run `npm install…", "Run npm install…"],
    ["Read [the plan](https://exam…", "Read the plan…"],
    ["Run:\n```bash\nls -la…", "Run:\nls -la…"],
    ["Run:\n```bash\nls -la\n``…", "Run:\nls -la"],
    ["| Name | Size |\n|---|--…", "Name · Size"],
    ["Matched *.ts…", "Matched *.ts…"],
    ["Checked __init__.py. **This is cut…", "Checked __init__.py. This is cut…"],
    ["**Done:** wrote __init__…", "Done: wrote __init__…"],
    ["Wrote src/__init…", "Wrote src/__init…"],
  ])("cleans a message shortened inside its markdown: %j", (markdown, plain) => {
    expect(markdownToPlainText(markdown)).toBe(plain);
  });

  it("returns an empty string for nothing", () => {
    expect(markdownToPlainText("")).toBe("");
    expect(markdownToPlainText("  \n---\n ")).toBe("");
  });

  it("shortens very long text", () => {
    const plain = markdownToPlainText(`**${"word ".repeat(20_000)}**`);
    expect(plain.length).toBeLessThanOrEqual(4_001);
    expect(plain.startsWith("word")).toBe(true);
    expect(plain.endsWith("…")).toBe(true);
  });
});
