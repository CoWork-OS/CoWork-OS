#!/usr/bin/env node

import { roomUsage, roomCommand } from "./room-command";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { Methods } from "../electron/control-plane/protocol";
import type { SessionHandoffExportResult, SessionHandoffImportResult } from "../shared/types";
import {
  WEB_USAGE,
  formatBrowserAppStatus,
  isWebSubcommand,
  linkLifetime,
  openSignInLinkPrivately,
  parseSignInLink,
  type BrowserAppStatusPayload,
} from "./browser-app-command";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { API_KEY_STDIN_FLAG, sendApiKey } from "./api-key-handoff";
import { ControlPlaneClient, ControlPlaneRequestError } from "./control-plane-client";
import {
  createDefaultConfig,
  loadCliConfig,
  removeProfileToken,
  resolveConnection,
  saveCliConfig,
  upsertProfile,
  type CliConfig,
  type ResolvedConnection,
} from "./config-store";
import {
  buildTaskTitle,
  extractArrayPayload,
  formatApproval,
  formatTask,
  formatWorkspace,
  printJson,
  printJsonLine,
  type ApprovalLike,
  type TaskLike,
  type WorkspaceLike,
} from "./format";
import { classifyRunOutcome } from "../shared/run-outcome";
import { followRemoteTask } from "./follow-task";
import { buildRemoteRunModelPin } from "./run-model-pin";
import {
  assertEffortSupported,
  resolveRunModelSettings,
  type RunModelFlags,
} from "./run-model-options";
import { COMMAND_AUTO_APPROVE_USAGE } from "./command-auto-approve";
import { discoverLocalControlPlane } from "./local-control-plane-discovery";
import { loadDrillFixture, replayInterruptDrill, runLiveInterruptDrill } from "./drill";
import {
  compareInterruptDrill,
  renderInterruptDrillReport,
  type InterruptDrillReport,
} from "../shared/interrupt-drill";
import {
  buildDirectRuntimeLaunch,
  forwardSignalsToChild,
  resolveChildProcessExitCode,
  type DirectRuntime,
} from "./direct-runtime";
import { promptMarker, renderWelcomeScreen } from "./terminal-ui";

type Payload = Record<string, unknown>;

interface ParsedArgs {
  command: string;
  rest: string[];
  flags: Map<string, string | boolean>;
}

interface CommandContext {
  parsed: ParsedArgs;
  config: CliConfig;
  connection: ResolvedConnection;
  json: boolean;
  discoveryError?: string;
  discoverySource?: string;
  autoDiscovered?: boolean;
}

const VALUE_FLAGS = new Set([
  // cowork handoff
  "--task",
  "--out",
  "--environment",
  "--agent",
  "--expect-review",
  "--apply-checkout",
  // cowork pact
  "--domain",
  "--card-url",
  "--business",
  "--message",
  "--effect",
  "--scope",
  "--conversation",
  "--reconcile",
  "--revision-hash",
  "--url",
  "--token",
  "--profile",
  "--device-name",
  "--workspace-id",
  "--workspace",
  "--cwd",
  "--timeout-ms",
  "--effort",
  "--context-window",
  "--max-output-tokens",
  "--trajectory",
  "--limit",
  "--model",
  "--api-key",
  "--base-url",
  "--provider",
  "--name",
  "--title",
  "--permission-mode",
  "--access-profile",
  "--session-id",
  "--days",
  "--older-than",
  "--newer-than",
  "--after",
  "--before",
  "--source",
  "--end-reason",
  "--min-tokens",
  "--max-tokens",
  "--min-cost",
  "--max-cost",
  "--output",
  "--query",
  "--category",
  "--tool",
  "--rule-id",
  "--task-id",
  "--transport",
  "--command",
  "--format",
]);

const METHODS = {
  HEALTH: "health",
  STATUS: "status",
  CONFIG_GET: "config.get",
  LLM_CONFIGURE: "llm.configure",
  WORKSPACE_LIST: "workspace.list",
  WORKSPACE_CREATE: "workspace.create",
  TASK_CREATE: "task.create",
  TASK_CANCEL: "task.cancel",
  TASK_LIST: "task.list",
  APPROVAL_LIST: "approval.list",
  APPROVAL_RESPOND: "approval.respond",
  AGENT_SECURITY_STATUS: "security.status",
  AGENT_SECURITY_FINDINGS_LIST: "security.findings.list",
  AGENT_SECURITY_FINDING_UPDATE: "security.finding.update",
  AGENT_SECURITY_DECISIONS_LIST: "security.decisions.list",
  AGENT_SECURITY_INVENTORY_LIST: "security.inventory.list",
  AGENT_SECURITY_INVENTORY_REFRESH: "security.inventory.refresh",
  AGENT_SECURITY_SCAN: "security.scan",
  AGENT_SECURITY_RULES_CHECK: "security.rules.check",
  AGENT_SECURITY_HOOK_STATUS: "security.hook.status",
  AGENT_SECURITY_HOOK_INSTALL: "security.hook.install",
  AGENT_SECURITY_HOOK_UNINSTALL: "security.hook.uninstall",
  AGENT_SECURITY_CASE_BUILD: "security.case.build",
  AGENT_SECURITY_CASE_VERIFY: "security.case.verify",
  AGENT_SECURITY_PRUNE: "security.prune",
} as const;

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed.command === "help" || hasFlag(parsed, "--help") || hasFlag(parsed, "-h")) {
    usage();
    return 0;
  }
  if (hasFlag(parsed, "--version") || hasFlag(parsed, "-v")) {
    const config = loadCliConfig();
    const baseConnection = resolveConnection({
      config,
      profile: getFlag(parsed, "--profile"),
      url: getFlag(parsed, "--url"),
      token: getFlag(parsed, "--token"),
    });
    return version({
      parsed,
      config,
      connection: baseConnection,
      json: hasFlag(parsed, "--json"),
    });
  }
  if (!parsed.command) {
    return interactive(argv);
  }

  const config = loadCliConfig();
  const baseConnection = resolveConnection({
    config,
    profile: getFlag(parsed, "--profile"),
    url: getFlag(parsed, "--url"),
    token: getFlag(parsed, "--token"),
  });
  const { connection, discoveryError, discoverySource, autoDiscovered } =
    resolveConnectionWithLocalDiscovery(baseConnection, parsed);
  const ctx: CommandContext = {
    parsed,
    config,
    connection,
    discoveryError,
    discoverySource,
    autoDiscovered,
    json: hasFlag(parsed, "--json"),
  };

  try {
    switch (parsed.command) {
      case "version":
      case "--version":
      case "-v":
        return await version(ctx);
      case "status":
        return await status(ctx);
      case "doctor":
        return await doctor(ctx);
      case "login":
        return login(ctx);
      case "logout":
        return logout(ctx);
      case "whoami":
        return whoami(ctx);
      case "config":
        return configCommand(ctx);
      case "daemon":
        return await daemon(ctx);
      case "room": {
        if (!hasFlag(parsed, "--remote") || parsed.rest.length < 2) return usageError(roomUsage);
        const client = await connectedClient(ctx);
        try {
          const payload = await roomCommand(parsed.rest, (method, params) =>
            client.request(method, params, 15000),
          );
          printLinesOrJson(ctx, payload, [JSON.stringify(payload, null, 2)]);
          return 0;
        } finally {
          client.close();
        }
      }
      case "workspace":
      case "workspaces":
        return await workspace(ctx);
      case "run":
        return await runTask(ctx);
      case "tail":
        return await tail(ctx);
      case "approvals":
        return await approvals(ctx);
      case "telemetry":
      case "pulse":
        return await pulse(ctx);
      case "approve":
        return await respondApproval(ctx, true);
      case "reject":
        return await respondApproval(ctx, false);
      case "providers":
      case "provider":
        return await providers(ctx);
      case "sessions":
      case "session":
        return await sessions(ctx);
      case "tasks":
      case "task":
        return await tasks(ctx);
      case "logs":
      case "log":
        return await logs(ctx);
      case "tools":
      case "tool":
        return await tools(ctx);
      case "mcp":
        return await mcp(ctx);
      case "memory":
        return await memoryCommand(ctx);
      case "skills":
      case "skill":
        return await skills(ctx);
      case "agent-card":
        return await agentCard(ctx);
      case "models":
      case "model":
        return await models(ctx);
      case "backup":
        return await backup(ctx);
      case "import":
        return await importCommand(ctx);
      case "security":
        return await security(ctx);
      case "prompt-size":
        return await promptSize(ctx);
      case "prompt-preview":
        return await promptPreview(ctx);
      case "completions":
      case "completion":
        return completions(ctx);
      case "dashboard":
        return await dashboard(ctx);
      case "open":
        return await openCommand(ctx);
      case "web":
        return await webCommand(ctx);
      case "pact":
        return await pactCommand(ctx);
      case "handoff":
        return await handoffCommand(ctx);
      case "drill":
        return await drillCommand(ctx);
      default:
        process.stderr.write(`Unknown command: ${parsed.command}\n\n`);
        usage();
        return 1;
    }
  } catch (error) {
    return handleError(error);
  }
}

export function parseArgs(argv: string[]): ParsedArgs {
  const flags = new Map<string, string | boolean>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      if (VALUE_FLAGS.has(arg)) {
        const value = argv[i + 1];
        if (!value || value.startsWith("--")) {
          flags.set(arg, "");
        } else {
          flags.set(arg, value);
          i += 1;
        }
      } else {
        flags.set(arg, true);
      }
      continue;
    }
    if (arg.startsWith("-") && arg !== "-") {
      flags.set(arg, true);
      continue;
    }
    positional.push(arg);
  }
  const [command = "", ...rest] = positional;
  return { command, rest, flags };
}

export function parseInteractiveCommand(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [];
  if (!trimmed.startsWith("/")) return ["run", trimmed];
  const commandLine = trimmed.slice(1).trim();
  if (!commandLine) return [];
  if (commandLine === "exit" || commandLine === "quit") return ["exit"];
  if (commandLine === "?") return ["help"];
  return splitCommandLine(commandLine);
}

async function interactive(initialArgv: string[]): Promise<number> {
  const globalFlags = initialArgv;
  printBanner();
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: promptMarker(),
  });

  try {
    rl.prompt();
    for await (const line of rl) {
      const args = parseInteractiveCommand(line);
      if (args[0] === "exit") break;
      if (args.length === 0) {
        rl.prompt();
        continue;
      }
      const code = await main([...globalFlags, ...args]);
      if (code !== 0) process.stdout.write(`Command exited with code ${code}.\n`);
      rl.prompt();
    }
    return 0;
  } finally {
    rl.close();
  }
}

function printBanner(): void {
  process.stdout.write(`${renderWelcomeScreen({ version: getCliVersion() })}\n`);
}

function getCliVersion(): string {
  const candidates = [
    path.resolve(__dirname, "..", "..", "..", "package.json"),
    path.resolve(__dirname, "..", "..", "package.json"),
  ];
  for (const packageJsonPath of candidates) {
    try {
      const pkg = JSON.parse(fsSync.readFileSync(packageJsonPath, "utf8")) as { version?: string };
      if (pkg.version) return pkg.version;
    } catch {
      // Try the next layout; source and dist have different __dirname depth.
    }
  }
  return "dev";
}

function splitCommandLine(input: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (const ch of input) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }

  if (escaped) current += "\\";
  if (current) args.push(current);
  return args;
}

function resolveConnectionWithLocalDiscovery(
  connection: ResolvedConnection,
  parsed: ParsedArgs,
): {
  connection: ResolvedConnection;
  discoveryError?: string;
  discoverySource?: string;
  autoDiscovered?: boolean;
} {
  if (connection.token || hasFlag(parsed, "--no-discover")) return { connection };
  const discovered = discoverLocalControlPlane(
    getFlag(parsed, "--profile") || connection.profileName,
  );
  if (discovered.token) {
    return {
      connection: {
        ...connection,
        url: getFlag(parsed, "--url") || discovered.url || connection.url,
        token: discovered.token,
      },
      discoverySource: discovered.source,
      autoDiscovered: true,
    };
  }
  return { connection, discoveryError: discovered.error };
}

