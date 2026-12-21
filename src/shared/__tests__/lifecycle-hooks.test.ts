import { describe, expect, it } from "vitest";
import {
  hookMatchesFile,
  hookMatchesTool,
  lifecycleHookCanonical,
  parseLifecycleHooks,
} from "../lifecycle-hooks";

describe("lifecycle hooks file", () => {
  it("keeps valid hooks and counts the rest", () => {
    const bell = String.fromCharCode(7);
    const { hooks, skipped } = parseLifecycleHooks({
      hooks: [
        {
          event: "before_tool",
          match: "run_command",
          command: " ./check.sh ",
          timeoutSeconds: 500,
        },
        { event: "session_end", command: "npm test" },
        { event: "before_finish", command: "npm run lint", timeoutSeconds: 60 },
        { event: "nope", command: "x" },
        { event: "after_tool", command: "" },
        { event: "after_tool", command: `echo hi${bell}` },
        { event: "after_tool", command: "echo a\nrm -rf /" },
      ],
    });
    expect(hooks).toEqual([
      { event: "before_tool", match: "run_command", command: "./check.sh", timeoutSeconds: 120 },
      { event: "session_end", command: "npm test", timeoutSeconds: 30 },
      { event: "before_finish", command: "npm run lint", timeoutSeconds: 60 },
    ]);
    expect(skipped).toBe(4);
    expect(parseLifecycleHooks("garbage")).toEqual({ hooks: [], skipped: 0 });
  });

  it("covers the whole hook in what is approved", () => {
    const hook = { event: "session_end" as const, command: "npm test", timeoutSeconds: 30 };
    expect(lifecycleHookCanonical(hook)).not.toBe(
      lifecycleHookCanonical({ ...hook, timeoutSeconds: 31 }),
    );
    expect(lifecycleHookCanonical(hook)).not.toBe(lifecycleHookCanonical({ ...hook, match: "x" }));
  });

  it("matches tools and files with wildcards", () => {
    expect(hookMatchesTool({}, "anything")).toBe(true);
    expect(hookMatchesTool({ match: "browser_*" }, "browser_click")).toBe(true);
    expect(hookMatchesTool({ match: "run_command" }, "run_commands")).toBe(false);
    expect(hookMatchesFile({ match: "*.ts" }, "src/a/b.ts")).toBe(true);
    expect(hookMatchesFile({ match: "src/**/*.ts" }, "src/a/b.ts")).toBe(true);
    expect(hookMatchesFile({ match: "src/*.ts" }, "src/a/b.ts")).toBe(false);
    expect(hookMatchesFile({ match: "*.ts" }, "src/a/b.tsx")).toBe(false);
  });
});
