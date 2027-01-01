import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bracketPathTargets } from "../../utils/markdown-autolink";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { buildMarkdownComponents } from "../markdown-components";

const render = (text: string) => renderToStaticMarkup(<MarkdownRenderer>{text}</MarkdownRenderer>);

describe("tildes", () => {
  it("keeps single tildes and the words between them", () => {
    const text = "Months 1~3 are partial, use 4~9 instead.";
    expect(render(text)).toBe(`<p>${text}</p>`);
  });

  it("still crosses out text between two tildes", () => {
    expect(render("~~gone~~")).toBe("<p><del>gone</del></p>");
  });
});

describe("paths with spaces", () => {
  it.each([
    ["[Report](/Users/a/My Docs/report.docx)", "/Users/a/My%20Docs/report.docx"],
    ["[Report](</Users/a/My Docs/report.docx>)", "/Users/a/My%20Docs/report.docx"],
    ["[Report](My Docs/report.docx)", "My%20Docs/report.docx"],
    ["[Report](/a/report (final).docx)", "/a/report%20(final).docx"],
    ["[Report](/a/My\\ Docs/report.docx)", "/a/My%20Docs/report.docx"],
    ["[Report](/a/Work (old)/my report.docx)", "/a/Work%20(old)/my%20report.docx"],
    ["[Report](/a/Work(old)/my report.docx)", "/a/Work(old)/my%20report.docx"],
    ["[Folder](~/My Docs/)", "~/My%20Docs/"],
  ])("links %s", (text, href) => {
    expect(render(text)).toContain(`href="${href}"`);
  });

  it("keeps the title", () => {
    const html = render('[Report](/a/My Docs/r.docx "Quarter three")');
    expect(html).toContain('href="/a/My%20Docs/r.docx"');
    expect(html).toContain('title="Quarter three"');
  });

  it("shows a picture", () => {
    expect(render("![Shot](/Users/a/My Docs/shot 1.png)")).toContain(
      'src="/Users/a/My%20Docs/shot%201.png"',
    );
  });

  it.each([
    "`[a](/b c/d.txt)`",
    "```\n[a](/b c/d.txt)\n```",
    "[a](some words in parentheses)",
    "[a](https://example.com/a b)",
    '[a](/b.txt "title")',
    "[a](/b.txt)",
    "[x] (see /My Docs/a.txt)",
  ])("leaves %s alone", (text) => {
    expect(bracketPathTargets(text)).toBe(text);
  });
});

describe("Windows paths", () => {
  const components = buildMarkdownComponents({ workspacePath: "C:\\w", onOpenViewer: () => {} });
  const renderChip = (text: string) =>
    renderToStaticMarkup(<MarkdownRenderer components={components}>{text}</MarkdownRenderer>);

  it.each([
    ["[a](C:\\Users\\First Last\\_a.txt)", "C:\\Users\\First Last\\_a.txt"],
    ["[a](C:\\Users\\a.txt)", "C:\\Users\\a.txt"],
    ["[a](C:/Users/First Last/a.txt)", "C:/Users/First Last/a.txt"],
  ])("opens %s", (text, path) => {
    expect(renderChip(text)).toContain(`title="${path}\n`);
  });

  it("still drops a script address", () => {
    expect(render("[a](javascript:alert(1))")).toContain('href=""');
    expect(render("[a](c:alert(1))")).toContain('href=""');
  });
});