async function doctor(ctx: CommandContext): Promise<number> {
  if (!hasFlag(ctx.parsed, "--remote")) {
    return runDirectCommandProcess(ctx, ["--doctor"]);
  }

  const checks: string[] = [];
  checks.push(`profile: ${ctx.connection.profileName}`);
  checks.push(`url: ${ctx.connection.url}`);
  checks.push(`token: ${ctx.connection.token ? "configured" : "missing"}`);
  if (ctx.autoDiscovered && ctx.discoverySource) checks.push(`discovered: ${ctx.discoverySource}`);

  if (!ctx.connection.token) {
    printLinesOrJson(ctx, { ok: false, checks }, [
      "CoWork OS CLI doctor",
      ...checks.map((line) => `- ${line}`),
      "",
      "Missing token. Run:",
      "  cowork login --token <control-plane-token>",
    ]);
    return 1;
  }

  const client = await connectedClient(ctx);
  try {
    const health = await client.request(METHODS.HEALTH);
    const config = await client.request(METHODS.CONFIG_GET);
    printLinesOrJson(ctx, { ok: true, checks, health, config }, [
      "CoWork OS CLI doctor",
      ...checks.map((line) => `- ${line}`),
      "- control plane: reachable",
      ...formatConfigWarnings(config),
    ]);
    return 0;
  } finally {
    client.close();
  }
}

async function version(ctx: CommandContext): Promise<number> {
  return runDirectCommandProcess(ctx, ["--version"]);
}

async function status(ctx: CommandContext): Promise<number> {
  return runDirectCommandProcess(ctx, ["--status"]);
}

function login(ctx: CommandContext): number {
  const url = getFlag(ctx.parsed, "--url") || ctx.connection.url;
  const token = getFlag(ctx.parsed, "--token") || process.env.COWORK_CONTROL_PLANE_TOKEN || "";
  const profile = getFlag(ctx.parsed, "--profile") || ctx.connection.profileName || "local";
  if (!token) {
    process.stderr.write("Missing token. Provide --token or set COWORK_CONTROL_PLANE_TOKEN.\n");
    return 1;
  }
  const next = upsertProfile(ctx.config, profile, { url, token }, true);
  saveCliConfig(next);
  printLinesOrJson(ctx, { ok: true, profile, url }, [
    `Saved profile "${profile}".`,
    `Control plane: ${url}`,
  ]);
  return 0;
}

function logout(ctx: CommandContext): number {
  const profile = getFlag(ctx.parsed, "--profile") || ctx.connection.profileName || "local";
  saveCliConfig(removeProfileToken(ctx.config, profile));
  printLinesOrJson(ctx, { ok: true, profile }, [`Removed stored token for profile "${profile}".`]);
  return 0;
}

function whoami(ctx: CommandContext): number {
  if (!hasFlag(ctx.parsed, "--remote")) {
    printLinesOrJson(
      ctx,
      { profile: ctx.connection.profileName, runtime: "local", controlPlaneRequired: false },
      [
        `Profile: ${ctx.connection.profileName}`,
        "Runtime: local",
        "Control Plane: not required for local CLI commands",
      ],
    );
    return 0;
  }

  printLinesOrJson(
    ctx,
    { ...ctx.connection, autoDiscovered: ctx.autoDiscovered, discoverySource: ctx.discoverySource },
    [
      `Profile: ${ctx.connection.profileName}`,
      `URL: ${ctx.connection.url}`,
      `Token: ${ctx.connection.token ? (ctx.autoDiscovered ? "auto-discovered" : "configured") : "missing"}`,
      ...(ctx.discoverySource ? [`Source: ${ctx.discoverySource}`] : []),
      ...(!ctx.connection.token && ctx.discoveryError
        ? [`Auto-discovery: ${ctx.discoveryError}`]
        : []),
    ],
  );
  return ctx.connection.token ? 0 : 1;
}

function configCommand(ctx: CommandContext): number {
  if (ctx.parsed.rest[0] === "reset") {
    saveCliConfig(createDefaultConfig());
    process.stdout.write("Reset CoWork OS CLI config.\n");
    return 0;
  }
  printJson(ctx.config);
  return 0;
}

export async function waitForDaemonReady(
  child: ReturnType<typeof spawn>,
  readyFile: string,
  timeoutMs = 30_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ready: boolean) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      clearTimeout(timeout);
      child.off("error", onError);
      child.off("exit", onExit);
      resolve(ready);
    };
    const onError = () => finish(false);
    const onExit = () => finish(false);
    const probe = async () => {
      if (Date.now() >= deadline) return finish(false);
      try {
        const raw = fsSync.readFileSync(readyFile, "utf8");
        const marker = JSON.parse(raw) as { pid?: number; launcherPid?: number; ready?: boolean };
        if (
          marker.ready === true &&
          typeof marker.pid === "number" &&
          marker.pid > 0 &&
          marker.launcherPid === child.pid
        ) {
          finish(true);
        }
      } catch {
        // The daemon may still be binding its listener.
      }
    };
    child.once("error", onError);
    child.once("exit", onExit);
    const timer = setInterval(probe, 100);
    const timeout = setTimeout(() => finish(false), timeoutMs);
    void probe();
  });
}

