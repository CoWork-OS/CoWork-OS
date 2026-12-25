import { describe, expect, it } from "vitest";
import { TaskExecutor } from "../executor";
import { stepReadsOnlyImages } from "../step-image-inputs";

describe("stepReadsOnlyImages", () => {
  it.each([
    ["Read /app/code.png to recover the pseudocode", []],
    ["Inspect `shots/a.JPG` and `shots/b.webp`", undefined],
    ["Implement /app/code.png in /app/solution.py", ["solution.py"]],
  ])("is true for %s", (description, outputs) => {
    expect(stepReadsOnlyImages({ description, outputs })).toBe(true);
  });

  it.each([
    ["Read README.md and code.png", []],
    ["Read notes.txt", []],
    ["Read logo.svg", []],
    ["Look at the picture", []],
    ["Draw chart.png", ["chart.png"]],
  ])("is false for %s", (description, outputs) => {
    expect(stepReadsOnlyImages({ description, outputs })).toBe(false);
  });
});

describe("the tools a plan requires for an image", () => {
  const declared = (description: string, requiredTools: string[]) => {
    const executor: Any = Object.create(TaskExecutor.prototype);
    return Array.from(
      executor.getDeclaredRequiredTools({
        id: "1",
        description,
        outputs: [],
        requiredTools,
        status: "pending",
      }),
    );
  };

  it("drops read_file, which cannot open one, and keeps the rest", () => {
    const step = "Read /app/code.png to recover the pseudocode";
    expect(declared(step, ["read_file"])).toEqual([]);
    expect(declared(step, ["read_file", "analyze_image"])).toEqual(["analyze_image"]);
  });

  it("keeps read_file for a text file", () => {
    expect(declared("Read /app/spec.md", ["read_file"])).toEqual(["read_file"]);
  });
});
