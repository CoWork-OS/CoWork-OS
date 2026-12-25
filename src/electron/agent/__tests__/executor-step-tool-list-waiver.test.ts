import { describe, expect, it } from "vitest";

import { TaskExecutor } from "../executor";

function contractWith(tools: string[]) {
  return { requiredTools: new Set(tools) } as Any;
}

function executor() {
  const instance: Any = Object.create(TaskExecutor.prototype);
  return instance;
}

describe("required tools the plan only guessed at", () => {
  it("waives a command the step tried once the step has made its change", () => {
    const missing = executor().getMissingRequiredTools(
      contractWith(["run_command", "edit_file"]),
      new Set(["edit_file"]),
      false,
      true,
      new Set(["run_command"]),
    );

    expect(missing).toEqual([]);
  });

  it("still demands a command the step never tried", () => {
    const missing = executor().getMissingRequiredTools(
      contractWith(["run_command", "edit_file"]),
      new Set(["edit_file"]),
      false,
      true,
      new Set<string>(),
    );

    expect(missing).toEqual(["run_command"]);
  });

  it("waives a look at a file the step never had to take", () => {
    const missing = executor().getMissingRequiredTools(
      contractWith(["get_file_info", "write_file"]),
      new Set(["write_file"]),
      false,
      true,
    );

    expect(missing).toEqual([]);
  });

  it("still demands a tool that reaches outside the workspace", () => {
    const missing = executor().getMissingRequiredTools(
      contractWith(["gmail_action", "write_file"]),
      new Set(["write_file"]),
      false,
      true,
    );

    expect(missing).toEqual(["gmail_action"]);
  });

  it("still demands a tool that drives an app", () => {
    const missing = executor().getMissingRequiredTools(
      contractWith(["application_operation", "edit_file"]),
      new Set(["edit_file"]),
      false,
      true,
      new Set(["edit_file"]),
    );

    expect(missing).toEqual(["application_operation"]);
  });

  it("still demands the tool that makes the change", () => {
    const missing = executor().getMissingRequiredTools(
      contractWith(["run_command", "write_file"]),
      new Set(["run_command"]),
      false,
      false,
    );

    expect(missing).toEqual(["write_file"]);
  });

  it("still demands a command while the step has made no change", () => {
    const missing = executor().getMissingRequiredTools(
      contractWith(["run_command"]),
      new Set<string>(),
      false,
      false,
      new Set(["run_command"]),
    );

    expect(missing).toEqual(["run_command"]);
  });

  it("leaves the prior-mutation waiver as it was", () => {
    const missing = executor().getMissingRequiredTools(
      contractWith(["write_file", "run_command"]),
      new Set<string>(),
      true,
      false,
    );

    expect(missing).toEqual(["run_command"]);
  });
});
