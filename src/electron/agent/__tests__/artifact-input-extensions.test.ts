import { describe, expect, it } from "vitest";
import {
  extractExplicitOutputRequirements,
  inferRequiredArtifactExtensions,
  stripInputFileReferences,
} from "../executor-completion-utils";

const infer = (prompt: string, title = "Task") => inferRequiredArtifactExtensions(title, prompt);

describe("inferRequiredArtifactExtensions input references", () => {
  it("does not require the formats of files named as inputs", () => {
    expect(
      infer("Build a Live Canvas story page from scene-1.png and clip-1.mp4, then export it."),
    ).not.toContain(".mp4");
    expect(infer("Make an illustrated storybook web page from report.pdf.")).not.toContain(".pdf");
    expect(infer("Create a summary using notes.md and the attached data.csv")).not.toEqual(
      expect.arrayContaining([".md", ".csv"]),
    );
    expect(infer("Turn paper.pdf into an interactive explainer and build it.")).not.toContain(
      ".pdf",
    );
    expect(infer("Generate a chart based on sales.xlsx")).not.toContain(".xlsx");
  });

  it("keeps explicit output files and formats", () => {
    expect(infer("Create report.pdf summarizing this quarter.")).toContain(".pdf");
    expect(infer("Read notes.md and save the summary as summary.md")).toContain(".md");
    expect(infer("Write the findings to findings.csv")).toContain(".csv");
    expect(infer("Create a DOCX report for this quarter.")).toContain(".docx");
    expect(infer("Save the results in results.json")).toContain(".json");
  });

  it("keeps the output when input and output formats differ", () => {
    const extensions = infer("Convert notes.md to a PDF and save it as notes.pdf");
    expect(extensions).toContain(".pdf");
    expect(extensions).not.toContain(".md");
  });

  it.each([
    ["Convert slides.pptx to PDF.", [".pdf"]],
    ["Convert notes.md to a PDF.", [".pdf"]],
    ["Convert orders.csv to an Excel spreadsheet.", [".xlsx"]],
    ["Create a PDF from slides.pptx", [".pdf"]],
    ["Create a DOCX from an existing report.pdf", [".docx"]],
    ["How can I create a presentation?", []],
    ["Do not create a slide deck. Summarize the data here.", []],
    ['Translate "Create a slide deck".', []],
  ] as const)("infers only requested output formats for %s", (prompt, expected) => {
    expect(extractExplicitOutputRequirements("", prompt).extensions).toEqual(expected);
    expect(infer(prompt)).toEqual(expected);
  });

  it("only requires the destination for conversions, including same-format copies", () => {
    expect(
      extractExplicitOutputRequirements("", 'Convert "source notes.md" to "my report.pdf"'),
    ).toEqual({
      extensions: [".pdf"],
      paths: ["my report.pdf"],
      alternatives: [],
    });
    expect(
      extractExplicitOutputRequirements("", "Convert notes.md and save as summary.md").paths,
    ).toEqual(["summary.md"]);
  });

  it.each([
    // #1243: a finished task was reported as partly done because data.txt was not written.
    [
      "I also have a file /app/data.txt that has a bunch of text. Write me data.comp that's " +
        "compressed such that running cat data.comp | /app/decomp gives exactly data.txt.",
      [],
    ],
    ["Write copy.csv so that it is identical to source.csv", ["copy.csv"]],
    ["Write pack.bin, byte-for-byte equal to original.json", []],
    ["Create out.json that matches expected.json", ["out.json"]],
    ["Create a.md and make b.md match a.md", ["a.md", "b.md"]],
    ['Create out.txt whose decoded text equals the file "my notes.txt"', ["out.txt"]],
  ] as const)("does not require a file that a result must equal: %s", (prompt, expected) => {
    const outputs = extractExplicitOutputRequirements("", prompt);
    expect(outputs.paths).toEqual(expected);
    expect(outputs.extensions).toEqual([
      ...new Set(expected.map((file) => file.slice(file.lastIndexOf(".")))),
    ]);
  });

  it.each([
    ["Write the summary to a file whose name is exactly report.md", "report.md"],
    ["Create a report whose filename matches report.md", "report.md"],
    ["Write the results to a file with a name identical to results.json", "results.json"],
    ["Create a report; its path must be equal to out/report.md", "out/report.md"],
    ["Create exactly one file, report.md", "report.md"],
    ["Create a matching report.md", "report.md"],
    ["Write a script that gives totals and save them in totals.csv", "totals.csv"],
  ])("still requires the output named in: %s", (prompt, file) => {
    expect(extractExplicitOutputRequirements("", prompt).paths).toEqual([file]);
  });

  it("still requires an output format the input does not mention", () => {
    const extensions = infer("Create slides.pptx from report.pdf");
    expect(extensions).toContain(".pptx");
    expect(extensions).not.toContain(".pdf");
  });
});

describe("stripInputFileReferences", () => {
  it("removes cited input file names but keeps the verb", () => {
    expect(stripInputFileReferences("build a page from a.png and b.mp4 now")).toBe(
      "build a page from  now",
    );
    expect(stripInputFileReferences("write it based on data.csv")).toBe("write it based on ");
  });

  it("leaves output locations alone", () => {
    const text = "save it in out.md and export to deck.pptx";
    expect(stripInputFileReferences(text)).toBe(text);
  });
});
