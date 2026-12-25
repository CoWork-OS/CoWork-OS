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
});

describe("a file named in a sample command's redirect", () => {
  it("is not a deliverable", () => {
    const extensions = extractArtifactExtensionsFromText(
      "Write a program `extract.js` that, when run with `node extract.js /app/a.out > out.json`, prints the values.",
    );
    expect(extensions).not.toContain(".json");
  });

  it("leaves a plainly requested file alone", () => {
    expect(extractArtifactExtensionsFromText("Save the result to `out.json`.")).toContain(".json");
  });
});
