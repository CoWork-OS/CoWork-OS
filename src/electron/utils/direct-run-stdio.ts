import path from "node:path";

export function isDirectJsonRun(argv: readonly string[]): boolean {
  return (
    argv.includes("--json") &&
    (argv.includes("--cowork-cli-direct-run") || path.basename(argv[1] ?? "") === "direct-run.js")
  );
}

/** JSON is written explicitly to stdout. Route diagnostics before provider and
 * database imports can log, including when the direct runner enters via Electron. */
export function routeDirectJsonDiagnostics(
  argv: readonly string[],
  target: Pick<Console, "log" | "info" | "debug" | "error">,
): void {
  if (!isDirectJsonRun(argv)) return;
  target.log = target.error;
  target.info = target.error;
  target.debug = target.error;
}

routeDirectJsonDiagnostics(process.argv, console);