async function terminateUnreadyDaemon(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 1000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function daemon(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "status";
  if (sub === "status") {
    return doctor({ ...ctx, parsed: { ...ctx.parsed, command: "doctor", rest: [] } });
  }
  if (sub !== "start") {
    process.stderr.write("Usage: cowork daemon status | cowork daemon start [--background]\n");
    return 1;
  }

  let packageRoot = path.resolve(__dirname);
  while (packageRoot !== path.dirname(packageRoot)) {
    if (fsSync.existsSync(path.join(packageRoot, "package.json"))) break;
    packageRoot = path.dirname(packageRoot);
  }
  const daemonBin = path.join(packageRoot, "bin", "coworkd-node.js");
  if (!fsSync.existsSync(daemonBin)) {
    process.stderr.write(`CoWork OS daemon launcher not found: ${daemonBin}\n`);
    return 1;
  }
  const args = ["--print-control-plane-token", ...ctx.parsed.rest.slice(1)];
  if (hasFlag(ctx.parsed, "--background")) {
    const readyDir = fsSync.mkdtempSync(path.join(os.tmpdir(), "cowork-daemon-ready-"));
    fsSync.chmodSync(readyDir, 0o700);
    const readyFile = path.join(readyDir, "ready.json");
    const child = spawn(process.execPath, [daemonBin, ...args], {
      cwd: packageRoot,
      detached: true,
      stdio: "ignore",
      env: { ...process.env, COWORK_DAEMON_READY_FILE: readyFile },
    });
    child.once("error", () => {});
    if (!child.pid) {
      fsSync.rmSync(readyDir, { recursive: true, force: true });
      process.stderr.write("Failed to start CoWork OS daemon: no child process was created.\n");
      return 1;
    }
    const ready = await waitForDaemonReady(child, readyFile);
    fsSync.rmSync(readyDir, { recursive: true, force: true });
    if (!ready) {
      await terminateUnreadyDaemon(child);
      child.unref();
      process.stderr.write("CoWork OS daemon failed to become ready.\n");
      return 1;
    }
    child.unref();
    process.stdout.write("Started CoWork OS daemon in the background.\n");
    process.stdout.write(
      "Check logs from your process manager, or run foreground mode to read the token.\n",
    );
    return 0;
  }
  const child = spawn(process.execPath, [daemonBin, ...args], {
    cwd: packageRoot,
    stdio: "inherit",
    env: process.env,
  });
  return new Promise((resolve) => child.on("close", (code) => resolve(code ?? 0)));
}

async function workspace(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "list";
  if (!hasFlag(ctx.parsed, "--remote")) {
    if (sub === "list") {
      return runDirectCommandProcess(ctx, ["--workspace-list"]);
    }
    if (sub === "create") {
      const target = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--cwd") || process.cwd();
      const resolved = path.resolve(target);
      const name = getFlag(ctx.parsed, "--name") || path.basename(resolved) || "Workspace";
      return runDirectCommandProcess(ctx, [
        "--workspace-create",
        "--cwd",
        resolved,
        "--name",
        name,
      ]);
    }
    process.stderr.write(
      "Usage: cowork workspace list | cowork workspace create [path] [--name <name>]\n",
    );
    return 1;
  }

  const client = await connectedClient(ctx);
  try {
    if (sub === "list") {
      const payload = await client.request(METHODS.WORKSPACE_LIST);
      const workspaces = extractArrayPayload<WorkspaceLike>(payload, "workspaces");
      printLinesOrJson(
        ctx,
        payload,
        workspaces.length ? workspaces.map(formatWorkspace) : ["No workspaces configured."],
      );
      return 0;
    }
    if (sub === "create") {
      const target = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--cwd") || process.cwd();
      const resolved = path.resolve(target);
      const name = getFlag(ctx.parsed, "--name") || path.basename(resolved) || "Workspace";
      const payload = await client.request(METHODS.WORKSPACE_CREATE, { name, path: resolved });
      printLinesOrJson(ctx, payload, [
        `Created workspace: ${formatWorkspace((payload as Payload).workspace || {})}`,
      ]);
      return 0;
    }
    process.stderr.write(
      "Usage: cowork workspace list | cowork workspace create [path] [--name <name>]\n",
    );
    return 1;
  } finally {
    client.close();
  }
}

async function runTask(ctx: CommandContext): Promise<number> {
  const prompt = ctx.parsed.rest.join(" ").trim();
  if (!prompt) {
    process.stderr.write(
      'Usage: cowork run "task prompt" [--cwd <path>] [--workspace-id <id>] [--access-profile <id>] [--detach]\n',
    );
    return 1;
  }
  if (isLikelyCommandPrompt(prompt) && !hasFlag(ctx.parsed, "--force")) {
    process.stderr.write(
      `"${prompt}" looks like a CLI command. Did you mean \`cowork ${prompt}\`?\nUse \`cowork run --force ${prompt}\` to run it as a task.\n`,
    );
    return 1;
  }
  if (!hasFlag(ctx.parsed, "--remote")) {
    if (hasFlag(ctx.parsed, "--detach")) {
      return await runDirectDetachedTaskProcess(ctx, prompt);
    }
    return runDirectTaskProcess(ctx, prompt);
  }
  const modelPin = buildRemoteRunModelPin({
    provider: getFlag(ctx.parsed, "--provider"),
    model: getFlag(ctx.parsed, "--model"),
  });
  if (hasFlag(ctx.parsed, "--trajectory")) {
    throw new Error("--trajectory records a local run. Leave out --remote to use it.");
  }
  if (hasFlag(ctx.parsed, "--keep-background")) {
    throw new Error("--keep-background is for local runs. Leave out --remote to use it.");
  }
  const modelSettings = resolveRunModelSettings(readRunModelFlags(ctx.parsed));
  const noStepLimit = hasFlag(ctx.parsed, "--no-step-limit") ? { noStepLimit: true } : undefined;
  if (modelSettings?.modelOptions && !modelPin) {
    throw new Error(
      "With --remote, --effort, --context-window and --replay-reasoning need --model too.",
    );
  }
  if (modelPin?.providerType) assertEffortSupported(modelSettings, modelPin.providerType);
  const client = await connectedClient(ctx);
  try {
    const cwd = path.resolve(getFlag(ctx.parsed, "--cwd") || process.cwd());
    const workspaceId = await resolveWorkspaceId(client, ctx, cwd);
    const requestedAccessProfileId =
      getFlag(ctx.parsed, "--access-profile") ||
      (hasFlag(ctx.parsed, "--shell") ? "ask_for_approval" : undefined);
    const params: Record<string, unknown> = {
      workspaceId,
      title: getFlag(ctx.parsed, "--title") || buildTaskTitle(prompt),
      generateTitle: !getFlag(ctx.parsed, "--title"),
      prompt,
      ...(requestedAccessProfileId ? { accessProfileId: requestedAccessProfileId } : {}),
      ...(getFlag(ctx.parsed, "--permission-mode")
        ? { permissionMode: getFlag(ctx.parsed, "--permission-mode") }
        : {}),
      ...(modelPin || modelSettings || noStepLimit
        ? { agentConfig: { ...modelPin, ...modelSettings, ...noStepLimit } }
        : {}),
    };
    const created = await client.request(METHODS.TASK_CREATE, params, 30000);
    const receipt = created as Payload | null;
    const task = (receipt?.task || {}) as TaskLike;
    const id = receipt?.taskId ?? task.id;
    if (typeof id !== "string" || !id.trim() || (task.id && task.id !== id))
      return unconfirmedSubmission(ctx);
    const taskId = id.trim();
    if (ctx.json) {
      printJsonLine(created);
      return 0;
    }
    if (hasFlag(ctx.parsed, "--no-follow")) {
      printJson(created);
      return 0;
    }
    if (hasFlag(ctx.parsed, "--detach")) {
      process.stdout.write(
        `Created detached task: ${taskId}  ${task.title || buildTaskTitle(prompt)}\n`,
      );
      process.stdout.write(`Tail: cowork tasks attach ${taskId} --remote\n`);
      process.stdout.write(`Cancel: cowork tasks cancel ${taskId} --remote\n`);
      return 0;
    }
    process.stdout.write(`Created task: ${formatTask(task)}\n`);
    process.stdout.write(`Tail: cowork tail ${taskId}\n\n`);
    return await streamTask(client, taskId, ctx);
  } finally {
    client.close();
  }
}

function runDirectTaskProcess(ctx: CommandContext, prompt: string): Promise<number> {
  return runDirectCommandProcess(ctx, buildDirectTaskArgs(ctx.parsed, prompt));
}

function unconfirmedSubmission(ctx: CommandContext): number {
  const message = "Could not confirm a task ID. Check the task list before retrying.";
  if (ctx.json)
    printJsonLine({ type: "error", code: "submission_unconfirmed", exitCode: 1, message });
  else process.stderr.write(message + "\n");
  return 1;
}

async function runDirectDetachedTaskProcess(ctx: CommandContext, prompt: string): Promise<number> {
  const runtime = resolveDirectRuntime();
  const readyFile = path.join(os.tmpdir(), `cowork-cli-detached-${randomUUID()}.json`);
  const directRunArgs = [
    ...buildDirectTaskArgs(ctx.parsed, prompt),
    "--detached-worker",
    "--ready-file",
    readyFile,
    ...(ctx.json ? ["--json"] : []),
  ];
  const launch = buildDirectRuntimeLaunch(runtime, directRunArgs, process.env);
  // No signal forwarding here: a detached runner is meant to outlive this CLI.
  const child = spawn(launch.executable, launch.args, {
    cwd: launch.cwd,
    detached: true,
    stdio: "ignore",
    env: launch.env,
  });
  let spawnFailed = false;
  child.once("error", () => {
    spawnFailed = true;
  });
  child.unref();
  const ready = await waitForDetachedReadyFile(
    readyFile,
    30000,
    () => spawnFailed || child.exitCode !== null || child.signalCode !== null,
  );
  if (typeof ready?.taskId !== "string" || !ready.taskId.trim()) return unconfirmedSubmission(ctx);
  if (ctx.json) {
    printJsonLine({ type: "detached_task", ...ready, pid: child.pid || null });
    return 0;
  }
  process.stdout.write(`Created detached task: ${ready.taskId}  ${ready.title || prompt}\n`);
  process.stdout.write(`Tail: cowork tasks attach ${ready.taskId}\n`);
  process.stdout.write(`Cancel: cowork tasks cancel ${ready.taskId}\n`);
  return 0;
}

function trajectoryPath(parsed: ParsedArgs): string {
  const file = getFlag(parsed, "--trajectory");
  return file ? path.resolve(file) : "";
}

function readRunModelFlags(parsed: ParsedArgs): RunModelFlags {
  const read = (flag: string) =>
    hasFlag(parsed, flag) ? (getFlag(parsed, flag) ?? "") : undefined;
  return {
    effort: read("--effort"),
    contextWindow: read("--context-window"),
    maxOutputTokens: read("--max-output-tokens"),
    replayReasoning: hasFlag(parsed, "--replay-reasoning"),
  };
}

/** Arguments for the local direct runner (`direct-run.ts`) behind `cowork run`. */
export function buildDirectTaskArgs(parsed: ParsedArgs, prompt: string): string[] {
  return [
    "--prompt",
    prompt,
    "--cwd",
    path.resolve(getFlag(parsed, "--cwd") || process.cwd()),
    ...(getFlag(parsed, "--title") ? ["--title", getFlag(parsed, "--title")!] : []),
    ...(getFlag(parsed, "--workspace-id")
      ? ["--workspace-id", getFlag(parsed, "--workspace-id")!]
      : []),
    ...(hasFlag(parsed, "--shell") ? ["--shell"] : []),
    ...(getFlag(parsed, "--access-profile")
      ? ["--access-profile", getFlag(parsed, "--access-profile")!]
      : []),
    ...(getFlag(parsed, "--permission-mode")
      ? ["--permission-mode", getFlag(parsed, "--permission-mode")!]
      : []),
    // Pins this run's model on the task; the global default model stays as it is.
    ...(getFlag(parsed, "--provider") ? ["--provider", getFlag(parsed, "--provider")!] : []),
    ...(getFlag(parsed, "--model") ? ["--model", getFlag(parsed, "--model")!] : []),
    // Request settings for that model. A flag without a value is forwarded, so the runner
    // refuses it instead of running with the default.
    ...["--effort", "--context-window", "--max-output-tokens"].flatMap((flag) =>
      hasFlag(parsed, flag) ? [flag, getFlag(parsed, flag) ?? ""] : [],
    ),
    ...(hasFlag(parsed, "--replay-reasoning") ? ["--replay-reasoning"] : []),
    ...(hasFlag(parsed, "--trajectory") ? ["--trajectory", trajectoryPath(parsed)] : []),
    // Stop with exit code 3 when a person must act (e.g. a PACT sign-in) instead of waiting.
    ...(hasFlag(parsed, "--exit-on-input") ? ["--exit-on-input"] : []),
    ...(hasFlag(parsed, "--no-step-limit") ? ["--no-step-limit"] : []),
    ...(hasFlag(parsed, "--keep-background") ? ["--keep-background"] : []),
    // Cancel the task and exit 1 when it runs past this limit. Forwarded even without a
    // value, so the runner rejects it instead of running with no limit.
    ...(hasFlag(parsed, "--timeout-ms")
      ? ["--timeout-ms", getFlag(parsed, "--timeout-ms") ?? ""]
      : []),
  ];
}

async function waitForDetachedReadyFile(
  readyFile: string,
  timeoutMs: number,
  stopped: () => boolean,
): Promise<{ taskId?: string; title?: string; status?: string; workspaceId?: string } | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // A fast worker may finish before the first poll. Read its final receipt
    // even after exit and leave an in-progress write intact for the next poll.
    const lastRead = stopped();
    try {
      const text = await fs.readFile(readyFile, "utf8");
      const parsed = JSON.parse(text) as {
        taskId?: string;
        title?: string;
        status?: string;
        workspaceId?: string;
      };
      await fs.unlink(readyFile).catch(() => {});
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      if (lastRead) {
        await fs.unlink(readyFile).catch(() => {});
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  return null;
}

/** `apiKey` goes to the runner on stdin: other local accounts can read its arguments. */
function runDirectCommandProcess(
  ctx: CommandContext,
  directArgs: string[],
  apiKey?: string,
): Promise<number> {
  const runtime = resolveDirectRuntime();
  const directRunArgs = [
    ...directArgs,
    ...(apiKey ? [API_KEY_STDIN_FLAG] : []),
    ...(ctx.json ? ["--json"] : []),
  ];
  const launch = buildDirectRuntimeLaunch(runtime, directRunArgs, process.env);

  return new Promise((resolve, reject) => {
    const child = spawn(launch.executable, launch.args, {
      cwd: launch.cwd,
      stdio: apiKey ? ["pipe", "inherit", "inherit"] : "inherit",
      env: launch.env,
    });
    if (apiKey) sendApiKey(child, apiKey);
    // A `kill <cli pid>` must stop the runner too, not leave it running without the CLI.
    const forwarding = forwardSignalsToChild(child);
    child.on("error", (error) => {
      forwarding.stop();
      reject(error);
    });
    child.on("close", (code, signal) => {
      forwarding.stop();
      if (signal) {
        process.stderr.write(`CoWork OS direct runner exited after receiving ${signal}.\n`);
      }
      const exitCode = resolveChildProcessExitCode(code, signal);
      // Asked to stop: end with the runner, also when the interactive shell started it.
      if (forwarding.received()) process.exit(exitCode);
      resolve(exitCode);
    });
  });
}

function resolveDirectRuntime(): DirectRuntime {
  const scriptPath = path.join(__dirname, "direct-run.js");
  const appPath = path.resolve(__dirname, "..", "..", "..");
  try {
    const electronBinary: unknown = createRequire(__filename)("electron");
    if (typeof electronBinary === "string" && electronBinary.trim()) {
      return { executable: electronBinary, scriptPath, appPath, usesElectron: true };
    }
  } catch {
    // Fall back to the current Node process.
  }
  return { executable: process.execPath, scriptPath, appPath, usesElectron: false };
}

async function tail(ctx: CommandContext): Promise<number> {
  const taskId = ctx.parsed.rest[0];
  if (!taskId) {
    process.stderr.write("Usage: cowork tail <taskId> [--limit <n>] [--json]\n");
    return 1;
  }
  if (!hasFlag(ctx.parsed, "--remote")) {
    return runDirectCommandProcess(ctx, [
      "--tail",
      "--task-id",
      taskId,
      "--limit",
      String(parseLimit(ctx, 200)),
    ]);
  }

  const client = await connectedClient(ctx);
  try {
    return await streamTask(client, taskId, ctx);
  } finally {
    client.close();
  }
}

async function approvals(ctx: CommandContext): Promise<number> {
  if (!hasFlag(ctx.parsed, "--remote")) {
    return runDirectCommandProcess(ctx, [
      "--approvals-list",
      "--limit",
      String(parseLimit(ctx, 100)),
    ]);
  }

  const client = await connectedClient(ctx);
  try {
    const payload = await client.request(METHODS.APPROVAL_LIST, {
      limit: parseLimit(ctx, 100),
      offset: 0,
    });
    const rows = extractArrayPayload<ApprovalLike>(payload, "approvals");
    printLinesOrJson(
      ctx,
      payload,
      rows.length ? rows.map(formatApproval) : ["No pending approvals."],
    );
    return 0;
  } finally {
    client.close();
  }
}

const PACT_USAGE =
  "Usage: cowork pact status | discover <domain>|--card-url <url> | send --business <id> --message <text> [--effect inspect|change|unknown] [--scope <id>] [--yes] | grants | disconnect <grantId> | authorizations | authorization start --business <id> --scope <id> | authorization status|wait|cancel <id> | conversation <id> | receipt <id> [--remote]";

/**
 * `cowork pact`: the same operations as Settings and the Control Plane. Locally a send typed here
 * is the owner's explicit request (`--yes` confirms a change); a pending sign-in prints the
 * business's own login link and exits with code 3 until `authorization wait` resumes it.
 */
async function pactCommand(ctx: CommandContext): Promise<number> {
  const [action = "status", second, third] = ctx.parsed.rest;
  const scopes = getFlag(ctx.parsed, "--scope");
  const subaction =
    action === "authorization" || action === "auth"
      ? `authorization-${second ?? "status"}`
      : action;
  const id = action === "authorization" || action === "auth" ? third : second;
  if (hasFlag(ctx.parsed, "--remote")) return pactRemote(ctx, subaction, id);
  const map: Record<string, string> = {
    status: "status",
    discover: "discover",
    send: "send",
    grants: "grants",
    disconnect: "disconnect",
    authorizations: "authorizations",
    "authorization-start": "authorization-start",
    "authorization-status": "authorization-status",
    "authorization-wait": "authorization-wait",
    "authorization-cancel": "authorization-cancel",
    conversation: "conversation",
    receipt: "receipt",
  };
  const direct = map[subaction];
  if (!direct) return usageError(PACT_USAGE);
  const domain = action === "discover" && second && !second.startsWith("http") ? second : undefined;
  const cardUrl =
    getFlag(ctx.parsed, "--card-url") ||
    (action === "discover" && second?.startsWith("http") ? second : undefined);
  return runDirectCommandProcess(ctx, [
    "--pact",
    direct,
    ...(domain || getFlag(ctx.parsed, "--domain")
      ? ["--pact-domain", (domain || getFlag(ctx.parsed, "--domain"))!]
      : []),
    ...(cardUrl ? ["--pact-card-url", cardUrl] : []),
    ...(getFlag(ctx.parsed, "--business")
      ? ["--pact-business", getFlag(ctx.parsed, "--business")!]
      : []),
    ...(getFlag(ctx.parsed, "--message")
      ? ["--pact-message", getFlag(ctx.parsed, "--message")!]
      : []),
    ...(getFlag(ctx.parsed, "--effect") ? ["--pact-effect", getFlag(ctx.parsed, "--effect")!] : []),
    ...(scopes ? ["--pact-scope", scopes] : []),
    ...(getFlag(ctx.parsed, "--conversation")
      ? ["--pact-conversation", getFlag(ctx.parsed, "--conversation")!]
      : []),
    ...(getFlag(ctx.parsed, "--reconcile")
      ? ["--pact-reconcile", getFlag(ctx.parsed, "--reconcile")!]
      : []),
    ...(getFlag(ctx.parsed, "--workspace-id")
      ? ["--workspace-id", getFlag(ctx.parsed, "--workspace-id")!]
      : []),
    ...(id && !["discover"].includes(action) ? ["--pact-id", id] : []),
    ...(hasFlag(ctx.parsed, "--yes") ? ["--yes"] : []),
  ]);
}

async function pactRemote(
  ctx: CommandContext,
  subaction: string,
  id: string | undefined,
): Promise<number> {
  const scopes = (getFlag(ctx.parsed, "--scope") || "").split(",").filter(Boolean);
  const requests: Record<string, () => [string, unknown]> = {
    status: () => [Methods.PACT_STATUS, undefined],
    discover: () => [
      Methods.PACT_BUSINESS_DISCOVER,
      getFlag(ctx.parsed, "--card-url")
        ? { cardUrl: getFlag(ctx.parsed, "--card-url") }
        : { domain: ctx.parsed.rest[1] || getFlag(ctx.parsed, "--domain") },
    ],
    send: () => [
      Methods.PACT_CONVERSATION_SEND,
      {
        businessId: getFlag(ctx.parsed, "--business"),
        text: getFlag(ctx.parsed, "--message") || "",
        effect: getFlag(ctx.parsed, "--effect") || "inspect",
        requiredScopes: scopes,
        confirmed: hasFlag(ctx.parsed, "--yes"),
        ...(getFlag(ctx.parsed, "--conversation")
          ? { conversationId: getFlag(ctx.parsed, "--conversation") }
          : {}),
        ...(getFlag(ctx.parsed, "--reconcile")
          ? { reconcileOperationId: getFlag(ctx.parsed, "--reconcile") }
          : {}),
      },
    ],
    grants: () => [Methods.PACT_GRANT_LIST, undefined],
    disconnect: () => [Methods.PACT_GRANT_DISCONNECT, { id }],
    authorizations: () => [Methods.PACT_AUTHORIZATION_LIST, {}],
    "authorization-start": () => [
      Methods.PACT_AUTHORIZATION_START,
      { businessId: getFlag(ctx.parsed, "--business"), scopes },
    ],
    "authorization-status": () => [Methods.PACT_AUTHORIZATION_GET, { id }],
    "authorization-wait": () => [Methods.PACT_AUTHORIZATION_SIGN_IN, { id }],
    "authorization-cancel": () => [Methods.PACT_AUTHORIZATION_CANCEL, { id }],
    conversation: () => [Methods.PACT_CONVERSATION_GET, { id }],
    receipt: () => [Methods.PACT_RECEIPT_GET, { id }],
  };
  const build = requests[subaction];
  if (!build) return usageError(PACT_USAGE);
  const [method, params] = build();
  const client = await connectedClient(ctx);
  try {
    const payload = await client.request(method, params);
    printLinesOrJson(ctx, payload, [JSON.stringify(payload, null, 2)]);
    const status = (payload as { status?: unknown } | null)?.status;
    return status === "needs_user_action" ? 3 : 0;
  } finally {
    client.close();
  }
}

async function pulse(ctx: CommandContext): Promise<number> {
  const action = (ctx.parsed.rest[0] || "status").toLowerCase();
  if (!["status", "show", "on", "off", "send", "reset", "delete"].includes(action)) {
    return usageError("Usage: cowork telemetry status|show|on|off|send|reset|delete");
  }
  if ((action === "reset" || action === "delete") && !hasFlag(ctx.parsed, "--yes")) {
    return usageError(`cowork telemetry ${action} requires --yes`);
  }
  return runDirectCommandProcess(ctx, ["--pulse", "--action", action]);
}

async function respondApproval(ctx: CommandContext, approved: boolean): Promise<number> {
  const approvalId = ctx.parsed.rest[0];
  if (!approvalId) {
    process.stderr.write(
      `Usage: cowork ${approved ? "approve" : "reject"} <approvalId> --revision-hash <displayed-hash>\n`,
    );
    return 1;
  }
  const expectedRevisionHash = getFlag(ctx.parsed, "--revision-hash");
  if (!expectedRevisionHash || !/^[0-9a-f]{64}$/.test(expectedRevisionHash)) {
    process.stderr.write(
      "Review the request with cowork approvals, then pass its displayed --revision-hash <hash>. A lowercase SHA-256 hash is required.\n",
    );
    return 1;
  }
  if (!hasFlag(ctx.parsed, "--remote")) {
    return runLocalApprovalResponseProcess(ctx, approvalId, approved, expectedRevisionHash);
  }

  const client = await connectedClient(ctx);
  try {
    const payload = await client.request(METHODS.APPROVAL_RESPOND, {
      approvalId,
      approved,
      expectedRevisionHash,
    });
    const status =
      payload && typeof payload === "object" ? (payload as { status?: unknown }).status : undefined;
    if (status !== "handled" && status !== "duplicate") {
      const message =
        status === "not_found"
          ? "The approval changed or expired. Review cowork approvals again before deciding."
          : status === "in_progress"
            ? "The approval response is still processing. Check its state before retrying."
            : "The approval response was not confirmed. Check its state before retrying.";
      if (ctx.json) printJson(payload);
      process.stderr.write(`${message}\n`);
      return 1;
    }
    printLinesOrJson(ctx, payload, [
      `${approved ? "Approved" : "Rejected"} approval ${approvalId}.`,
    ]);
    return 0;
  } finally {
    client.close();
  }
}

function runLocalApprovalResponseProcess(
  ctx: CommandContext,
  approvalId: string,
  approved: boolean,
  expectedRevisionHash: string,
): Promise<number> {
  const runtime = resolveDirectRuntime();
  if (!runtime.usesElectron) {
    process.stderr.write(
      "Local approval response requires the Electron runtime. Use the desktop app or rerun with --remote.\n",
    );
    return Promise.resolve(1);
  }

  const args = [
    runtime.appPath,
    "--cowork-cli-approval-response",
    "--approval-id",
    approvalId,
    "--revision-hash",
    expectedRevisionHash,
    approved ? "--approved" : "--rejected",
  ];

  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(runtime.executable, args, {
      cwd: process.cwd(),
      stdio: "ignore",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "" },
    });
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (code === 0) {
        process.stdout.write(
          `Sent ${approved ? "approval" : "rejection"} ${approvalId} to the running CoWork OS app.\n`,
        );
      }
      resolve(code);
    };
    const timeout = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Best-effort.
      }
      process.stderr.write(
        "No running CoWork OS desktop app accepted the local approval response. Open the app, then retry, or use --remote.\n",
      );
      finish(1);
    }, 4000);
    child.on("error", reject);
    child.on("close", (code) => finish(code ?? 0));
  });
}

