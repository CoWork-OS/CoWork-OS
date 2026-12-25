import { describe, expect, it } from "vitest";
import { extractArtifactExtensionsFromText } from "../step-contract";

const modernize = [
  "## Files to Create",
  "1. `/app/analyze_climate_modern.py` - New modernized analysis script",
  "2. `/app/requirements.txt` - Dependency file",
  "## Legacy Code Location",
  "- `/app/climate_analyzer/analyze_climate.py` - Original Python 2 script (DO NOT MODIFY)",
  "- `/app/climate_analyzer/sample_data/climate_data.csv` - Input data with stations 101 and 102",
].join("\n");

describe("a file named only as input", () => {
  it("is not a type the task must produce", () => {
    const extensions = extractArtifactExtensionsFromText(modernize);
    expect(extensions).toContain(".txt");
    expect(extensions).not.toContain(".csv");
  });

  it("still counts when the same line asks for it", () => {
    expect(
      extractArtifactExtensionsFromText("- `report.csv` - New export built from the input data"),
    ).toContain(".csv");
  });

  it.each([
    ["Turn the existing notes into a PDF", ".pdf"],
    ["Convert the provided data.csv to report.pdf", ".pdf"],
    ["Build an Excel spreadsheet from the input data", ".xlsx"],
    ["Prepare a Word document (docx) based on the existing draft", ".docx"],
    ["- `summary.pdf` - Summary of the original report", ".pdf"],
  ])("keeps the output of a request that mentions its input: %s", (text, extension) => {
    expect(extractArtifactExtensionsFromText(text)).toContain(extension);
  });

  it("leaves an ordinary request alone", () => {
    expect(extractArtifactExtensionsFromText("Save the table as `/app/out.csv`.")).toContain(
      ".csv",
    );
  });
});
