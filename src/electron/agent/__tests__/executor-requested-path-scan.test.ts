import { describe, expect, it } from "vitest";
import { TaskExecutor } from "../executor";

function paths(prompt: string): string[] {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "t1", title: "Task" };
  executor.getContractPrompt = () => prompt;
  return (TaskExecutor as Any).prototype.getRequestedFilePaths.call(executor);
}

describe("files the request names", () => {
  it("includes a type the document scan does not know", () => {
    expect(
      paths("Write /app/merged_users.parquet and /app/conflicts.json with the merged records."),
    ).toEqual(expect.arrayContaining(["/app/merged_users.parquet", "/app/conflicts.json"]));
  });

  it("keeps a plain document path", () => {
    expect(paths("Save the summary to report.md.")).toContain("report.md");
  });

  it("gives nothing when the request names no file", () => {
    expect(paths("Explain how the merge should resolve conflicts.")).toEqual([]);
  });
});