async function providers(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "list";
  if (!hasFlag(ctx.parsed, "--remote") && sub === "fallback") {
    const action = ctx.parsed.rest[1] || "list";
    if (action === "list") return runDirectCommandProcess(ctx, ["--providers-fallback-list"]);
    if (action === "add") {
      const providerType = ctx.parsed.rest[2] || getFlag(ctx.parsed, "--provider");
      if (!providerType) {
        process.stderr.write("Usage: cowork providers fallback add <provider> [--model <model>]\n");
        return 1;
      }
      return runDirectCommandProcess(ctx, [
        "--providers-fallback-add",
        "--provider",
        providerType,
        ...(getFlag(ctx.parsed, "--model") ? ["--model", getFlag(ctx.parsed, "--model")!] : []),
      ]);
    }
    if (action === "remove") {
      const providerType = ctx.parsed.rest[2] || getFlag(ctx.parsed, "--provider");
      if (!providerType) {
        process.stderr.write("Usage: cowork providers fallback remove <provider>\n");
        return 1;
      }
      return runDirectCommandProcess(ctx, [
        "--providers-fallback-remove",
        "--provider",
        providerType,
      ]);
    }
    process.stderr.write("Usage: cowork providers fallback list|add|remove\n");
    return 1;
  }
  if (!hasFlag(ctx.parsed, "--remote") && (sub === "list" || sub === "status")) {
    return runDirectCommandProcess(ctx, ["--providers-list"]);
  }
  if (!hasFlag(ctx.parsed, "--remote") && sub === "configure") {
    const providerType = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--provider");
    if (!providerType) {
      process.stderr.write(
        "Usage: cowork providers configure <provider> [--api-key <key>] [--model <model>] [--base-url <url>]\n",
      );
      return 1;
    }
    const apiKey = (getFlag(ctx.parsed, "--api-key") || providerEnvKey(providerType)).trim();
    return runDirectCommandProcess(
      ctx,
      [
        "--providers-configure",
        "--provider",
        providerType,
        ...(getFlag(ctx.parsed, "--model") ? ["--model", getFlag(ctx.parsed, "--model")!] : []),
        ...(getFlag(ctx.parsed, "--base-url")
          ? ["--base-url", getFlag(ctx.parsed, "--base-url")!]
          : []),
      ],
      apiKey,
    );
  }

  const client = await connectedClient(ctx);
  try {
    if (sub === "list" || sub === "status") {
      const config = await client.request(METHODS.CONFIG_GET);
      const rawLlm = (config as Payload).llm;
      const llm = rawLlm && typeof rawLlm === "object" ? (rawLlm as Payload) : {};
      printLinesOrJson(ctx, llm, formatProviders(llm));
      return 0;
    }
    if (sub === "configure") {
      const providerType = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--provider");
      if (!providerType) {
        process.stderr.write(
          "Usage: cowork providers configure <provider> [--api-key <key>] [--model <model>] [--base-url <url>]\n",
        );
        return 1;
      }
      const apiKey = getFlag(ctx.parsed, "--api-key") || providerEnvKey(providerType);
      const model = getFlag(ctx.parsed, "--model");
      const baseUrl = getFlag(ctx.parsed, "--base-url");
      const payload = await client.request(METHODS.LLM_CONFIGURE, {
        providerType,
        ...(apiKey ? { apiKey } : {}),
        ...(model ? { model } : {}),
        ...(baseUrl ? { settings: { baseUrl } } : {}),
      });
      printLinesOrJson(ctx, payload, [`Configured provider "${providerType}".`]);
      return 0;
    }
    process.stderr.write("Usage: cowork providers list | cowork providers configure <provider>\n");
    return 1;
  } finally {
    client.close();
  }
}

/**
 * `cowork drill interrupt <fixture>`: stop a task halfway and show what actually changed. A
 * fixture with recorded events replays without a daemon and is checked against its `expected`
 * block (exit 1 on a difference); `--live` runs its prompt through the control plane.
 */
