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

  it("says nothing when nothing has a name", () => {
    expect(summarizeStepActions([])).toBeUndefined();
  });
});
