import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { TaskExecutor } from "../executor";

const prompt =
  "Create a self-signed certificate with OpenSSL. Save the key as `/app/ssl/server.key` and " +
  "create a file called `ssl/verification.txt` containing the certificate details.";

let workspacePath: string;

function makeExecutor(startedAt: number): Any {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "t1", title: "Task", createdAt: startedAt };
  executor.workspace = { path: workspacePath };
  executor.plan = {
    description: "Plan",
    steps: [{ id: "1", description: "Run openssl", status: "completed", startedAt }],
  };
  executor.getContractPrompt = () => prompt;
  executor.canReadWorkspacePath = () => true;
  return executor;
}

function hasOnDisk(startedAt: number, extensions = [".txt"], trackedWrites = 1): boolean {
  return (TaskExecutor as Any).prototype.hasRequiredArtifactOnDisk.call(
    makeExecutor(startedAt),
    { requiredArtifactExtensions: extensions },
    trackedWrites,
  );
}

beforeEach(() => {
  workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-outputs-"));
});

describe("a requested output a shell command wrote", () => {
  it("counts when the file is there and was written during the run", () => {
    fs.mkdirSync(path.join(workspacePath, "ssl"));
    fs.writeFileSync(path.join(workspacePath, "ssl/verification.txt"), "subject=...\n");
    expect(hasOnDisk(Date.now() - 60_000)).toBe(true);
  });

  it("does not count a file that predates the run", () => {
    fs.mkdirSync(path.join(workspacePath, "ssl"));
    const file = path.join(workspacePath, "ssl/verification.txt");
    fs.writeFileSync(file, "old\n");
    const old = new Date(Date.now() - 86_400_000);
    fs.utimesSync(file, old, old);
    expect(hasOnDisk(Date.now())).toBe(false);
  });

  it("does not count an empty file", () => {
    fs.mkdirSync(path.join(workspacePath, "ssl"));
    fs.writeFileSync(path.join(workspacePath, "ssl/verification.txt"), "");
    expect(hasOnDisk(Date.now() - 60_000)).toBe(false);
  });

  it("does not count when the run wrote nothing itself", () => {
    fs.mkdirSync(path.join(workspacePath, "ssl"));
    fs.writeFileSync(path.join(workspacePath, "ssl/verification.txt"), "subject=...\n");
    expect(hasOnDisk(Date.now() - 60_000, [".txt"], 0)).toBe(false);
  });

  it("does not count when the file is missing", () => {
    expect(hasOnDisk(Date.now() - 60_000)).toBe(false);
  });

  it("needs every requested type, not just one", () => {
    fs.mkdirSync(path.join(workspacePath, "ssl"));
    fs.writeFileSync(path.join(workspacePath, "ssl/verification.txt"), "subject=...\n");
    expect(hasOnDisk(Date.now() - 60_000, [".txt", ".json"])).toBe(false);
  });
});
