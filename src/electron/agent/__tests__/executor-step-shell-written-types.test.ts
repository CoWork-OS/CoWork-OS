import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { TaskExecutor } from "../executor";

let workspacePath: string;

function available(required: string[], trackedWrites: number, prompt: string): string[] {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "t1", title: "Task" };
  executor.workspace = { path: workspacePath };
  executor.canReadWorkspacePath = () => true;
  executor.getContractPrompt = () => prompt;
  executor.getRunStartedAtForOutputs = () => Date.now() - 60_000;
  return (TaskExecutor as Any).prototype.getRequestedArtifactExtensionsOnDisk.call(
    executor,
    required,
    trackedWrites,
  );
}

const prompt = "Create a file called `ssl/verification.txt` containing the certificate facts.";

beforeEach(() => {
  workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-step-types-"));
  fs.mkdirSync(path.join(workspacePath, "ssl"));
});

function writeVerification(): void {
  fs.writeFileSync(path.join(workspacePath, "ssl/verification.txt"), "subject=...");
}

describe("a requested file a command wrote", () => {
  it("counts for the step's required types", () => {
    writeVerification();
    expect(available([".txt"], 2, prompt)).toEqual([".txt"]);
  });

  it("does not count when the run wrote nothing", () => {
    writeVerification();
    expect(available([".txt"], 0, prompt)).toEqual([]);
  });

  it("does not count when the file is not there", () => {
    expect(available([".txt"], 2, prompt)).toEqual([]);
  });

  it("does not count a file left over from before the run", () => {
    writeVerification();
    const old = Date.now() - 600_000;
    fs.utimesSync(path.join(workspacePath, "ssl/verification.txt"), old / 1000, old / 1000);
    expect(available([".txt"], 2, prompt)).toEqual([]);
  });

  it("leaves a type the request never named alone", () => {
    writeVerification();
    expect(available([".pdf"], 2, prompt)).toEqual([]);
  });
});
