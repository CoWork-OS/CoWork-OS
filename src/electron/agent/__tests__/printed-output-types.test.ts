import { describe, expect, it } from "vitest";
import { extractArtifactExtensionsFromText } from "../step-contract";

describe("a format the run only prints", () => {
  it("is not a file the task must save", () => {
    expect(
      extractArtifactExtensionsFromText(
        "Verify: `node extract.js /app/a.out` produces valid JSON whose keys are numeric addresses.",
      ),
    ).not.toContain(".json");
    expect(extractArtifactExtensionsFromText("Print the table as CSV to stdout")).not.toContain(
      ".csv",
    );
  });

  it("still counts when the task saves it", () => {
    expect(extractArtifactExtensionsFromText("Write a JSON file with the results")).toContain(
      ".json",
    );
    expect(extractArtifactExtensionsFromText("Save the table as CSV")).toContain(".csv");
  });

  it.each([
    "when run it will extract the values and output the memory values as a JSON object",
    "Produce JSON to stdout",
    "Write the rows as CSV to standard output",
  ])("is not a file when the data is only shown: %s", (text) => {
    expect(extractArtifactExtensionsFromText(text)).toEqual([]);
  });

  it.each([
    ["Produce a CSV of all users", ".csv"],
    ["Produce a markdown report", ".md"],
    ["Produce a JSON report of the findings", ".json"],
    ["Output a CSV with one row per user", ".csv"],
    ["Output the results as JSON", ".json"],
    ["Convert the provided notes to JSON", ".json"],
    ["Print a summary and produce a CSV", ".csv"],
    ["Produce a CSV of users and print the totals to stdout", ".csv"],
  ])("still counts when nothing says it is only shown: %s", (text, extension) => {
    expect(extractArtifactExtensionsFromText(text)).toContain(extension);
  });
});

describe("a file named in a sample command's redirect", () => {
  it("is not a deliverable", () => {
    const extensions = extractArtifactExtensionsFromText(
      "Write a program `extract.js` that, when run with `node extract.js /app/a.out > out.json`, prints the values.",
    );
    expect(extensions).not.toContain(".json");
  });

  it("still counts when the task orders the command", () => {
    expect(extractArtifactExtensionsFromText("Run `sort a.txt > b.csv`.")).toContain(".csv");
    expect(extractArtifactExtensionsFromText("Clean it, then run `sort a.txt > b.csv`")).toContain(
      ".csv",
    );
    expect(
      extractArtifactExtensionsFromText("Create the report with `gen.sh > report.csv`"),
    ).toContain(".csv");
  });

  it("leaves a plainly requested file alone", () => {
    expect(extractArtifactExtensionsFromText("Save the result to `out.json`.")).toContain(".json");
  });
});
