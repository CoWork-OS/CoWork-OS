import { describe, expect, it } from "vitest";
import {
  buildMarkdownFtsQuery,
  chunkMarkdownForIndex,
  redactSensitiveMarkdownContent,
  tokenizeForMemorySearch,
} from "../MarkdownMemoryIndexService";
import { normalizeSnippet } from "../markdown-index-sql";

describe("MarkdownMemoryIndexService helpers", () => {
  it("tokenizes and removes common stop words", () => {
    const tokens = tokenizeForMemorySearch(
      "Please update the release checklist and deployment notes for production",
    );

    expect(tokens).toContain("update");
    expect(tokens).toContain("release");
    expect(tokens).toContain("checklist");
    expect(tokens).not.toContain("the");
    expect(tokens).not.toContain("for");
  });

  it("builds a safe FTS query from free text", () => {
    const query = buildMarkdownFtsQuery('Release checklist: deploy "hotfix" now');
    expect(query).toBe('"release" AND "checklist" AND "deploy" AND "hotfix" AND "now"');
  });

  it("returns null FTS query when input has no searchable tokens", () => {
    const query = buildMarkdownFtsQuery("the and or if");
    expect(query).toBeNull();
  });

  it("chunks long markdown and preserves line ranges", () => {
    const lines = [
      "# Release Plan",
      "",
      "Step 1: prepare notes and validate migrations.",
      "Step 2: run smoke tests.",
      "",
      "## Rollout",
      "",
      "Deploy to staging.",
      "Promote to production.",
      "",
      "## Verify",
      "",
      "Check alerts and logs.",
      "Confirm dashboard health.",
      "Record learnings.",
    ];
    const content = lines.join("\n");
    const chunks = chunkMarkdownForIndex(content);

    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk.startLine).toBeGreaterThan(0);
      expect(chunk.endLine).toBeGreaterThanOrEqual(chunk.startLine);
      expect(chunk.text.length).toBeGreaterThan(0);
    }
  });

  it("redacts sensitive secrets from markdown text", () => {
    const input = `
API_KEY=super-secret-value
Authorization: Bearer abc.def.ghi
token: xoxb-123-456-789
`;
    const redacted = redactSensitiveMarkdownContent(input);
    expect(redacted).not.toContain("super-secret-value");
    expect(redacted).not.toContain("abc.def.ghi");
    expect(redacted).not.toContain("xoxb-123-456-789");
    expect(redacted).toContain("[REDACTED]");
  });

  it.each([
    ["sk-ant-api03-" + "aB3-dE5_gH7-jK9mN1pQ", "[REDACTED_API_KEY]"],
    ["sk-proj-" + "aB3dE5_gH7-jK9mN1pQ", "[REDACTED_API_KEY]"],
    ["sk-or-v1-" + "0123456789abcdef0123", "[REDACTED_API_KEY]"],
    ["sk-" + "0123456789abcdef0123", "[REDACTED_API_KEY]"],
    ["github_pat_" + "11ABCDE_0123456789abcdef", "[REDACTED_GITHUB_TOKEN]"],
  ])("redacts the whole of %s, in text and in stored snippets", (key, marker) => {
    expect(redactSensitiveMarkdownContent(`use ${key}, then`)).toBe(`use ${marker}, then`);
    expect(normalizeSnippet(`use ${key}, then`)).toBe(`use ${marker}, then`);
  });

  it("leaves ordinary hyphenated words alone", () => {
    const text = "The task-management-dashboard-refresh and risk-assessment-for-launch notes";
    expect(redactSensitiveMarkdownContent(text)).toBe(text);
  });
});
