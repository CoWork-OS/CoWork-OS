import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProjectMarkdown } from "../ProjectRevisionReview";
import { bytePage, renderReviewBytes, verifyReviewBytes } from "../project-review-content";

const text = "# Update\nПривет, Lisboa!\n";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const revision = {
  projectId: "project",
  runId: "run",
  taskKey: "brief",
  taskId: "task",
  artifactId: "artifact",
  path: "brief.md",
  sha256: sha256(text),
};
const preview = (s = text) => ({
  reviewedSha256: sha256(s),
  changed: s !== text,
  check: "check dates",
  history: [],
  content: { bytes: new TextEncoder().encode(s), reviewId: "review" },
});

describe("project revision rendering", () => {
  it("verifies and renders the same private copy of the exact source", async () => {
    const result = preview();
    const pending = verifyReviewBytes(revision, result);
    result.content.bytes.fill(0);
    const bytes = await pending;
    expect(await renderReviewBytes(revision.path, bytes)).toEqual({ kind: "markdown", text });
    expect(await renderReviewBytes("brief.txt", bytes)).toEqual({ kind: "text", text });
  });
  it("requires explicit selection of different bytes and refuses transport changes", async () => {
    const replacement = preview(text + "Changed");
    await expect(verifyReviewBytes(revision, replacement)).rejects.toThrow("selected revision");
    await expect(
      verifyReviewBytes(revision, { ...replacement, changed: false }, replacement.reviewedSha256),
    ).rejects.toThrow("selected revision");
    await expect(
      verifyReviewBytes(
        revision,
        { ...replacement, issue: "missing text" },
        replacement.reviewedSha256,
      ),
    ).rejects.toThrow("selected revision");
    const bytes = await verifyReviewBytes(revision, replacement, replacement.reviewedSha256);
    expect(bytes).toEqual(replacement.content.bytes);
    replacement.content.bytes[0]++;
    await expect(
      verifyReviewBytes(revision, replacement, replacement.reviewedSha256),
    ).rejects.toThrow("in transit");
  });
  it("displays external references as inert text and never mounts embedded markup", () => {
    const html = renderToStaticMarkup(
      createElement(ProjectMarkdown, {
        text: [
          "# Brief",
          "[budget](https://example.test/plan)",
          "![tracker](https://example.test/load)",
          "<script>unsafe()</script>",
          '<iframe src="https://example.test/frame"></iframe>',
        ].join("\n\n"),
      }),
    );
    expect(html).toContain("<h1>Brief</h1>");
    expect(html).toContain("Show source");
    expect(html).toContain("budget");
    expect(html).toContain("https://example.test/load");
    expect(html).not.toMatch(/<(a|img|script|iframe|link)\b/i);
  });
  it("paginates raw bytes without truncating the last page", async () => {
    const bytes = new Uint8Array(1025);
    bytes[1024] = 65;
    expect(await renderReviewBytes("output.bin", bytes)).toEqual({ kind: "binary", bytes });
    expect(bytePage(bytes, 0).split("\n")).toHaveLength(64);
    expect(bytePage(bytes, 1)).toMatch(/^00000400  41 +A$/);
  });
});
