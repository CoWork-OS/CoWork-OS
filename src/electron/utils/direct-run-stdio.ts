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

/** The direct runner flag of `cowork mcp serve --memory`: stdout carries MCP messages only. */
export const MEMORY_MCP_SERVE_FLAG = "--memory-mcp-serve";

/**
 * The reserved writer is kept on globalThis, not in this module: an installed `cowork` loads two
 * compiled copies of this file in one process (dist/electron from main.ts, then dist/cli from
 * direct-run). The second copy must find the writer the first one reserved; reserving again
 * would capture the already redirected stdout and send every reply to stderr.
 */
const PROTOCOL_STDOUT = Symbol.for("cowork.direct-run.protocol-stdout");
const shared = globalThis as { [PROTOCOL_STDOUT]?: (line: string) => void };

export function isDirectMemoryMcpServe(argv: readonly string[]): boolean {
  return (
    argv.includes(MEMORY_MCP_SERVE_FLAG) &&
    (argv.includes("--cowork-cli-direct-run") || path.basename(argv[1] ?? "") === "direct-run.js")
  );
}

/**
 * For `cowork mcp serve --memory` (MCP over stdio), keep the real stdout for protocol lines and
 * send everything else the process prints (console, stray writes) to stderr, before any
 * database or provider import can log.
 */
export function reserveStdoutForProtocol(
  argv: readonly string[],
  target: Pick<Console, "log" | "info" | "debug" | "error">,
  stdout: Pick<NodeJS.WriteStream, "write"> = process.stdout,
  stderr: Pick<NodeJS.WriteStream, "write"> = process.stderr,
): void {
  if (!isDirectMemoryMcpServe(argv) || shared[PROTOCOL_STDOUT]) return;
  const realWrite = stdout.write.bind(stdout) as (chunk: string) => boolean;
  shared[PROTOCOL_STDOUT] = (line) => {
    realWrite(line);
  };
  stdout.write = stderr.write.bind(stderr) as NodeJS.WriteStream["write"];
  target.log = target.error;
  target.info = target.error;
  target.debug = target.error;
}

/** The protocol writer reserved above, or null when stdout was not reserved. */
export function protocolStdoutWriter(): ((line: string) => void) | null {
  return shared[PROTOCOL_STDOUT] ?? null;
}

reserveStdoutForProtocol(process.argv, console);