async function drillCommand(ctx: CommandContext): Promise<number> {
  const usageText =
    "Usage: cowork drill interrupt <fixture name | path.json> [--live [--workspace <id>] [--timeout-ms <ms>] [--check]] [--json]";
  const fixtureArg = ctx.parsed.rest[1];
  if (ctx.parsed.rest[0] !== "interrupt" || !fixtureArg) return usageError(usageText);
  const fixture = await loadDrillFixture(fixtureArg);
  const live = hasFlag(ctx.parsed, "--live");
  let report: InterruptDrillReport;
  if (live) {
    const client = await connectedClient(ctx);
    try {
      const workspaceId =
        getFlag(ctx.parsed, "--workspace") ||
        (await resolveWorkspaceId(
          client,
          ctx,
          path.resolve(getFlag(ctx.parsed, "--cwd") || process.cwd()),
        ));
      const timeoutMs = Number(getFlag(ctx.parsed, "--timeout-ms"));
      report = await runLiveInterruptDrill(client, {
        workspaceId,
        fixture,
        ...(Number.isFinite(timeoutMs) && timeoutMs > 0 ? { timeoutMs } : {}),
      });
    } finally {
      client.close();
    }
  } else {
    report = replayInterruptDrill(fixture);
  }
  // A recorded drill is a check; a live one only when asked, since a model's path varies.
  const problems =
    fixture.expected && (!live || hasFlag(ctx.parsed, "--check"))
      ? compareInterruptDrill(report, fixture.expected)
      : [];
  if (ctx.json) {
    printJson({ fixture: fixture.id, mode: live ? "live" : "replay", report, problems });
  } else {
    process.stdout.write(`${renderInterruptDrillReport(report).join("\n")}\n`);
    if (problems.length > 0) {
      process.stdout.write(
        `\nDiffers from fixture ${fixture.id}:\n${problems.map((line) => `  - ${line}`).join("\n")}\n`,
      );
    }
  }
  return problems.length > 0 ? 1 : 0;
}

/**
 * `cowork handoff export|import`: move an in-progress session between sessions or installations
 * as a versioned package under `<workspace>/.cowork/handoffs/`.
 */
async function handoffCommand(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0];
  const exportUsage =
    "Usage: cowork handoff export <managedSessionId> | --task <taskId> [--out <dir in workspace>]";
  const importUsage =
    "Usage: cowork handoff import <package dir in .cowork/handoffs/> --environment <environmentId> [--agent <agentId>] [--title <title>] [--message <text>] [--dry-run | --expect-review <digest> [--apply-checkout <branch>]]";
  if (sub === "export") {
    const sessionId = ctx.parsed.rest[1];
    const taskId = getFlag(ctx.parsed, "--task");
    if (Boolean(sessionId) === Boolean(taskId)) return usageError(exportUsage);
    const targetDir = getFlag(ctx.parsed, "--out");
    const client = await connectedClient(ctx);
    try {
      const result = await client.request<SessionHandoffExportResult>(
        Methods.MANAGED_SESSION_EXPORT_HANDOFF,
        {
          ...(sessionId ? { sessionId } : { taskId }),
          ...(targetDir ? { targetDir: path.resolve(targetDir) } : {}),
        },
      );
      const warnings = Array.isArray(result.warnings) ? (result.warnings as string[]) : [];
      printLinesOrJson(ctx, result, [
        `Exported handoff package ${String(result.packageId)}`,
        `  manifest: ${String(result.manifestPath)}`,
        `  files copied: ${String(result.artifactsCopied)}`,
        ...(result.files ?? []).map(
          (file) => `    ${JSON.stringify(file.path)} · ${file.size} bytes · ${file.sha256}`,
        ),
        ...(result.manifestChecksum ? [`  manifest SHA-256: ${result.manifestChecksum}`] : []),
        ...warnings.map((warning) => `  note: ${warning}`),
        "The original session stays here. Keep it until you check the destination receipt.",
        "Copy the package folder into the target workspace's .cowork/handoffs/ and run:",
        `  cowork handoff import <path>/${String(result.packageId)} --environment <environmentId> --dry-run`,
      ]);
      return 0;
    } finally {
      client.close();
    }
  }
  if (sub === "import") {
    const manifestPath = ctx.parsed.rest[1];
    const environmentId = getFlag(ctx.parsed, "--environment");
    if (!manifestPath || !environmentId) return usageError(importUsage);
    const expectedReviewDigest = getFlag(ctx.parsed, "--expect-review");
    const applyCheckout = getFlag(ctx.parsed, "--apply-checkout");
    if (hasFlag(ctx.parsed, "--apply-checkout") && (!applyCheckout || !expectedReviewDigest))
      return usageError(importUsage);
    const dryRun = hasFlag(ctx.parsed, "--dry-run");
    if (
      hasFlag(ctx.parsed, "--expect-review") &&
      (dryRun || !expectedReviewDigest || !/^[0-9a-f]{64}$/.test(expectedReviewDigest))
    )
      return usageError(importUsage);
    const agentId = getFlag(ctx.parsed, "--agent");
    const title = getFlag(ctx.parsed, "--title");
    const message = getFlag(ctx.parsed, "--message");
    const client = await connectedClient(ctx);
    try {
      const result = await client.request<SessionHandoffImportResult>(
        Methods.MANAGED_SESSION_IMPORT_HANDOFF,
        {
          manifestPath: path.resolve(manifestPath),
          environmentId,
          ...(agentId ? { agentId } : {}),
          ...(title ? { title } : {}),
          ...(message ? { message } : {}),
          ...(dryRun ? { dryRun: true } : {}),
          ...(expectedReviewDigest ? { expectedReviewDigest } : {}),
          ...(applyCheckout ? { applyCheckout } : {}),
        },
      );
      const { review, receipt, skipped, restoredPaths: restored } = result;
      printLinesOrJson(ctx, result, [
        dryRun
          ? `Dry run of handoff ${String(result.packageId)}: nothing was written`
          : `Continued handoff ${String(result.packageId)} as managed session ${String(result.session?.id)}`,
        ...(review
          ? [
              `  original: workspace ${JSON.stringify(review.sourceWorkspaceId)} · task ${JSON.stringify(review.sourceTaskId)}`,
              `  destination: workspace ${review.destination.workspaceId} · environment ${review.destination.environmentId} v${review.destination.environmentRevision} · agent ${review.destination.agentId} v${review.destination.agentVersion}`,
              `  manifest SHA-256: ${review.manifestChecksum}`,
            ]
          : []),
        ...(review?.checkout
          ? [
              `  selected edits from ${review.checkout.branch} · base ${review.checkout.base} · source HEAD ${review.checkout.head}`,
              `  ${dryRun ? "target" : "applied as local edits"} · ${review.checkout.targetBranch} ${result.checkoutRoot ? JSON.stringify(result.checkoutRoot) : ""}`,
              ...review.checkout.files.map(
                (file) => `    ${JSON.stringify(file.path)} · ${file.size} bytes · ${file.sha256}`,
              ),
              ...(result.checkoutDiff ? [result.checkoutDiff] : []),
            ]
          : []),
        `  files ${dryRun ? "to restore" : "restored"}: ${restored.length}`,
        ...(review
          ? review.files.map(
              (file) =>
                `    ${file.alreadyPresent ? "unchanged" : dryRun ? "copy" : "copied"} · ${JSON.stringify(file.path)} · ${file.size} bytes · ${file.sha256}`,
            )
          : restored.map((entry) => `    ${JSON.stringify(entry)}`)),
        ...skipped.map((entry) => `  skipped: ${JSON.stringify(entry)}`),
        ...(dryRun && review
          ? [
              `To import exactly this plan, replace --dry-run with --expect-review ${review.reviewDigest}${review.checkout ? " --apply-checkout " + review.checkout.targetBranch : ""}`,
            ]
          : []),
        ...(receipt
          ? [
              `Destination receipt ${receipt.status} · ${new Date(receipt.recordedAt).toISOString()} · task ${receipt.taskId} · review ${receipt.reviewDigest}`,
            ]
          : []),
        "Keep the original until the destination receipt matches. The checksum cannot verify the sender.",
        "Check the destination separately. Rerun tests there and review pending approvals again.",
      ]);
      return 0;
    } finally {
      client.close();
    }
  }
  process.stderr.write(`${exportUsage}\n${importUsage}\n`);
  return 1;
}

async function sessions(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "list";
  if (sub === "list") {
    return runDirectCommandProcess(ctx, [
      "--sessions-list",
      "--limit",
      String(parseLimit(ctx, 50)),
      ...(hasFlag(ctx.parsed, "--include-archived") ? ["--include-archived"] : []),
    ]);
  }
  if (sub === "show") {
    const id = ctx.parsed.rest[1];
    if (!id) return usageError("Usage: cowork sessions show <sessionId>");
    return runDirectCommandProcess(ctx, [
      "--sessions-show",
      "--session-id",
      id,
      "--limit",
      String(parseLimit(ctx, 200)),
    ]);
  }
  if (sub === "export") {
    const id = ctx.parsed.rest[1];
    if (!id) return usageError("Usage: cowork sessions export <sessionId> [--output <file>]");
    return runDirectCommandProcess(ctx, [
      "--sessions-export",
      "--session-id",
      id,
      ...(getFlag(ctx.parsed, "--output") ? ["--output", getFlag(ctx.parsed, "--output")!] : []),
      "--limit",
      String(parseLimit(ctx, 1000)),
    ]);
  }
  if (sub === "rename") {
    const id = ctx.parsed.rest[1];
    const name = ctx.parsed.rest.slice(2).join(" ").trim() || getFlag(ctx.parsed, "--name");
    if (!id || !name) return usageError("Usage: cowork sessions rename <sessionId> <name>");
    return runDirectCommandProcess(ctx, ["--sessions-rename", "--session-id", id, "--name", name]);
  }
  if (sub === "archive") {
    const id = ctx.parsed.rest[1];
    if (!id) return usageError("Usage: cowork sessions archive <sessionId>");
    return runDirectCommandProcess(ctx, ["--sessions-archive", "--session-id", id]);
  }
  if (sub === "delete") {
    const id = ctx.parsed.rest[1];
    if (!id) return usageError("Usage: cowork sessions delete <sessionId> --yes");
    return runDirectCommandProcess(ctx, [
      "--sessions-delete",
      "--session-id",
      id,
      ...(hasFlag(ctx.parsed, "--yes") ? ["--yes"] : []),
    ]);
  }
  if (sub === "prune") {
    return runDirectCommandProcess(ctx, [
      "--sessions-prune",
      ...sessionPruneDirectArgs(ctx),
      ...(hasFlag(ctx.parsed, "--yes") ? ["--yes"] : []),
      ...(hasFlag(ctx.parsed, "--dry-run") ? ["--dry-run"] : []),
      ...(hasFlag(ctx.parsed, "--include-archived") ? ["--include-archived"] : []),
      ...(hasFlag(ctx.parsed, "--all") ? ["--all"] : []),
      ...(hasFlag(ctx.parsed, "--vacuum") ? ["--vacuum"] : []),
    ]);
  }
  process.stderr.write("Usage: cowork sessions list|show|export|rename|archive|delete|prune\n");
  return 1;
}

