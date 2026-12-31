import { describe, expect, it } from "vitest";
import { stepActionForTool, summarizeStepActions } from "../step-run-summary";

const summarize = (...calls: Array<[tool: string, file?: string]>) =>
  summarizeStepActions(calls.map(([tool, file]) => stepActionForTool(tool, file)));

describe("summarizeStepActions", () => {
  it("counts what was done, changes first", () => {
    expect(
      summarize(
        ["run_command"],
        ["read_file", "/w/a.ts"],
        ["read_file", "/w/b.ts"],
        ["grep"],
        ["edit_file", "/w/a.ts"],
        ["edit_file", "/w/b.ts"],
        ["run_command"],
      ),
    ).toEqual({
      label: "Edited 2 files, explored 2 files, 1 search, ran 2 commands",
      icon: "write",
    });
  });

  it("names a single file, and counts it once however its path is written", () => {
    expect(summarize(["edit_file", "/w/src/a.ts"], ["edit_file", "src/a.ts"])?.label).toBe(
      "Edited a.ts",
    );
    expect(summarize(["read_file", "C:\\w\\a.ts"])?.label).toBe("Read a.ts");
    expect(summarize(["edit_file", "/w/a.ts"], ["edit_file", "/w/ba.ts"])?.label).toBe(
      "Edited 2 files",
    );
  });

  it("calls a new file that was changed again one new file", () => {
    expect(summarize(["write_file", "/w/a.ts"], ["edit_file", "a.ts"])?.label).toBe("Created a.ts");
  });

  it("keeps a denied request in sight", () => {
    const actions = [{ kind: "denied" } as const, stepActionForTool("run_command")];
    expect(summarizeStepActions(actions)?.label).toBe("Ran 1 command, 1 request denied");
  });

  it("says how many commands failed", () => {
    const command = (failed = false) => ({ kind: "command", failed }) as const;
    expect(summarizeStepActions([command(), command(true), command()])?.label).toBe(
      "Ran 3 commands, 1 failed",
    );
    expect(summarizeStepActions([command(true)])?.label).toBe("1 command failed");
  });

  it("names a command that was all the agent did", () => {
    const command = { kind: "command", label: "Ran npm test" } as const;
    expect(summarizeStepActions([command])).toEqual({ label: "Ran npm test", icon: "command" });
    expect(summarizeStepActions([command, command])?.label).toBe("Ran 2 commands");
    expect(summarizeStepActions([command, stepActionForTool("edit_file", "/w/a.ts")])?.label).toBe(
      "Edited a.ts, ran 1 command",
    );
  });

  it("names what did not work only when nothing else is left to say", () => {
    const failed = { kind: "failed", label: "Couldn't read a.ts", icon: "read" } as const;
    expect(summarizeStepActions([failed])).toEqual({ label: "Couldn't read a.ts", icon: "read" });
    expect(summarizeStepActions([failed, failed])?.label).toBe("2 steps failed");
    expect(summarizeStepActions([failed, stepActionForTool("read_file", "/w/a.ts")])?.label).toBe(
      "Read a.ts",
    );
  });

  it("says nothing when nothing has a name", () => {
    expect(summarizeStepActions([])).toBeUndefined();
  });
});
