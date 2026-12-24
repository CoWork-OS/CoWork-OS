import { describe, expect, it } from "vitest";
import { TaskExecutor } from "../executor";

function groups(prompt: string): string[][] {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "t1", title: "Task" };
  executor.getContractPrompt = () => prompt;
  return (TaskExecutor as Any).prototype.getAlternativeArtifactExtensionGroups.call(executor);
}

describe("file types the request offers as a choice", () => {
  it("groups the types of an either-or request", () => {
    expect(
      groups(
        "Create `/app/analyze_climate_modern.py` and `/app/requirements.txt` OR `/app/pyproject.toml`.",
      ),
    ).toEqual([[".txt", ".toml"]]);
  });

  it("gives nothing when both files are asked for", () => {
    expect(groups("Create /app/report.md and /app/summary.txt.")).toEqual([]);
  });

  it("gives nothing when only one file is asked for", () => {
    expect(groups("Create /app/report.md.")).toEqual([]);
  });

  it("works without backticks and for the same type twice", () => {
    expect(groups("Create /app/requirements.txt OR /app/pyproject.toml")).toEqual([
      [".txt", ".toml"],
    ]);
    expect(groups("Write a.txt or b.txt")).toEqual([]);
  });
});