async function tasks(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "list";
  if (!hasFlag(ctx.parsed, "--remote")) {
    if (sub === "list") {
      return runDirectCommandProcess(ctx, [
        "--tasks-list",
        "--limit",
        String(parseLimit(ctx, 50)),
        ...(hasFlag(ctx.parsed, "--active") ? ["--active"] : []),
        ...(hasFlag(ctx.parsed, "--cli") ? ["--cli"] : []),
      ]);
    }
    if (sub === "cancel") {
      const taskId = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--task-id");
      if (!taskId) return usageError("Usage: cowork tasks cancel <taskId>");
      return runDirectCommandProcess(ctx, ["--tasks-cancel", "--task-id", taskId]);
    }
    if (sub === "attach") {
      const taskId = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--task-id");
      if (!taskId) return usageError("Usage: cowork tasks attach <taskId>");
      return runDirectCommandProcess(ctx, [
        "--tasks-attach",
        ...(hasFlag(ctx.parsed, "--exit-on-input") ? ["--exit-on-input"] : []),
        "--task-id",
        taskId,
        "--limit",
        String(parseLimit(ctx, 200)),
      ]);
    }
    if (sub === "stale") {
      return runDirectCommandProcess(ctx, [
        "--tasks-stale",
        "--limit",
        String(parseLimit(ctx, 100)),
      ]);
    }
    if (sub === "plan") {
      // Only the estimate exists: cost and duration from this profile's history (WP16).
      if (!hasFlag(ctx.parsed, "--estimate")) {
        return usageError('Usage: cowork tasks plan --estimate "task prompt" [--model <id>]');
      }
      const prompt = ctx.parsed.rest.slice(1).join(" ").trim();
      const model = getFlag(ctx.parsed, "--model");
      return runDirectCommandProcess(ctx, [
        "--task-plan-estimate",
        "--prompt",
        prompt,
        ...(model ? ["--model", model] : []),
      ]);
    }
    if (sub === "cleanup") {
      return runDirectCommandProcess(ctx, [
        "--tasks-cleanup",
        ...(hasFlag(ctx.parsed, "--interrupted-cli") ? ["--interrupted-cli"] : []),
        ...(hasFlag(ctx.parsed, "--yes") ? ["--yes"] : []),
        "--limit",
        String(parseLimit(ctx, 1000)),
      ]);
    }
    return usageError("Usage: cowork tasks list|cancel|attach|stale|cleanup|plan");
  }

  const client = await connectedClient(ctx);
  try {
    if (sub === "list") {
      const payload = await client.request(METHODS.TASK_LIST, {
        limit: parseLimit(ctx, 50),
        offset: 0,
      });
      const rows = extractArrayPayload<TaskLike>(payload, "tasks");
      const filtered = hasFlag(ctx.parsed, "--active")
        ? rows.filter(
            (task) =>
              !!task.status &&
              classifyRunOutcome({ ...task, status: task.status }).exitCode === null,
          )
        : rows;
      printLinesOrJson(
        ctx,
        filtered === rows
          ? payload
          : Array.isArray(payload)
            ? filtered
            : { ...(payload as Payload), tasks: filtered },
        filtered.length ? filtered.map(formatTask) : ["No matching remote tasks found."],
      );
      return 0;
    }
    if (sub === "cancel") {
      const taskId = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--task-id");
      if (!taskId) return usageError("Usage: cowork tasks cancel <taskId> --remote");
      const payload = await client.request(METHODS.TASK_CANCEL, { taskId });
      printLinesOrJson(ctx, payload, [`Cancelled task ${taskId}.`]);
      return 0;
    }
    if (sub === "attach") {
      const taskId = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--task-id");
      if (!taskId) return usageError("Usage: cowork tasks attach <taskId> --remote");
      return await streamTask(client, taskId, ctx);
    }
    return usageError("Remote usage: cowork tasks list|cancel|attach --remote");
  } finally {
    client.close();
  }
}

/** `cowork agent-card [publish on|off]`: print CoWork's agent card, or publish it (WP16). */
async function agentCard(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0];
  if (!sub) return runDirectCommandProcess(ctx, ["--agent-card"]);
  if (sub === "publish") {
    const value = ctx.parsed.rest[1];
    if (value !== "on" && value !== "off") {
      return usageError("Usage: cowork agent-card publish on|off");
    }
    return runDirectCommandProcess(ctx, ["--agent-card-publish", "--name", value]);
  }
  return usageError("Usage: cowork agent-card [publish on|off]");
}

async function logs(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "latest";
  if (sub === "latest")
    return runDirectCommandProcess(ctx, ["--logs-latest", "--limit", String(parseLimit(ctx, 80))]);
  if (sub === "tail")
    return runDirectCommandProcess(ctx, ["--logs-tail", "--limit", String(parseLimit(ctx, 80))]);
  if (sub === "grep") {
    const query = ctx.parsed.rest.slice(1).join(" ").trim() || getFlag(ctx.parsed, "--query");
    if (!query) return usageError("Usage: cowork logs grep <query>");
    return runDirectCommandProcess(ctx, [
      "--logs-grep",
      "--query",
      query,
      "--limit",
      String(parseLimit(ctx, 80)),
    ]);
  }
  process.stderr.write("Usage: cowork logs latest|tail|grep\n");
  return 1;
}

async function tools(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "list";
  if (sub === "list") return runDirectCommandProcess(ctx, ["--tools-list"]);
  if (sub === "info" || sub === "enable" || sub === "disable") {
    const target =
      ctx.parsed.rest[1] || getFlag(ctx.parsed, "--category") || getFlag(ctx.parsed, "--tool");
    if (!target) return usageError(`Usage: cowork tools ${sub} <category-or-tool>`);
    return runDirectCommandProcess(ctx, [`--tools-${sub}`, "--name", target]);
  }
  if (sub === "auto-approve") {
    const [, target, state] = ctx.parsed.rest;
    if (!target || !state) return usageError(COMMAND_AUTO_APPROVE_USAGE);
    return runDirectCommandProcess(ctx, [
      "--tools-auto-approve",
      "--name",
      target,
      "--prompt",
      state,
    ]);
  }
  process.stderr.write("Usage: cowork tools list|info|enable|disable|auto-approve\n");
  return 1;
}

/**
 * Direct runner arguments of the read-only memory commands (docs/linked-memory-design.md §5):
 * `cowork mcp serve --memory [--workspace <id|name>] [--history]` and
 * `cowork memory search "<text>" [--workspace <id|name>] [--limit <n>] [--json]`.
 * Returns a usage message instead when the command line is incomplete.
 */
export function buildMemoryDirectArgs(parsed: ParsedArgs): string[] | { usage: string } {
  const workspace = getFlag(parsed, "--workspace") || getFlag(parsed, "--workspace-id");
  const scope = workspace ? ["--workspace-id", workspace] : [];
  if (parsed.command === "mcp") {
    if (parsed.rest[0] !== "serve" || !hasFlag(parsed, "--memory")) {
      return { usage: MCP_SERVE_USAGE };
    }
    return ["--memory-mcp-serve", ...scope, ...(hasFlag(parsed, "--history") ? ["--history"] : [])];
  }
  const query = parsed.rest.slice(1).join(" ").trim() || getFlag(parsed, "--query") || "";
  if (parsed.rest[0] !== "search" || !query) return { usage: MEMORY_SEARCH_USAGE };
  const limit = getFlag(parsed, "--limit");
  return ["--memory-search", "--query", query, ...scope, ...(limit ? ["--limit", limit] : [])];
}

const MCP_SERVE_USAGE =
  "Usage: cowork mcp serve --memory [--workspace <id|name>] [--history]   (read-only memory over stdio)";
const MEMORY_SEARCH_USAGE =
  'Usage: cowork memory search "<text>" [--workspace <id|name>] [--limit <n>] [--json]';

async function memoryCommand(ctx: CommandContext): Promise<number> {
  const args = buildMemoryDirectArgs(ctx.parsed);
  if (!Array.isArray(args)) return usageError(args.usage);
  return runDirectCommandProcess(ctx, args);
}

async function mcp(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "list";
  if (sub === "list") return runDirectCommandProcess(ctx, ["--mcp-list"]);
  if (sub === "serve") {
    const args = buildMemoryDirectArgs(ctx.parsed);
    if (!Array.isArray(args)) return usageError(args.usage);
    // stdout carries MCP messages: no --json and nothing else printed there.
    return runDirectCommandProcess({ ...ctx, json: false }, args);
  }
  if (sub === "add") {
    const name = getFlag(ctx.parsed, "--name") || ctx.parsed.rest[1];
    if (!name)
      return usageError("Usage: cowork mcp add --name <name> (--command <cmd> | --url <url>)");
    return runDirectCommandProcess(ctx, [
      "--mcp-add",
      "--name",
      name,
      ...(getFlag(ctx.parsed, "--transport")
        ? ["--transport", getFlag(ctx.parsed, "--transport")!]
        : []),
      ...(getFlag(ctx.parsed, "--command") ? ["--command", getFlag(ctx.parsed, "--command")!] : []),
      ...(getFlag(ctx.parsed, "--url") ? ["--url", getFlag(ctx.parsed, "--url")!] : []),
      "--cwd",
      path.resolve(getFlag(ctx.parsed, "--cwd") || process.cwd()),
    ]);
  }
  if (sub === "remove" || sub === "enable" || sub === "disable" || sub === "test") {
    const id = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--name");
    if (!id && sub !== "test") return usageError(`Usage: cowork mcp ${sub} <serverId>`);
    return runDirectCommandProcess(ctx, [`--mcp-${sub}`, ...(id ? ["--name", id] : [])]);
  }
  process.stderr.write("Usage: cowork mcp list|add|remove|enable|disable|test|serve\n");
  return 1;
}

async function skills(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "list";
  if (sub === "list")
    return runDirectCommandProcess(ctx, ["--skills-list", "--limit", String(parseLimit(ctx, 200))]);
  if (sub === "info") {
    const id = ctx.parsed.rest.slice(1).join(" ").trim();
    if (!id) return usageError("Usage: cowork skills info <skillId-or-name>");
    return runDirectCommandProcess(ctx, ["--skills-info", "--name", id]);
  }
  if (sub === "audit") return runDirectCommandProcess(ctx, ["--skills-audit"]);
  process.stderr.write("Usage: cowork skills list|info|audit\n");
  return 1;
}

async function models(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "list";
  if (sub === "list")
    return runDirectCommandProcess(ctx, ["--models-list", "--limit", String(parseLimit(ctx, 100))]);
  process.stderr.write("Usage: cowork models list\n");
  return 1;
}

async function backup(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "create";
  if (sub === "create") {
    return runDirectCommandProcess(ctx, [
      "--backup-create",
      ...(getFlag(ctx.parsed, "--output") ? ["--output", getFlag(ctx.parsed, "--output")!] : []),
      "--limit",
      String(parseLimit(ctx, 500)),
      ...(hasFlag(ctx.parsed, "--include-secrets") ? ["--include-secrets"] : []),
      ...(hasFlag(ctx.parsed, "--yes") ? ["--yes"] : []),
    ]);
  }
  if (sub === "restore") {
    const file = ctx.parsed.rest[1] || getFlag(ctx.parsed, "--output");
    if (!file) return usageError("Usage: cowork backup restore <backup.json> [--dry-run] [--yes]");
    return runDirectCommandProcess(ctx, [
      "--backup-restore",
      "--output",
      file,
      ...(hasFlag(ctx.parsed, "--dry-run") ? ["--dry-run"] : []),
      ...(hasFlag(ctx.parsed, "--yes") ? ["--yes"] : []),
    ]);
  }
  process.stderr.write("Usage: cowork backup create|restore\n");
  return 1;
}

async function importCommand(ctx: CommandContext): Promise<number> {
  const source = getFlag(ctx.parsed, "--from") || ctx.parsed.rest[0];
  if (!source) {
    return usageError(
      "Usage: cowork import --from hermes|openclaw|claude-code|cursor [--dry-run] [--with-secrets] [--workspace-id <id>]",
    );
  }
  const workspaceId = getFlag(ctx.parsed, "--workspace-id");
  return runDirectCommandProcess(ctx, [
    "--agent-import",
    "--from",
    source,
    ...(workspaceId ? ["--workspace-id", workspaceId] : []),
    ...(hasFlag(ctx.parsed, "--dry-run") ? ["--dry-run"] : []),
    ...(hasFlag(ctx.parsed, "--with-secrets") ? ["--with-secrets"] : []),
  ]);
}

