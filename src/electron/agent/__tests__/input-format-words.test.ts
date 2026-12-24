import { describe, expect, it } from "vitest";
import { extractArtifactExtensionsFromText } from "../step-contract";

describe("a format word that names an input", () => {
  it("does not make the type a requested output", () => {
    expect(
      extractArtifactExtensionsFromText("Read the CSV file using pandas with UTF-8 encoding"),
    ).toEqual([]);
    expect(extractArtifactExtensionsFromText("Summarize the provided markdown")).toEqual([]);
  });

  it("still counts when the task asks for that type", () => {
    expect(extractArtifactExtensionsFromText("Write the results as a CSV")).toContain(".csv");
    expect(extractArtifactExtensionsFromText("Save a markdown summary")).toContain(".md");
  });

  it("counts when one mention reads and another writes", () => {
    expect(
      extractArtifactExtensionsFromText("Read the input CSV and write a cleaned CSV next to it"),
    ).toContain(".csv");
  });
});
