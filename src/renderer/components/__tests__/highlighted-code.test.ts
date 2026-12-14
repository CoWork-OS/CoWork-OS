import { expect, it } from "vitest";
import hljs from "highlight.js/lib/core";
import "../HighlightedCode";

it.each([
  ["js", "javascript"],
  ["jsx", "javascript"],
  ["ts", "typescript"],
  ["tsx", "typescript"],
  ["md", "markdown"],
  ["py", "python"],
  ["text", "plaintext"],
  ["sh", "shell"],
  ["html", "xml"],
  ["yml", "yaml"],
])("resolves %s as %s without another auto-detection pass", (alias, language) => {
  expect(hljs.listLanguages()).toContain(language);
  expect(hljs.listLanguages()).not.toContain(alias);
  expect(hljs.getLanguage(alias)).toBe(hljs.getLanguage(language));
});