async function security(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "audit";
  if (sub === "audit") return runDirectCommandProcess(ctx, ["--security-audit"]);
  if (sub === "rules") {
    const action = ctx.parsed.rest[1] || "list";
    if (action === "list") {
      return runDirectCommandProcess(ctx, [
        "--security-rules-list",
        ...(getFlag(ctx.parsed, "--workspace-id")
          ? ["--workspace-id", getFlag(ctx.parsed, "--workspace-id")!]
          : []),
      ]);
    }
    if (action === "remove") {
      const ruleId = ctx.parsed.rest[2] || getFlag(ctx.parsed, "--rule-id");
      if (!ruleId) return usageError("Usage: cowork security rules remove <ruleId> --yes");
      return runDirectCommandProcess(ctx, [
        "--security-rules-remove",
        "--rule-id",
        ruleId,
        ...(hasFlag(ctx.parsed, "--yes") ? ["--yes"] : []),
      ]);
    }
  }
  const agentSecurityCommands = new Set([
    "status",
    "findings",
    "finding",
    "decisions",
    "inventory",
    "scan",
    "check-rules",
    "hooks",
    "case",
    "prune",
  ]);
  if (agentSecurityCommands.has(sub)) {
    if (hasFlag(ctx.parsed, "--remote")) return remoteAgentSecurity(ctx, sub);
    if (sub === "status") {
      return runDirectCommandProcess(ctx, [
        "--agent-security-status",
        ...(hasFlag(ctx.parsed, "--refresh") ? ["--refresh"] : []),
      ]);
    }
    if (sub === "findings") {
      return runDirectCommandProcess(ctx, [
        "--agent-security-findings",
        "--limit",
        String(parseLimit(ctx, 100)),
        ...(getFlag(ctx.parsed, "--task-id")
          ? ["--task-id", getFlag(ctx.parsed, "--task-id")!]
          : []),
      ]);
    }
    if (sub === "finding") {
      const findingId = ctx.parsed.rest[1];
      const findingStatus = ctx.parsed.rest[2];
      if (!findingId || !findingStatus) {
        return usageError(
          "Usage: cowork security finding <findingId> open|acknowledged|resolved|false_positive",
        );
      }
      return runDirectCommandProcess(ctx, [
        "--agent-security-finding-update",
        "--rule-id",
        findingId,
        "--category",
        findingStatus,
      ]);
    }
    if (sub === "decisions") {
      return runDirectCommandProcess(ctx, [
        "--agent-security-decisions",
        "--limit",
        String(parseLimit(ctx, 100)),
        ...(getFlag(ctx.parsed, "--task-id")
          ? ["--task-id", getFlag(ctx.parsed, "--task-id")!]
          : []),
      ]);
    }
    if (sub === "inventory") {
      return runDirectCommandProcess(ctx, [
        hasFlag(ctx.parsed, "--refresh")
          ? "--agent-security-inventory-refresh"
          : "--agent-security-inventory",
      ]);
    }
    if (sub === "scan") return runDirectCommandProcess(ctx, ["--agent-security-scan"]);
    if (sub === "check-rules") {
      return runDirectCommandProcess(ctx, ["--agent-security-check-rules"]);
    }
    if (sub === "hooks") {
      const action = ctx.parsed.rest[1] || "status";
      const agent = ctx.parsed.rest[2];
      if (!agent || !["status", "install", "uninstall"].includes(action)) {
        return usageError("Usage: cowork security hooks status|install|uninstall <agent> [--yes]");
      }
      if (action !== "status" && !hasFlag(ctx.parsed, "--yes")) {
        return usageError(
          `Refusing to ${action} a hook without --yes. This changes ${agent}'s local configuration.`,
        );
      }
      return runDirectCommandProcess(ctx, [
        `--agent-security-hook-${action}`,
        "--name",
        agent,
        ...(hasFlag(ctx.parsed, "--yes") ? ["--yes"] : []),
      ]);
    }
    if (sub === "case") {
      const action = ctx.parsed.rest[1];
      const identifier = ctx.parsed.rest[2];
      if (action === "build") {
        const taskId = getFlag(ctx.parsed, "--task-id");
        if (!identifier || !taskId) {
          return usageError("Usage: cowork security case build <caseId> --task-id <taskId>");
        }
        return runDirectCommandProcess(ctx, [
          "--agent-security-case-build",
          "--name",
          identifier,
          "--task-id",
          taskId,
        ]);
      }
      if (action === "verify" && identifier) {
        return runDirectCommandProcess(ctx, ["--agent-security-case-verify", "--name", identifier]);
      }
      return usageError(
        "Usage: cowork security case build <caseId> --task-id <taskId> | case verify <bundleName>",
      );
    }
    if (!hasFlag(ctx.parsed, "--yes")) {
      return usageError("Refusing to prune agent security history without --yes.");
    }
    return runDirectCommandProcess(ctx, ["--agent-security-prune", "--yes"]);
  }
  process.stderr.write(
    "Usage: cowork security audit | rules list|remove | status|findings|decisions|inventory|scan|check-rules|hooks|prune\n",
  );
  return 1;
}

async function remoteAgentSecurity(ctx: CommandContext, sub: string): Promise<number> {
  const client = await connectedClient(ctx);
  try {
    let method: string;
    let params: Record<string, unknown> | undefined;
    if (sub === "status") {
      method = METHODS.AGENT_SECURITY_STATUS;
      params = { refresh: hasFlag(ctx.parsed, "--refresh") };
    } else if (sub === "findings") {
      method = METHODS.AGENT_SECURITY_FINDINGS_LIST;
      params = {
        limit: parseLimit(ctx, 100),
        ...(getFlag(ctx.parsed, "--task-id") ? { taskId: getFlag(ctx.parsed, "--task-id") } : {}),
      };
    } else if (sub === "finding") {
      const findingId = ctx.parsed.rest[1];
      const status = ctx.parsed.rest[2];
      if (!findingId || !status) {
        return usageError(
          "Usage: cowork security finding <findingId> open|acknowledged|resolved|false_positive --remote",
        );
      }
      method = METHODS.AGENT_SECURITY_FINDING_UPDATE;
      params = { findingId, status };
    } else if (sub === "decisions") {
      method = METHODS.AGENT_SECURITY_DECISIONS_LIST;
      params = {
        limit: parseLimit(ctx, 100),
        ...(getFlag(ctx.parsed, "--task-id") ? { taskId: getFlag(ctx.parsed, "--task-id") } : {}),
      };
    } else if (sub === "inventory") {
      method = hasFlag(ctx.parsed, "--refresh")
        ? METHODS.AGENT_SECURITY_INVENTORY_REFRESH
        : METHODS.AGENT_SECURITY_INVENTORY_LIST;
    } else if (sub === "scan") {
      method = METHODS.AGENT_SECURITY_SCAN;
    } else if (sub === "check-rules") {
      method = METHODS.AGENT_SECURITY_RULES_CHECK;
    } else if (sub === "hooks") {
      const action = ctx.parsed.rest[1] || "status";
      const agent = ctx.parsed.rest[2];
      if (!agent || !["status", "install", "uninstall"].includes(action)) {
        return usageError(
          "Usage: cowork security hooks status|install|uninstall <agent> [--yes] --remote",
        );
      }
      if (action !== "status" && !hasFlag(ctx.parsed, "--yes")) {
        return usageError(
          `Refusing to ${action} a hook without --yes. This changes ${agent}'s local configuration.`,
        );
      }
      method =
        action === "install"
          ? METHODS.AGENT_SECURITY_HOOK_INSTALL
          : action === "uninstall"
            ? METHODS.AGENT_SECURITY_HOOK_UNINSTALL
            : METHODS.AGENT_SECURITY_HOOK_STATUS;
      params = {
        agent,
        ...(action === "install" || action === "uninstall"
          ? { confirmation: `${action}:${agent}` }
          : {}),
      };
    } else if (sub === "case") {
      const action = ctx.parsed.rest[1];
      const identifier = ctx.parsed.rest[2];
      if (action === "build") {
        const taskId = getFlag(ctx.parsed, "--task-id");
        if (!identifier || !taskId) {
          return usageError(
            "Usage: cowork security case build <caseId> --task-id <taskId> --remote",
          );
        }
        method = METHODS.AGENT_SECURITY_CASE_BUILD;
        params = { caseId: identifier, taskId };
      } else if (action === "verify" && identifier) {
        method = METHODS.AGENT_SECURITY_CASE_VERIFY;
        params = { bundleName: identifier };
      } else {
        return usageError(
          "Usage: cowork security case build <caseId> --task-id <taskId> | case verify <bundleName> --remote",
        );
      }
    } else {
      if (!hasFlag(ctx.parsed, "--yes")) {
        return usageError("Refusing to prune agent security history without --yes.");
      }
      method = METHODS.AGENT_SECURITY_PRUNE;
      params = { confirmation: "prune" };
    }
    const payload = await client.request(method, params);
    printLinesOrJson(ctx, payload, [JSON.stringify(payload, null, 2)]);
    return 0;
  } finally {
    client.close();
  }
}

async function promptSize(ctx: CommandContext): Promise<number> {
  const text = ctx.parsed.rest.join(" ").trim();
  if (!text) return usageError("Usage: cowork prompt-size <prompt text>");
  return runDirectCommandProcess(ctx, ["--prompt-size", "--prompt", text]);
}

async function promptPreview(ctx: CommandContext): Promise<number> {
  const text = ctx.parsed.rest.join(" ").trim();
  if (!text) return usageError("Usage: cowork prompt-preview <prompt text>");
  return runDirectCommandProcess(ctx, ["--prompt-preview", "--prompt", text]);
}

function completions(ctx: CommandContext): number {
  const shell = ctx.parsed.rest[0] || getFlag(ctx.parsed, "--shell") || "zsh";
  process.stdout.write(renderCompletions(shell));
  return 0;
}

async function dashboard(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "open";
  if (sub === "status") return runDirectCommandProcess(ctx, ["--dashboard-status"]);
  if (sub !== "open") return usageError("Usage: cowork dashboard [open|status]");
  return launchDesktopApp([]);
}

async function openCommand(ctx: CommandContext): Promise<number> {
  const target = ctx.parsed.rest[0] || "dashboard";
  if (target === "dashboard") return launchDesktopApp([]);
  if (target === "task") {
    const taskId = ctx.parsed.rest[1];
    if (!taskId) return usageError("Usage: cowork open task <taskId>");
    return launchDesktopApp([`cowork://task/${taskId}`]);
  }
  return usageError("Usage: cowork open dashboard | cowork open task <taskId>");
}

async function webCommand(ctx: CommandContext): Promise<number> {
  const sub = ctx.parsed.rest[0] || "open";
  if (!isWebSubcommand(sub) || ctx.parsed.rest.length > 1) return usageError(WEB_USAGE);
  const client = await connectedClient(ctx);
  try {
    if (sub === "status") {
      const status = (await client.request(Methods.WEB_STATUS)) as BrowserAppStatusPayload;
      printLinesOrJson(ctx, status, formatBrowserAppStatus(status));
      return 0;
    }
    if (sub === "sign-out") {
      const result = (await client.request(Methods.WEB_SIGN_OUT)) as { signedOut?: number };
      const count = typeof result?.signedOut === "number" ? result.signedOut : 0;
      printLinesOrJson(ctx, result, [
        count === 1 ? "Signed out 1 browser." : `Signed out ${count} browsers.`,
      ]);
      return 0;
    }

    const link = parseSignInLink(await client.request(Methods.WEB_SIGN_IN_LINK));
    if (ctx.json) {
      printJson(link);
      return 0;
    }
    if (sub === "link" || hasFlag(ctx.parsed, "--print")) {
      // The link alone on stdout, so it can be piped; the note goes to stderr.
      process.stdout.write(`${link.url}\n`);
      process.stderr.write(
        `Opens ${link.appUrl} and signs in one browser. ${linkLifetime(link.expiresAt)}\n`,
      );
      return 0;
    }
    if (await openSignInLinkPrivately(link.url)) {
      process.stdout.write(`Opened ${link.appUrl} in your browser.\n`);
      return 0;
    }
    process.stdout.write(
      [
        `Open this link in your browser to sign in. ${linkLifetime(link.expiresAt)}`,
        link.url,
        "It was not opened for you: on this system other local accounts can read the command line a browser starts with.",
      ].join("\n") + "\n",
    );
    return 0;
  } finally {
    client.close();
  }
}

