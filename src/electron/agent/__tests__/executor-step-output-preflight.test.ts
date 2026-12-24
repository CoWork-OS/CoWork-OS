import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { TaskExecutor } from "../executor";

let workspacePath: string;

function classify(step: Any, candidate: string): Any {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "t1", title: "Task" };
  executor.workspace = { path: workspacePath };
  executor.canReadWorkspacePath = () => true;
  executor.getContractPrompt = () => "Build the polyglot file.";
  executor.getEffectiveVerificationArtifactPathPolicy = () => "strict";
  return (TaskExecutor as Any).prototype.classifyVerificationArtifactPathDecision.call(
    executor,
    step,
    candidate,
  );
}

const compileStep = {
  id: "3",
  kind: "verification",
  description:
    "Compile and run the same file with both `rustc` and `g++ -x c++`, checking the output.",
  outputs: ["polyglot/main", "polyglot/cmain"],
};

beforeEach(() => {
  workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-preflight-"));
});

describe("a path the step itself produces", () => {
  it("is not required to exist before the step runs", () => {
    expect(classify(compileStep, "polyglot/main")).toBeNull();
  });

  it("is still checked when the step does not list it as an output", () => {
    const decision = classify({ ...compileStep, outputs: [] }, "polyglot/main");
    expect(decision?.exists).toBe(false);
    expect(decision?.role).toBe("inspect_existing");
  });

  it("is reported as present once it is there", () => {
    fs.mkdirSync(path.join(workspacePath, "polyglot"));
    fs.writeFileSync(path.join(workspacePath, "polyglot/main"), "binary");
    expect(classify(compileStep, "polyglot/main")?.exists).toBe(true);
  });
});
