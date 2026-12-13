import { describe, expect, it } from "vitest";
import { checkArtifactBrief, readArtifactBrief } from "../brief";

describe("explicit output count", () => {
  it.each([
    ["Create spring.pptx with exactly 3 slides using create_presentation.", "pptx", 3, false],
    ["Please prepare a 10-slide board presentation.", "pptx", 10, false],
    ["Create a deck with 3 slides.", "pptx", 3, false],
    ["Write a PDF in 2 pages", "pdf", 2, false],
    ["Build a workbook containing 5 sheets. Show one month per sheet.", "xlsx", 5, false],
    ["Make a PDF in at most 2 pages.", "pdf", 2, true],
    ["Export a PDF with no more than 1 page.", "pdf", 1, true],
    ["Build a workbook with exactly 4 sheets.", "xlsx", 4, false],
  ] as const)("reads %s", (text, kind, count, maximum) => {
    expect(readArtifactBrief(text)).toMatchObject({ kind, count, maximum });
  });
  it.each([
    "Summarize last quarter's 10-slide presentation.",
    "Make a PDF from a 3-page source report.",
    "Create a deck based on an 8-slide deck.",
    "Make a slide deck with 4–5 slides.",
    "Prepare a presentation of around 10 slides.",
    "Prepare a 3-slide presentation or an 8-slide backup.",
    "Prepare an 8-slide presentation excluding the cover.",
    "Make two PDFs of exactly 3 pages each.",
    'Create a PDF and print the words "exactly 2 pages".',
    "Review the prior example. Create this 3-slide deck.",
    "Build a dashboard with links to exactly 3 pages.",
    "Create a deck. The example had exactly 5 slides.",
    "Create a 3-slide presentation as an example for our design brief.",
    "Prepare notes for a 4-slide presentation.",
    "Create an outline for a 10-slide presentation.",
    "Create a PDF with links to exactly 3 pages.",
    "Create a deck with exactly 3 slides per topic.",
    "Create a deck with 3 slides on costs and a few on other topics.",
    "Create an overview deck with 3 slides.",
    "Make a PDF in 2 pages or more.",
    "Prepare a deck with 5 slides at minimum.",
    "Create a presentation with 4 slides, plus an appendix.",
    "Prepare a 3-slide sample presentation for review.",
    "Write an article on a 3-slide speech. I also need a presentation.",
  ])("declines quotas in %s", (text) => expect(readArtifactBrief(text)).toBeUndefined());
  it("binds a named output and honours an upper bound", () => {
    const brief = readArtifactBrief("Make notes.pdf in at most 2 pages.");
    expect(checkArtifactBrief(brief, "draft.pdf", "pdf", 4)).toBeUndefined();
    expect(checkArtifactBrief(brief, "notes.pdf", "pdf", 1)).toBeUndefined();
    expect(checkArtifactBrief(brief, "notes.pdf", "pdf", undefined)).toBeUndefined();
    expect(checkArtifactBrief(brief, "out/notes.pdf", "pdf", 4)).toEqual({
      code: "requestedCount",
      at: "Maximum 2 pages · Found 4",
    });
  });
});
