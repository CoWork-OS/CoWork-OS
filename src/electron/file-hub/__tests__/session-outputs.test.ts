import * as path from "node:path";
import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import { filesMadeBySession, isLibraryOutput, resultsNamedInAnswer } from "../session-outputs";

const ROOT = path.resolve("/work/project");

function made(...writes: [string, Record<string, unknown>][]): string[] {
  const events = writes.map(
    ([legacyType, payload], index) =>
      ({
        id: `e${index}`,
        taskId: "t",
        timestamp: index + 1,
        type: "timeline_step_updated",
        legacyType,
        payload,
      }) as unknown as TaskEvent,
  );
  return filesMadeBySession(events, ROOT).map(({ file }) =>
    path.relative(ROOT, file).split(path.sep).join("/"),
  );
}

describe("files the Library lists", () => {
  it.each(["report.docx", "out/Budget 2026.XLSX", "notes.md", "site/index.html", "film.mp4"])(
    "lists the result %s",
    (file) => expect(isLibraryOutput(file)).toBe(true),
  );

  it.each([
    "src/index.ts",
    "package.json",
    "requirements-dev.txt",
    ".github/README.md",
    ".cowork/tmp/page.png",
    "node_modules/pkg/README.md",
    "tmp/draft.docx",
    "report",
    "certs/server.key",
  ])("leaves out %s", (file) => expect(isLibraryOutput(file)).toBe(false));
});

describe("files a session made", () => {
  it("takes what tools say they wrote, once per file, in the order of the last write", () => {
    expect(
      made(
        ["file_created", { path: "report.md", existed: false }],
        ["file_created", { path: "plan.xlsx", type: "spreadsheet" }],
        ["file_created", { path: "docs", type: "directory" }],
        ["artifact_created", { path: path.join(ROOT, "deck.pptx") }],
        ["file_modified", { path: "report.md" }],
      ),
    ).toEqual(["plan.xlsx", "deck.pptx", "report.md"]);
  });

  it("leaves out files that were there before, files elsewhere and web addresses", () => {
    expect(
      made(
        ["file_created", { path: "README.md", existed: true }],
        ["file_modified", { path: "handbook.docx" }],
        ["file_created", { path: "../other/report.pdf" }],
        ["file_created", { path: "/etc/report.pdf" }],
        ["artifact_created", { path: "https://example.com/report.pdf" }],
      ),
    ).toEqual([]);
  });

  it("follows a file that is renamed", () => {
    expect(
      made(
        ["file_created", { path: "draft.docx" }],
        ["file_modified", { action: "rename", from: "draft.docx", to: "final/Offer.docx" }],
        ["file_modified", { action: "rename", from: "theirs.docx", to: "moved.docx" }],
      ),
    ).toEqual(["final/Offer.docx"]);
  });

  it("counts a copy only when it comes from a working folder or is changed afterwards", () => {
    expect(
      made(
        ["file_created", { path: "same.pdf", copiedFrom: "input.pdf" }],
        ["file_created", { path: "chart.png", copiedFrom: ".cowork/tmp/chart.png" }],
        ["file_created", { path: "offer-v2.docx", copiedFrom: "offer.docx" }],
        ["file_modified", { path: "offer-v2.docx" }],
      ),
    ).toEqual(["chart.png", "offer-v2.docx"]);
  });
});

describe("results a command made", () => {
  const changed = (file: string, modifiedAt = 1, earlier = false) => ({
    file: path.join(ROOT, file),
    modifiedAt,
    earlier,
  });
  const named = (answer: string, ...files: ReturnType<typeof changed>[]) =>
    resultsNamedInAnswer(answer, files, ROOT).map((file) =>
      path.relative(ROOT, file).split(path.sep).join("/"),
    );

  it("takes the results the answer names and not the pieces", () => {
    expect(
      named(
        "The report is in `out/summary.pdf`, made by build.py.",
        changed("out/summary.pdf"),
        changed("out/page-1.png"),
        changed("build.py"),
        changed("old.pdf", 1, true),
      ),
    ).toEqual(["out/summary.pdf"]);
  });

  it("tells files with one name apart by their path, or takes the newest", () => {
    const files = [changed("a/index.html", 5), changed("b/index.html", 9)];
    expect(named("Open a/index.html", ...files)).toEqual(["a/index.html"]);
    expect(named("Open index.html", ...files)).toEqual(["b/index.html"]);
  });
});
