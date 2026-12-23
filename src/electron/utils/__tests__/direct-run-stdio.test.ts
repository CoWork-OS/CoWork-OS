import { describe, expect, it, vi } from "vitest";
import { routeDirectJsonDiagnostics } from "../direct-run-stdio";

describe("direct CLI output before application startup", () => {
  it.each([
    ["macOS app", ["electron", "app", "--cowork-cli-direct-run", "--tasks-attach", "--json"]],
    ["Node", ["node", "/app/dist/cli/cli/direct-run.js", "--json"]],
  ] as const)("keeps %s diagnostics off the JSON stream", (_entry, argv) => {
    const stdout = vi.fn();
    const stderr = vi.fn();
    const target = { log: stdout, info: stdout, debug: stdout, error: stderr };
    routeDirectJsonDiagnostics(argv, target);
    target.log("provider initialized");
    target.info("database worker ready");
    target.debug("debug enabled");
    expect(stdout).not.toHaveBeenCalled();
    expect(stderr.mock.calls).toEqual([
      ["provider initialized"],
      ["database worker ready"],
      ["debug enabled"],
    ]);
  });

  it.each([
    ["desktop", ["electron", "app", "--json"]],
    ["other script", ["node", "other.js", "--json"]],
    ["interactive CLI", ["electron", "app", "--cowork-cli-direct-run", "--tasks-attach"]],
  ] as const)("leaves %s output alone", (_entry, argv) => {
    const stdout = vi.fn();
    const stderr = vi.fn();
    const target = { log: stdout, info: stdout, debug: stdout, error: stderr };
    routeDirectJsonDiagnostics(argv, target);
    target.log("ordinary output");
    expect(stdout).toHaveBeenCalledOnce();
    expect(stderr).not.toHaveBeenCalled();
  });
});