async function connectedClient(ctx: CommandContext): Promise<ControlPlaneClient> {
  if (!ctx.connection.token) {
    const reason = ctx.discoveryError ? `\nAuto-discovery: ${ctx.discoveryError}` : "";
    throw new Error(
      [
        "No local CoWork OS GUI/control-plane connection is available yet.",
        reason,
        "Fix:",
        "  1. Make sure CoWork OS is running with Control Plane enabled.",
        "  2. Or run `cowork login --token <control-plane-token>` once.",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  const client = createClient(ctx);
  try {
    await client.connect();
  } catch (error) {
    client.close();
    if (ctx.autoDiscovered) {
      const source = ctx.discoverySource ? `\nDiscovered from: ${ctx.discoverySource}` : "";
      throw new Error(
        [
          `Found local CoWork OS GUI settings for ${ctx.connection.url}, but the Control Plane is not reachable.`,
          source,
          `Connection error: ${error instanceof Error ? error.message : String(error)}`,
          "Fix:",
          "  1. In the CoWork OS desktop app, enable/start Control Plane, or restart the app after this update.",
          "  2. Then run `cowork doctor`.",
          "  3. As a fallback, run `cowork login --token <control-plane-token>` once.",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    }
    throw error;
  }
  return client;
}

function createClient(ctx: CommandContext): ControlPlaneClient {
  return new ControlPlaneClient({
    url: ctx.connection.url,
    token: ctx.connection.token,
    deviceName: getFlag(ctx.parsed, "--device-name") || "cowork-cli",
  });
}

async function resolveWorkspaceId(
  client: ControlPlaneClient,
  ctx: CommandContext,
  cwd: string,
): Promise<string> {
  const explicit = getFlag(ctx.parsed, "--workspace-id");
  if (explicit) return explicit;
  const named = getFlag(ctx.parsed, "--workspace");
  const payload = await client.request(METHODS.WORKSPACE_LIST);
  const workspaces = extractArrayPayload<WorkspaceLike>(payload, "workspaces");
  const match = workspaces.find((workspace) => {
    if (named && workspace.name === named) return true;
    return workspace.path ? path.resolve(workspace.path) === cwd : false;
  });
  if (match?.id) return match.id;
  if (hasFlag(ctx.parsed, "--no-create-workspace")) {
    throw new Error(`No workspace found for ${cwd}. Run: cowork workspace create ${cwd}`);
  }
  const created = await client.request(METHODS.WORKSPACE_CREATE, {
    name: named || path.basename(cwd) || "Workspace",
    path: cwd,
  });
  const workspace = (created as Payload).workspace as WorkspaceLike | undefined;
  if (!workspace?.id)
    throw new Error("Workspace creation succeeded but no workspace id was returned.");
  if (!ctx.json) process.stdout.write(`Created workspace: ${formatWorkspace(workspace)}\n`);
  return workspace.id;
}

function streamTask(
  client: ControlPlaneClient,
  taskId: string,
  ctx: CommandContext,
): Promise<number> {
  return followRemoteTask(client, taskId, {
    limit: parseLimit(ctx, 200),
    json: ctx.json,
    exitOnInput: hasFlag(ctx.parsed, "--exit-on-input"),
  });
}

function printLinesOrJson(ctx: CommandContext, jsonValue: unknown, lines: string[]): void {
  if (ctx.json) {
    printJson(jsonValue);
    return;
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

function formatConfigWarnings(config: unknown): string[] {
  const warnings = extractArrayPayload<string>(config, "warnings");
  if (warnings.length === 0) return ["- config: ready"];
  return ["- warnings:", ...warnings.map((warning) => `  - ${warning}`)];
}

function formatProviders(llm: Payload): string[] {
  const providers = Array.isArray(llm.providers) ? llm.providers : [];
  const lines = [
    `Current provider: ${llm.currentProvider || "unknown"}`,
    `Current model: ${llm.currentModel || "default"}`,
  ];
  for (const provider of providers) {
    lines.push(`${provider.type || "unknown"}  ${provider.configured ? "configured" : "missing"}`);
  }
  return lines;
}

function parseLimit(ctx: CommandContext, fallback: number, flag = "--limit"): number {
  return sanitizeLimit(Number(getFlag(ctx.parsed, flag) || fallback), fallback);
}

function sessionPruneDirectArgs(ctx: CommandContext): string[] {
  const out: string[] = [];
  const pushValue = (flag: string, directFlag = flag) => {
    if (!hasFlag(ctx.parsed, flag)) return;
    const value = getFlag(ctx.parsed, flag);
    // Dropping a filter typed without a value would widen what the prune deletes.
    if (!value) throw new Error(`Missing value for ${flag}.`);
    out.push(directFlag, value);
  };

  pushValue("--days");
  pushValue("--older-than");
  pushValue("--newer-than");
  pushValue("--after");
  pushValue("--before");
  pushValue("--source");
  pushValue("--title");
  pushValue("--cwd", "--cwd-filter");
  pushValue("--provider");
  pushValue("--model");
  pushValue("--end-reason");
  pushValue("--min-tokens");
  pushValue("--max-tokens");
  pushValue("--min-cost");
  pushValue("--max-cost");
  pushValue("--limit");

  return out;
}

function sanitizeLimit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(2000, Math.floor(value)));
}

function providerEnvKey(providerType: string): string {
  const upper = providerType.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  return process.env[`${upper}_API_KEY`] || "";
}

const RESERVED_RUN_PROMPTS = new Set([
  "doctor",
  "status",
  "telemetry",
  "pulse",
  "version",
  "workspace",
  "workspaces",
  "tasks",
  "task",
  "tail",
  "approvals",
  "providers",
  "provider",
  "sessions",
  "session",
  "handoff",
  "logs",
  "log",
  "tools",
  "tool",
  "mcp",
  "memory",
  "skills",
  "skill",
  "models",
  "model",
  "backup",
  "import",
  "security",
  "dashboard",
  "open",
  "web",
]);

function isLikelyCommandPrompt(prompt: string): boolean {
  const normalized = prompt.trim().toLowerCase();
  return Boolean(normalized) && RESERVED_RUN_PROMPTS.has(normalized);
}

function usageError(message: string): number {
  process.stderr.write(`${message}\n`);
  return 1;
}

function launchDesktopApp(extraArgs: string[]): Promise<number> {
  const runtime = resolveDirectRuntime();
  if (!runtime.usesElectron) {
    process.stderr.write(
      "Launching the desktop app requires the Electron runtime from this installation.\n",
    );
    return Promise.resolve(1);
  }
  return new Promise((resolve, reject) => {
    const child = spawn(runtime.executable, [runtime.appPath, ...extraArgs], {
      cwd: process.cwd(),
      detached: true,
      stdio: "ignore",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "" },
    });
    child.on("error", reject);
    child.unref();
    process.stdout.write("Opened CoWork OS desktop app.\n");
    resolve(0);
  });
}

function renderCompletions(shell: string): string {
  const commands = [
    "doctor",
    "status",
    "version",
    "workspace",
    "run",
    "tail",
    "approvals",
    "approve",
    "reject",
    "providers",
    "sessions",
    "handoff",
    "tasks",
    "logs",
    "tools",
    "mcp",
    "memory",
    "skills",
    "models",
    "backup",
    "import",
    "security",
    "telemetry",
    "prompt-size",
    "prompt-preview",
    "dashboard",
    "open",
    "web",
    "completions",
  ];
  if (shell === "bash") {
    return [
      "_cowork_complete() {",
      `  COMPREPLY=( $(compgen -W "${commands.join(" ")}" -- "\${COMP_WORDS[1]}") )`,
      "}",
      "complete -F _cowork_complete cowork",
      "",
    ].join("\n");
  }
  if (shell === "fish") {
    return commands.map((command) => `complete -c cowork -f -a ${command}`).join("\n") + "\n";
  }
  return [
    "#compdef cowork",
    `_arguments '1:command:(${commands.join(" ")})' '*::arg:_files'`,
    "",
  ].join("\n");
}

function getFlag(parsed: ParsedArgs, flag: string): string | undefined {
  const value = parsed.flags.get(flag);
  return typeof value === "string" && value.trim() ? value : undefined;
}

function hasFlag(parsed: ParsedArgs, flag: string): boolean {
  return parsed.flags.has(flag);
}

function handleError(error: unknown): number {
  if (error instanceof ControlPlaneRequestError) {
    const code = error.code ? ` [${error.code}]` : "";
    process.stderr.write(`Control plane error${code}: ${error.message}\n`);
    return 1;
  }
  if (error instanceof Error) {
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
  process.stderr.write(`${String(error)}\n`);
  return 1;
}

function usage(): void {
  process.stdout.write(
    [
      "CoWork OS CLI",
      "",
      "Local-first commands do not require the desktop Control Plane. Use --remote only when you intentionally want the WebSocket control-plane path.",
      "",
      "Usage:",
      "  cowork",
      "  cowork version",
      "  cowork status",
      "  cowork doctor",
      "  cowork login --token <token> [--url ws://127.0.0.1:18789]",
      "  cowork daemon start [--background]",
      "  " + roomUsage,
      "  cowork workspace list",
      "  cowork workspace create [path]",
      '  cowork run "task prompt" [--cwd <path>] [--workspace-id <id>] [--access-profile <id>] [--permission-mode <mode>] [--provider <type>] [--model <id>] [--effort <level>] [--context-window <tokens>] [--max-output-tokens <tokens>] [--replay-reasoning] [--trajectory <file>] [--detach] [--force] [--exit-on-input] [--no-step-limit] [--keep-background] [--timeout-ms <ms>]',
      '  cowork run "task prompt" --remote [--url <ws-url>] [--token <token>] [--access-profile <id>] [--provider <type>] [--model <id>] [--no-step-limit]',
      "  cowork tail <taskId>",
      "  cowork tasks list [--active] [--cli]",
      "  cowork tasks cancel <taskId>",
      "  cowork tasks attach <taskId>",
      "  cowork tasks stale",
      "  cowork tasks cleanup --interrupted-cli --yes",
      '  cowork tasks plan --estimate "task prompt" [--model <id>]',
      "  cowork approvals",
      "  cowork approve <approvalId> --revision-hash <displayed-hash>",
      "  cowork reject <approvalId> --revision-hash <displayed-hash>",
      "  cowork providers list",
      "  cowork providers configure <provider> [--api-key <key>] [--model <model>]",
      "  cowork providers fallback list|add|remove",
      "  cowork sessions list|show|export|rename|archive|delete|prune",
      "  cowork handoff export <managedSessionId> | --task <taskId> [--out <dir>]",
      "  cowork handoff import <package> --environment <environmentId> [--agent <agentId>] [--dry-run | --expect-review <digest>]",
      "  cowork drill interrupt <fixture> [--live [--workspace <id>] [--check]] [--json]",
      "  cowork logs latest|tail|grep",
      "  cowork tools list|info|enable|disable",
      "  cowork tools auto-approve run_command|analyze_image on|off",
      "  cowork mcp list|add|remove|enable|disable|test",
      "  cowork mcp serve --memory [--workspace <id|name>] [--history]   Read-only CoWork OS memory for other agents (MCP over stdio)",
      '  cowork memory search "<text>" [--workspace <id|name>] [--limit <n>] [--json]',
      "  cowork skills list|info|audit",
      "  cowork agent-card [publish on|off]",
      "  cowork models list",
      "  cowork backup create|restore",
      "  cowork import --from hermes|openclaw|claude-code|cursor [--dry-run] [--with-secrets] [--workspace-id <id>]",
      "  cowork security audit",
      "  cowork security rules list|remove",
      "  cowork security status|findings|decisions|inventory|scan|check-rules",
      "  cowork security hooks status|install|uninstall <agent> [--yes]",
      "  cowork security case build <caseId> --task-id <taskId> | case verify <bundleName>",
      "  cowork telemetry status|show|on|off|send|reset|delete",
      "  cowork prompt-size <prompt text>",
      "  cowork prompt-preview <prompt text>",
      "  cowork completions zsh|bash|fish",
      "  cowork dashboard [open|status]",
      "  cowork open dashboard | cowork open task <taskId>",
      "  cowork web [open|link|status|sign-out] [--print]   Open the app in a browser; link prints a one-use sign-in link",
      "  cowork pact status|discover|send|grants|disconnect|authorizations|authorization|conversation|receipt",
      "",
      "Exit codes: 0 ok, 1 partial or unsuccessful, 3 needs user action, 130 client interrupted",
      "",
      "Global flags:",
      "  --profile <name>       Use a saved CLI profile",
      "  --url <ws-url>          Override control-plane URL for --remote commands",
      "  --token <token>         Override control-plane token for --remote commands",
      "  --json                  Print JSON output",
      "",
      "Remote env:",
      "  COWORK_CONTROL_PLANE_URL",
      "  COWORK_CONTROL_PLANE_TOKEN",
    ].join("\n"),
  );
}

if (typeof require !== "undefined" && require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  });
}
