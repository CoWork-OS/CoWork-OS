#!/usr/bin/env node

import "../electron/utils/node-tls-bootstrap";
import { MEMORY_MCP_SERVE_FLAG, protocolStdoutWriter } from "../electron/utils/direct-run-stdio";
import { presentApprovalRevision } from "../electron/agent/approval-revision";
import { toPlainAnswerText } from "../shared/answer-surfaces/blocks";
import { formatApproval } from "./format";
import { TaskRepository, WorkspaceRepository } from "../electron/database/repository-facades";
import {
  ApprovalRepository,
  LLMModelRepository,
  SkillRepository,
  TaskSessionMetadataRepository,
  WorkspacePermissionRuleRepository,
} from "../electron/database/repository-facades";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import type Database from "better-sqlite3";
import { DatabaseManager } from "../electron/database/schema";
import { SecureSettingsRepository } from "../electron/database/SecureSettingsRepository";
import {
  TaskEventRepository,
  TaskSessionMetadataStore,
  TaskStore,
  WorkspaceStore,
} from "../electron/database/repositories";
import {
  SessionRetentionService,
  type SessionRetentionFilters,
  type TaskSessionSummary,
} from "../electron/sessions/SessionRetentionService";
import { AgentDaemon } from "../electron/agent/daemon";
import { generateAndApplyTaskTitle } from "../electron/agent/task-title-generator";
import { LLMProviderFactory } from "../electron/agent/llm";
import { SearchProviderFactory } from "../electron/agent/search";
import {
  BuiltinToolsSettingsManager,
  type ToolCategoryConfig,
} from "../electron/agent/tools/builtin-settings";
import { GuardrailManager } from "../electron/guardrails/guardrail-manager";
import { AppearanceManager } from "../electron/settings/appearance-manager";
import { PersonalityManager } from "../electron/settings/personality-manager";
import { MemoryFeaturesManager } from "../electron/settings/memory-features-manager";
import { MemoryService } from "../electron/memory/MemoryService";
import { MCPClientManager } from "../electron/mcp/client/MCPClientManager";
import { MCPSettingsManager } from "../electron/mcp/settings";
import { ControlPlaneSettingsManager } from "../electron/control-plane/settings";
import { AGENT_CARD_PATH, buildCoworkAgentCard } from "../electron/agent-card/agent-card";
import { buildTaskEstimate } from "../electron/agent-card/task-estimate";
import { estimateTaskCost, estimateTaskDuration } from "../electron/agent/llm/usage-telemetry";
import { DEFAULT_MCP_SETTINGS } from "../electron/mcp/types";
import { getUserDataDir } from "../electron/utils/user-data-dir";
import { frontmatterString, parseFrontmatterBlock } from "../electron/utils/skill-frontmatter";
import { LLMSettingsSchema, MCPSettingsSchema } from "../electron/utils/validation";
import { importProcessEnvToSettings, migrateEnvToSettings } from "../electron/utils/env-migration";
import {
  getEnvSettingsImportModeFromArgsOrEnv,
  shouldImportEnvSettingsFromArgsOrEnv,
} from "../electron/utils/runtime-mode";
import { canRespondToTaskRequest } from "../shared/run-outcome-presentation";
import { classifyRunOutcome } from "../shared/run-outcome";
import { isTerminalTaskStatus } from "../shared/task-status";
import type { AgentConfig, CliTaskOwnership, LLMProviderType, Task } from "../shared/types";
import { DEFAULT_WORKSPACE_PERMISSIONS } from "../shared/types";
import { BUILTIN_ACCESS_PROFILE_IDS, type AccessProfileId } from "../shared/access-profiles";
import { secretReferenceSourceLabel } from "../shared/secret-references";
import {
  assertNotAnthropicSubscriptionToken,
  removeAnthropicSubscriptionTokens,
} from "../shared/anthropic-subscription-token";
import { buildTaskTitle, CliAnswerDisplay } from "./format";
import { runAgentImportCommand } from "./agent-import-command";
import { API_KEY_STDIN_FLAG, receiveApiKey } from "./api-key-handoff";
import { runMemoryOutboundCommand } from "./memory-outbound-command";
import { getBackgroundProcessManager } from "../electron/agent/tools/background-processes";
import { settleBackgroundProcesses } from "./background-processes-at-exit";
import { NumbatService } from "../electron/security/numbat";
import { PermissionSettingsManager } from "../electron/security/permission-settings-manager";
import type { AgentSecurityFindingStatus } from "../shared/agent-security";
import { requiresAgentSecurityConfirmation } from "./agent-security-confirmation";
import { PulseService } from "../electron/telemetry/pulse-service";
import type { PulsePreviewState } from "../shared/pulse";
import { onFirstStopSignal, shouldRunDirectRunEntrypoint } from "./direct-runtime";
import { checkRunAccessProfile } from "./run-access-profile";
import {
  normalizeProviderType,
  resolveRunModelPin,
  resolveSupportedProviderType,
} from "./run-model-pin";
import { assertTrajectoryWritable, TrajectoryFile } from "./trajectory-file";
import { describeCommandAutoApprove, setCommandAutoApprove } from "./command-auto-approve";
import {
  assertEffortSupported,
  resolveRunModelSettings,
  type RunModelFlags,
} from "./run-model-options";
import {
  clientStopOutcome,
  describeUserActionStop,
  followedTaskOutcome,
  formatCliTaskOutcome,
  validateRunTimeoutMs,
  type CliTaskOutcome,
} from "./run-wait";
import { startDatabaseWorker, stopDatabaseWorker } from "../electron/database/async/runtime";
import { FtsWorkerClient } from "../electron/database/FtsWorkerClient";
import {
  describePactSignInPause,
  runPactDirectCommand,
  type PactDirectAction,
  type PactDirectArgs,
} from "./pact-commands";
import {
  startHostPerfMonitor,
  type HostPerfMonitorHandle,
} from "../electron/utils/host-perf-monitor";

type Payload = Record<string, unknown>;
const isPayload = (value: unknown): value is Payload =>
  !!value && typeof value === "object" && !Array.isArray(value);
const payloadRecord = (value: unknown): Payload => (isPayload(value) ? value : {});

interface DirectRunArgs extends PactDirectArgs {
  /** `cowork run`: stop with exit code 3 instead of waiting when a person must act. */
  exitOnInput?: boolean;
  /** Let one plan step run as long as the task's own limits allow. */
  noStepLimit?: boolean;
  /** Leave background processes the run started (a server, for example) running afterwards. */
  keepBackground?: boolean;
  /** `cowork run`: cancel the task and exit 1 when it hasn't finished after this long. */
  timeoutMs?: number;
  /** `cowork run`: request settings for the run's model, as typed. */
  modelFlags?: RunModelFlags;
  /** `cowork run`: write the task's trajectory (ATIF JSON) to this file. */
  trajectory?: string;
  command:
    | "run"
    | "doctor"
    | "version"
    | "status"
    | "providers-list"
    | "providers-fallback-list"
    | "providers-fallback-add"
    | "providers-fallback-remove"
    | "workspace-list"
    | "workspace-create"
    | "tail"
    | "approvals-list"
    | "providers-configure"
    | "agent-import"
    | "sessions-list"
    | "sessions-show"
    | "sessions-export"
    | "sessions-rename"
    | "sessions-archive"
    | "sessions-delete"
    | "sessions-prune"
    | "tasks-list"
    | "tasks-cancel"
    | "tasks-attach"
    | "tasks-stale"
    | "tasks-cleanup"
    | "logs-latest"
    | "logs-tail"
    | "logs-grep"
    | "tools-list"
    | "tools-info"
    | "tools-enable"
    | "tools-disable"
    | "tools-auto-approve"
    | "mcp-list"
    | "mcp-add"
    | "mcp-remove"
    | "mcp-enable"
    | "mcp-disable"
    | "mcp-test"
    | "skills-list"
    | "skills-info"
    | "skills-audit"
    | "agent-card"
    | "agent-card-publish"
    | "task-plan-estimate"
    | "models-list"
    | "backup-create"
    | "backup-restore"
    | "security-audit"
    | "security-rules-list"
    | "security-rules-remove"
    | "agent-security-status"
    | "agent-security-findings"
    | "agent-security-finding-update"
    | "agent-security-decisions"
    | "agent-security-inventory"
    | "agent-security-inventory-refresh"
    | "agent-security-scan"
    | "agent-security-check-rules"
    | "agent-security-hook-status"
    | "agent-security-hook-install"
    | "agent-security-hook-uninstall"
    | "agent-security-case-build"
    | "agent-security-case-verify"
    | "agent-security-prune"
    | "prompt-size"
    | "prompt-preview"
    | "dashboard-status"
    | "pulse"
    | "pact"
    | "memory-search"
    | "memory-mcp-serve";
  prompt: string;
  cwd: string;
  taskId?: string;
  sessionId?: string;
  limit?: number;
  days?: number;
  providerType?: string;
  apiKey?: string;
  /** The key is read from stdin, never from an argument (see api-key-handoff.ts). */
  apiKeyFromStdin?: boolean;
  model?: string;
  baseUrl?: string;
  output?: string;
  query?: string;
  name?: string;
  transport?: string;
  commandLine?: string;
  url?: string;
  category?: string;
  tool?: string;
  ruleId?: string;
  workspaceName?: string;
  title?: string;
  workspaceId?: string;
  olderThan?: string;
  newerThan?: string;
  after?: string;
  before?: string;
  source?: string;
  cwdFilter?: string;
  endReason?: string;
  minTokens?: string;
  maxTokens?: string;
  minCost?: string;
  maxCost?: string;
  shellAccess?: boolean;
  accessProfileId?: AccessProfileId;
  permissionMode?: AgentConfig["permissionMode"];
  detach?: boolean;
  detachedWorker?: boolean;
  readyFile?: string;
  activeOnly?: boolean;
  cliOnly?: boolean;
  interruptedCli?: boolean;
  includeSecrets?: boolean;
  includeArchived?: boolean;
  all?: boolean;
  vacuum?: boolean;
  yes?: boolean;
  dryRun?: boolean;
  /** `cowork import`: the agent home to import (hermes, openclaw). */
  importSource?: string;
  withSecrets?: boolean;
  refresh?: boolean;
  pulseAction?: "status" | "show" | "on" | "off" | "send" | "reset" | "delete";
  /** `cowork mcp serve --memory`: offer history_search (still needs Context awareness). */
  history?: boolean;
  json?: boolean;
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const args = parseDirectRunArgs(argv);
  if (args.command === "run" && !args.prompt) {
    process.stderr.write('Usage: cowork-direct-run --prompt "task" [--cwd <path>]\n');
    return 1;
  }

  process.env.COWORK_HEADLESS = process.env.COWORK_HEADLESS || "1";
  const allowEnvImport = shouldImportEnvForCommand(args.command);
  if (allowEnvImport) {
    process.env.COWORK_IMPORT_ENV_SETTINGS =
      process.env.COWORK_IMPORT_ENV_SETTINGS ||
      (hasProviderEnv() ? "1" : process.env.COWORK_IMPORT_ENV_SETTINGS || "");
  }

  let daemon: AgentDaemon | null = null;
  let hostPerfMonitor: HostPerfMonitorHandle | null = null;
  let ftsWorkerClient: FtsWorkerClient | null = null;
  let openDbManager: DatabaseManager | null = null;
  let mcpClientManager: MCPClientManager | null = null;
  let taskRepo: TaskRepository | null = null;
  let activeTaskId: string | null = null;
  let activeCliRunId: string | null = null;
  let activeInterruptPolicy: CliTaskOwnership["interruptPolicy"] = "cancel";
  let cliHeartbeat: ReturnType<typeof setInterval> | null = null;
  let ownershipWrite = Promise.resolve();
  let done = false;
  // Set by onSignal, which then finishes the run itself: cancel, shut down, exit 130.
  let interrupted = false;
  let removeSignalHandlers: (() => void) | null = null;
  let titleGeneration: Promise<void> | undefined;
  let trajectory: TrajectoryFile | null = null;
  const restoreConsole = installCliLogFilter();

  try {
    if (args.command === "run") validateRunTimeoutMs(args.timeoutMs);
    const modelSettings = resolveRunModelSettings(args.modelFlags ?? {});
    if (args.trajectory !== undefined) {
      if (!args.trajectory.trim()) throw new Error("--trajectory needs a file path.");
      args.trajectory = path.resolve(args.trajectory);
      await assertTrajectoryWritable(args.trajectory);
    }
    if (args.command === "providers-configure" && args.apiKeyFromStdin) {
      args.apiKey = await receiveApiKey(process.stdin);
    }
    // Schema initialization runs in a bootstrap worker (DB6).
    const dbManager = await DatabaseManager.open();
    openDbManager = dbManager;
    dbManager.beginRun("cli");
    hostPerfMonitor = startHostPerfMonitor({ runtime: "cli" });
    // Opt-in database worker (async SQLite plan, DB2); starts after schema setup.
    await startDatabaseWorker({ dbPath: dbManager.getDatabasePath(), runtime: "cli" });
    // Opens the data key that seals secrets before anything reads them (utils/safe-storage).
    // One handle for this run's direct database work (also used by the memory commands below).
    const runDb = dbManager.getDatabase();
    await new SecureSettingsRepository(runDb).openDataKey(getUserDataDir());
    taskRepo = new TaskRepository(dbManager.getDatabase());

    LLMProviderFactory.initialize();
    SearchProviderFactory.initialize();
    GuardrailManager.initialize();
    AppearanceManager.initialize();
    PersonalityManager.initialize();
    MemoryFeaturesManager.initialize();

    if (allowEnvImport) {
      await migrateEnvToSettings();
    }
    if (allowEnvImport && shouldImportEnvSettingsFromArgsOrEnv()) {
      await importProcessEnvToSettings({
        mode: getEnvSettingsImportModeFromArgsOrEnv(),
      });
    }

    const localResult = await runLocalMetadataCommand(dbManager, args);
    if (localResult !== null) return localResult;

    // `--shell` is retained as a compatibility alias for old scripts. New
    // tasks are always governed by an access profile, never by a workspace
    // shell mutation.
    const requestedAccessProfileId =
      args.accessProfileId ||
      (args.shellAccess ? BUILTIN_ACCESS_PROFILE_IDS.askForApproval : undefined);
    if (args.command === "run") {
      // Fail before the task exists and the runtime starts: a task whose access profile
      // doesn't resolve pauses at start until a person picks another one.
      checkRunAccessProfile(
        {
          ...(requestedAccessProfileId ? { accessProfileId: requestedAccessProfileId } : {}),
          ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
        },
        PermissionSettingsManager.loadSettings(),
      );
    }

    MemoryService.initialize(dbManager);
    // Off-main-thread memory search, as on desktop; without it prompt recall returns nothing.
    ftsWorkerClient = new FtsWorkerClient(dbManager.getDatabasePath());
    MemoryService.initFtsWorker(ftsWorkerClient);

    if (args.command === "memory-search" || args.command === "memory-mcp-serve") {
      // Read-only memory for other agents: no agent runtime, no MCP clients, no task.
      const workspaceStore = new WorkspaceRepository(runDb);
      const listWorkspaces = async () =>
        (await workspaceStore.findAll()).filter((workspace) => !workspace.isTemp);
      const protocolOut = protocolStdoutWriter();
      return await runMemoryOutboundCommand(
        {
          command: args.command,
          query: args.query,
          workspace: args.workspaceId,
          history: args.history,
          limit: args.limit,
          json: args.json,
        },
        {
          db: runDb,
          listWorkspaces,
          listWorkspacePaths: async () => (await listWorkspaces()).map((w) => w.path),
          stdin: process.stdin,
          writeOut: (text) =>
            protocolOut && args.command === "memory-mcp-serve"
              ? protocolOut(text)
              : process.stdout.write(text),
          writeErr: (text) => process.stderr.write(text),
        },
      );
    }

    daemon = new AgentDaemon(dbManager, { startupRecovery: false });
    removeSignalHandlers = onFirstStopSignal(onSignal);
    await daemon.initialize();

    if (args.command === "pact") {
      const pactDaemon = daemon;
      return await runPactDirectCommand(pactDaemon, args, (payload, text) =>
        writeEvent(args, payload, text),
      );
    }

    try {
      mcpClientManager = MCPClientManager.getInstance();
      await mcpClientManager.initialize();
    } catch (error) {
      const message = `[MCP] ${error instanceof Error ? error.message : String(error)}`;
      writeEvent(args, { type: "mcp_error", message }, message);
    }

    const workspace = await resolveWorkspace(daemon, args);
    const cliRunId = randomUUID();
    const cliOwnership: CliTaskOwnership = {
      owner: "cowork-run",
      runId: cliRunId,
      pid: process.pid,
      startedAt: Date.now(),
      cwd: path.resolve(args.cwd),
      mode: args.detachedWorker || args.detach ? "detached" : "attached",
      interruptPolicy: args.detachedWorker || args.detach ? "detach" : "cancel",
      lastSeenAt: Date.now(),
    };
    const modelPin = resolveRunModelPin(
      {
        // Model settings belong to one model, so they pin the current one when none is named.
        provider:
          args.providerType ||
          (modelSettings?.modelOptions && !args.model
            ? LLMProviderFactory.getConfigStatus().currentProvider
            : undefined),
        model: args.model,
      },
      {
        configStatus: () => LLMProviderFactory.getConfigStatus(),
        resolveSelection: (config, options) =>
          LLMProviderFactory.resolveTaskModelSelection(config, options),
      },
    );
    if (modelPin) assertEffortSupported(modelSettings, modelPin.agentConfig.providerType);
    const agentConfig: AgentConfig = {
      ...(requestedAccessProfileId ? { accessProfileId: requestedAccessProfileId } : {}),
      ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
      ...modelPin?.agentConfig,
      ...modelSettings,
      ...(args.noStepLimit ? { noStepLimit: true } : {}),
      cli: cliOwnership,
    };

    getBackgroundProcessManager().setKeepAfterExit(!!args.keepBackground);
    const task = await daemon.createTask({
      title: args.title || buildTaskTitle(args.prompt),
      prompt: args.prompt,
      workspaceId: workspace.id,
      agentConfig,
      autoStart: false,
    });
    if (!args.title) {
      const taskDaemon = daemon;
      titleGeneration = generateAndApplyTaskTitle(task, args.prompt, taskRepo, (taskId, title) =>
        taskDaemon.emitTaskTitleUpdated(taskId, title),
      );
    }
    activeTaskId = task.id;
    activeCliRunId = cliRunId;
    activeInterruptPolicy = cliOwnership.interruptPolicy;
    startCliHeartbeat();

    writeEvent(
      args,
      {
        type: "task_created",
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
          workspaceId: task.workspaceId,
        },
      },
      `Created task: ${task.id}  ${task.title}`,
    );
    if (modelPin) {
      const { providerType, modelKey } = modelPin.agentConfig;
      writeEvent(
        args,
        {
          type: "task_model",
          taskId: task.id,
          providerType,
          modelKey,
          modelId: modelPin.modelId,
          ...modelSettings,
        },
        `Model for this run: ${providerType}/${modelPin.modelId}`,
      );
    }
    if (args.readyFile) {
      await writeDetachedReadyFile(args.readyFile, task);
    }

    if (args.trajectory) {
      const taskDaemon = daemon;
      trajectory = new TrajectoryFile({
        filePath: args.trajectory,
        task: { id: task.id, prompt: args.prompt },
        agent: {
          version: String((await readPackageInfo()).version || "unknown"),
          modelName: modelPin?.modelId,
          reasoningEffort: modelSettings?.modelOptions?.reasoningEffort,
        },
        source: {
          on: (event, listener) => taskDaemon.on(event, listener),
          getTaskById: async (id) => (await taskDaemon.getTaskById(id)) ?? undefined,
        },
        onError: (message) => writeError(args, message, task.id),
      });
    }
    const answers = observeTaskAnswers(daemon, task.id, args, () => done);
    daemon.on("task_status", (payload: Payload) => {
      if (done || payload?.taskId !== task.id) return;
      // Terminal events can precede a fresh snapshot or belong to an older run.
      if (["completed", "failed", "cancelled", "interrupted"].includes(String(payload.status)))
        return;
      const message = stringifyMessage(payload.message || payload.status);
      if (message) writeEvent(args, { type: "task_status", taskId: task.id, message }, message);
    });

    await daemon.startTask(task);
    const outcome = await waitForTerminalTask(daemon, task.id, args, () => interrupted, answers);
    if (interrupted) return await untilSignalExit();
    done = true;
    stopCliHeartbeat();
    if (outcome.outcome === "timed_out") {
      await daemon.cancelTask(task.id).catch(() => {
        // Best effort only. A timeout is a client result, independent of successful cancellation.
      });
      writeError(
        args,
        `Timed out after ${args.timeoutMs} ms. Check the task before retrying.`,
        task.id,
      );
    }
    await updateActiveCliOwnership({ endedAt: Date.now(), exitCode: outcome.exitCode });
    activeTaskId = null;
    activeCliRunId = null;
    return printTaskOutcome(args, outcome);
  } catch (error) {
    // After a signal the runtime is shut down under the run, so its errors aren't the run's.
    if (interrupted) return await untilSignalExit();
    done = true;
    stopCliHeartbeat();
    await updateActiveCliOwnership({ endedAt: Date.now(), exitCode: 1 }).catch(() => {});
    writeError(args, formatError(error));
    return 1;
  } finally {
    done = true;
    removeSignalHandlers?.();
    stopCliHeartbeat();
    hostPerfMonitor?.stop({ flush: true });
    await shutdownRuntime();
    await flushCliOutput();
    restoreConsole();
  }

  function onSignal(signal?: NodeJS.Signals): void {
    if (done) return;
    done = true;
    interrupted = true;
    stopCliHeartbeat();
    const taskId = activeTaskId;
    const shouldCancel =
      activeInterruptPolicy === "cancel" || signal === "SIGTERM" || signal === "SIGHUP";
    const settle = shouldCancel
      ? cancelActiveTask()
      : updateActiveCliOwnership({ endedAt: Date.now(), exitCode: 130 });
    void settle
      .catch(() => {})
      .finally(() => {
        if (taskId) printTaskOutcome(args, clientStopOutcome(taskId, "client_interrupted"));
        void shutdownRuntime().finally(async () => {
          await flushCliOutput();
          process.exit(130);
        });
      });
  }

  /** Parks the run while onSignal finishes it; it exits the process, so this never settles. */
  function untilSignalExit(): Promise<number> {
    return new Promise(() => {});
  }

  async function cancelActiveTask(): Promise<void> {
    const taskId = activeTaskId;
    if (!daemon || !taskId) return;
    try {
      await daemon.cancelTask(taskId);
    } catch {
      // Best-effort: SIGINT should still tear down the direct runner.
    } finally {
      await updateActiveCliOwnership({ endedAt: Date.now(), exitCode: 130 });
      activeTaskId = null;
      activeCliRunId = null;
    }
  }

  function startCliHeartbeat(): void {
    stopCliHeartbeat();
    cliHeartbeat = setInterval(() => {
      void updateActiveCliOwnership({ lastSeenAt: Date.now() }).catch(() => {});
    }, 5000);
  }

  function stopCliHeartbeat(): void {
    if (cliHeartbeat) {
      clearInterval(cliHeartbeat);
      cliHeartbeat = null;
    }
  }

  // Serialize metadata-only writes. An in-flight heartbeat must not erase the exit code.
  function updateActiveCliOwnership(updates: Partial<CliTaskOwnership>): Promise<void> {
    const taskId = activeTaskId;
    const runId = activeCliRunId;
    const repo = taskRepo;
    if (!repo || !taskId || !runId) return Promise.resolve();
    ownershipWrite = ownershipWrite
      .catch(() => {})
      .then(async () => {
        const task = await repo.findById(taskId);
        const cli = getCliOwnership(task);
        if (!task || !cli || cli.runId !== runId) return;
        await repo.update(taskId, {
          agentConfig: { ...task.agentConfig, cli: { ...cli, ...updates } },
        });
      });
    return ownershipWrite;
  }

  async function shutdownRuntime(): Promise<void> {
    // Looks up sub-agent tasks, so it needs the database.
    await trajectory?.finish();
    // Let the bounded metadata request finish before its database is closed.
    await titleGeneration;
    try {
      await mcpClientManager?.shutdown?.();
    } catch {
      // Best-effort.
    }
    settleBackgroundProcesses(!!args.keepBackground && !interrupted, (text) =>
      process.stderr.write(text),
    );
    try {
      await daemon?.shutdown();
    } catch {
      // Best-effort.
    }
    // Worker threads keep the process alive until they are stopped.
    ftsWorkerClient?.destroy();
    ftsWorkerClient = null;
    let drained = false;
    try {
      drained = (await stopDatabaseWorker()).drained;
    } catch {
      // Best-effort.
    }
    // Close the host connection too (DB6): an undrained worker leaves the run marked
    // incomplete for the next start.
    try {
      openDbManager?.close({ clean: drained });
    } catch {
      // Best-effort.
    }
    openDbManager = null;
  }
}

async function resolveWorkspace(daemon: AgentDaemon, args: DirectRunArgs) {
  if (args.workspaceId) {
    const workspace = daemon.getWorkspaceById(args.workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${args.workspaceId}`);
    return workspace;
  }

  const cwd = path.resolve(args.cwd);
  await fs.mkdir(cwd, { recursive: true });
  const existing = daemon.getWorkspaceByPath(cwd);
  if (existing) return existing;
  return daemon.createWorkspace(path.basename(cwd) || "Workspace", cwd);
}

function printTaskOutcome(args: DirectRunArgs, outcome: CliTaskOutcome): number {
  writeEvent(args, { ...outcome }, formatCliTaskOutcome(outcome));
  return outcome.exitCode;
}

export function observeTaskAnswers(
  daemon: Pick<AgentDaemon, "on">,
  taskId: string,
  args: DirectRunArgs,
  isDone: () => boolean,
) {
  const print = (message: string) => {
    if (!isDone()) writeEvent(args, { type: "assistant_message", taskId, message }, message);
  };
  const answers = new CliAnswerDisplay(taskId, print);
  daemon.on("assistant_message", (payload: Payload) => {
    if (isDone() || payload?.taskId !== taskId) return;
    const raw = stringifyMessage(payload.message || payload.text || payload.content);
    if (answers.deferPreview(payload, raw, true)) return;
    answers.flushPreview();
    const message = toPlainAnswerText(raw);
    if (!message) return;
    answers.assistant(message, payload.taskRunId ?? payload.runId);
    print(message);
  });
  return answers;
}

export async function waitForTerminalTask(
  daemon: AgentDaemon,
  taskId: string,
  args: DirectRunArgs,
  isInterrupted: () => boolean = () => false,
  answers = new CliAnswerDisplay(taskId),
): Promise<CliTaskOutcome> {
  let lastStatus = "";
  let announcedSignIn = "";
  const deadline = args.timeoutMs ? Date.now() + args.timeoutMs : Number.POSITIVE_INFINITY;
  while (true) {
    // A signal shuts the runtime down under this loop. Don't read the closing database.
    if (isInterrupted()) return clientStopOutcome(taskId, "client_interrupted");
    const task = await daemon.getTaskById(taskId);
    if (isInterrupted()) return clientStopOutcome(taskId, "client_interrupted");
    if (!task || task.id !== taskId) throw new Error(`Task disappeared: ${taskId}`);
    const final = followedTaskOutcome(task);
    if (final) {
      answers.flushPreview(task.resultSummary, task.runId);
      if (task.resultSummary) {
        const summary = toPlainAnswerText(task.resultSummary);
        if (args.json || answers.summary(summary, task.runId))
          writeEvent(args, { type: "result_summary", taskId, message: summary }, summary);
      }
      if (task.error) writeError(args, task.error, taskId);
      return final;
    }
    const display = classifyRunOutcome(task);
    if (task.status === "paused" || task.status === "blocked") {
      answers.flushPreview(task.resultSummary, task.runId);
    }
    const status = display.kind === "waiting" ? display.label : task.status;
    if (status !== lastStatus) {
      lastStatus = status;
      if (status !== "pending" && status !== "executing") {
        writeEvent(
          args,
          { type: "status", taskId, status: task.status, terminalStatus: task.terminalStatus },
          `Status: ${status}`,
        );
      }
    }
    if ((task.status === "paused" || task.status === "blocked") && canRespondToTaskRequest(task)) {
      // A PACT sign-in shows the business's own login link to the owner at this terminal.
      const signIn = await describePactSignInPause(daemon, taskId).catch(() => null);
      if (signIn && signIn.authorizationId !== announcedSignIn) {
        announcedSignIn = signIn.authorizationId;
        writeEvent(args, signIn.payload, signIn.text);
        if (args.exitOnInput || (!process.stdout.isTTY && !args.detachedWorker)) {
          return followedTaskOutcome(task, "pact_authorization")!;
        }
      }
    }
    const userAction = describeUserActionStop(task, { exitOnInput: args.exitOnInput === true });
    if (userAction) {
      writeEvent(args, userAction.payload, userAction.text);
      return followedTaskOutcome(task, String(userAction.payload.reason))!;
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      answers.flushPreview(task.resultSummary, task.runId);
      return clientStopOutcome(taskId, "timed_out");
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(500, remainingMs)));
  }
}

function parseDirectRunArgs(argv: string[]): DirectRunArgs {
  const args: DirectRunArgs = { command: "run", prompt: "", cwd: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case "--doctor":
        args.command = "doctor";
        break;
      case "--version":
        args.command = "version";
        break;
      case "--status":
        args.command = "status";
        break;
      case "--pulse":
        args.command = "pulse";
        break;
      case "--action":
        args.pulseAction = next as DirectRunArgs["pulseAction"];
        i++;
        break;
      case "--providers-list":
        args.command = "providers-list";
        break;
      case "--providers-fallback-list":
        args.command = "providers-fallback-list";
        break;
      case "--providers-fallback-add":
        args.command = "providers-fallback-add";
        break;
      case "--providers-fallback-remove":
        args.command = "providers-fallback-remove";
        break;
      case "--workspace-list":
        args.command = "workspace-list";
        break;
      case "--workspace-create":
        args.command = "workspace-create";
        break;
      case "--tail":
        args.command = "tail";
        break;
      case "--approvals-list":
        args.command = "approvals-list";
        break;
      case "--providers-configure":
        args.command = "providers-configure";
        break;
      case "--sessions-list":
        args.command = "sessions-list";
        break;
      case "--sessions-show":
        args.command = "sessions-show";
        break;
      case "--sessions-export":
        args.command = "sessions-export";
        break;
      case "--sessions-rename":
        args.command = "sessions-rename";
        break;
      case "--sessions-archive":
        args.command = "sessions-archive";
        break;
      case "--sessions-delete":
        args.command = "sessions-delete";
        break;
      case "--sessions-prune":
        args.command = "sessions-prune";
        break;
      case "--tasks-list":
        args.command = "tasks-list";
        break;
      case "--tasks-cancel":
        args.command = "tasks-cancel";
        break;
      case "--tasks-attach":
        args.command = "tasks-attach";
        break;
      case "--tasks-stale":
        args.command = "tasks-stale";
        break;
      case "--tasks-cleanup":
        args.command = "tasks-cleanup";
        break;
      case "--logs-latest":
        args.command = "logs-latest";
        break;
      case "--logs-tail":
        args.command = "logs-tail";
        break;
      case "--logs-grep":
        args.command = "logs-grep";
        break;
      case "--tools-list":
        args.command = "tools-list";
        break;
      case "--tools-info":
        args.command = "tools-info";
        break;
      case "--tools-enable":
        args.command = "tools-enable";
        break;
      case "--tools-disable":
        args.command = "tools-disable";
        break;
      case "--tools-auto-approve":
        args.command = "tools-auto-approve";
        break;
      case "--mcp-list":
        args.command = "mcp-list";
        break;
      case "--memory-search":
        args.command = "memory-search";
        break;
      case MEMORY_MCP_SERVE_FLAG:
        args.command = "memory-mcp-serve";
        break;
      case "--history":
        args.history = true;
        break;
      case "--mcp-add":
        args.command = "mcp-add";
        break;
      case "--mcp-remove":
        args.command = "mcp-remove";
        break;
      case "--mcp-enable":
        args.command = "mcp-enable";
        break;
      case "--mcp-disable":
        args.command = "mcp-disable";
        break;
      case "--mcp-test":
        args.command = "mcp-test";
        break;
      case "--skills-list":
        args.command = "skills-list";
        break;
      case "--agent-card":
        args.command = "agent-card";
        break;
      case "--agent-card-publish":
        args.command = "agent-card-publish";
        break;
      case "--task-plan-estimate":
        args.command = "task-plan-estimate";
        break;
      case "--skills-info":
        args.command = "skills-info";
        break;
      case "--skills-audit":
        args.command = "skills-audit";
        break;
      case "--models-list":
        args.command = "models-list";
        break;
      case "--backup-create":
        args.command = "backup-create";
        break;
      case "--backup-restore":
        args.command = "backup-restore";
        break;
      case "--agent-import":
        args.command = "agent-import";
        break;
      case "--from":
        args.importSource = next || "";
        i++;
        break;
      case "--with-secrets":
        args.withSecrets = true;
        break;
      case "--security-audit":
        args.command = "security-audit";
        break;
      case "--security-rules-list":
        args.command = "security-rules-list";
        break;
      case "--security-rules-remove":
        args.command = "security-rules-remove";
        break;
      case "--agent-security-status":
        args.command = "agent-security-status";
        break;
      case "--agent-security-findings":
        args.command = "agent-security-findings";
        break;
      case "--agent-security-finding-update":
        args.command = "agent-security-finding-update";
        break;
      case "--agent-security-decisions":
        args.command = "agent-security-decisions";
        break;
      case "--agent-security-inventory":
        args.command = "agent-security-inventory";
        break;
      case "--agent-security-inventory-refresh":
        args.command = "agent-security-inventory-refresh";
        break;
      case "--agent-security-scan":
        args.command = "agent-security-scan";
        break;
      case "--agent-security-check-rules":
        args.command = "agent-security-check-rules";
        break;
      case "--agent-security-hook-status":
        args.command = "agent-security-hook-status";
        break;
      case "--agent-security-hook-install":
        args.command = "agent-security-hook-install";
        break;
      case "--agent-security-hook-uninstall":
        args.command = "agent-security-hook-uninstall";
        break;
      case "--agent-security-case-build":
        args.command = "agent-security-case-build";
        break;
      case "--agent-security-case-verify":
        args.command = "agent-security-case-verify";
        break;
      case "--agent-security-prune":
        args.command = "agent-security-prune";
        break;
      case "--prompt-size":
        args.command = "prompt-size";
        break;
      case "--prompt-preview":
        args.command = "prompt-preview";
        break;
      case "--dashboard-status":
        args.command = "dashboard-status";
        break;
      case "--task-id":
        args.taskId = next || "";
        i++;
        break;
      case "--session-id":
        args.sessionId = next || "";
        i++;
        break;
      case "--provider":
        args.providerType = next || "";
        i++;
        break;
      case "--name":
        args.name = next || "";
        args.workspaceName = args.workspaceName || args.name;
        i++;
        break;
      case "--transport":
        args.transport = next || "";
        i++;
        break;
      case "--command":
        args.commandLine = next || "";
        i++;
        break;
      case "--url":
        args.url = next || "";
        i++;
        break;
      case "--output":
        args.output = next || "";
        i++;
        break;
      case "--query":
        args.query = next || "";
        i++;
        break;
      case "--category":
        args.category = next || "";
        i++;
        break;
      case "--tool":
        args.tool = next || "";
        i++;
        break;
      case "--rule-id":
        args.ruleId = next || "";
        i++;
        break;
      case API_KEY_STDIN_FLAG:
        args.apiKeyFromStdin = true;
        break;
      case "--model":
        args.model = next || "";
        i++;
        break;
      case "--base-url":
        args.baseUrl = next || "";
        i++;
        break;
      case "--limit":
        args.limit = sanitizeLimit(next);
        i++;
        break;
      case "--days":
        args.days = sanitizeDays(next);
        i++;
        break;
      case "--prompt":
        args.prompt = next || "";
        i++;
        break;
      case "--cwd":
        args.cwd = next || process.cwd();
        i++;
        break;
      case "--title":
        args.title = next || "";
        i++;
        break;
      case "--workspace-id":
        args.workspaceId = next || "";
        i++;
        break;
      case "--older-than":
        args.olderThan = next || "";
        i++;
        break;
      case "--newer-than":
        args.newerThan = next || "";
        i++;
        break;
      case "--after":
        args.after = next || "";
        i++;
        break;
      case "--before":
        args.before = next || "";
        i++;
        break;
      case "--source":
        args.source = next || "";
        i++;
        break;
      case "--cwd-filter":
        args.cwdFilter = next || "";
        i++;
        break;
      case "--end-reason":
        args.endReason = next || "";
        i++;
        break;
      case "--min-tokens":
        args.minTokens = next || "";
        i++;
        break;
      case "--max-tokens":
        args.maxTokens = next || "";
        i++;
        break;
      case "--min-cost":
        args.minCost = next || "";
        i++;
        break;
      case "--max-cost":
        args.maxCost = next || "";
        i++;
        break;
      case "--shell":
        args.shellAccess = true;
        break;
      case "--access-profile":
        args.accessProfileId = (next || "").trim() as AccessProfileId;
        i++;
        break;
      case "--permission-mode":
        args.permissionMode = (next || "").trim() as AgentConfig["permissionMode"];
        i++;
        break;
      case "--detach":
        args.detach = true;
        break;
      case "--detached-worker":
        args.detachedWorker = true;
        break;
      case "--ready-file":
        args.readyFile = next || "";
        i++;
        break;
      case "--active":
        args.activeOnly = true;
        break;
      case "--cli":
        args.cliOnly = true;
        break;
      case "--interrupted-cli":
        args.interruptedCli = true;
        break;
      case "--include-secrets":
        args.includeSecrets = true;
        break;
      case "--include-archived":
        args.includeArchived = true;
        break;
      case "--all":
        args.all = true;
        break;
      case "--vacuum":
        args.vacuum = true;
        break;
      case "--yes":
      case "-y":
        args.yes = true;
        break;
      case "--pact":
        args.command = "pact";
        args.pactAction = next as PactDirectAction;
        i++;
        break;
      case "--pact-domain":
        args.pactDomain = next;
        i++;
        break;
      case "--pact-card-url":
        args.pactCardUrl = next;
        i++;
        break;
      case "--pact-business":
        args.pactBusinessId = next;
        i++;
        break;
      case "--pact-message":
        args.pactMessage = next;
        i++;
        break;
      case "--pact-effect":
        args.pactEffect = next;
        i++;
        break;
      case "--pact-scope":
        args.pactScopes = [
          ...(args.pactScopes ?? []),
          ...String(next ?? "")
            .split(",")
            .filter(Boolean),
        ];
        i++;
        break;
      case "--pact-id":
        args.pactId = next;
        i++;
        break;
      case "--pact-conversation":
        args.pactConversationId = next;
        i++;
        break;
      case "--pact-reconcile":
        args.pactReconcile = next;
        i++;
        break;
      case "--exit-on-input":
        args.exitOnInput = true;
        break;
      case "--no-step-limit":
        args.noStepLimit = true;
        break;
      case "--keep-background":
        args.keepBackground = true;
        break;
      case "--trajectory":
        args.trajectory = next ?? "";
        i++;
        break;
      case "--effort":
        args.modelFlags = { ...args.modelFlags, effort: next ?? "" };
        i++;
        break;
      case "--context-window":
        args.modelFlags = { ...args.modelFlags, contextWindow: next ?? "" };
        i++;
        break;
      case "--max-output-tokens":
        args.modelFlags = { ...args.modelFlags, maxOutputTokens: next ?? "" };
        i++;
        break;
      case "--replay-reasoning":
        args.modelFlags = { ...args.modelFlags, replayReasoning: true };
        break;
      case "--timeout-ms":
        // Validated in main: an unreadable limit must not turn into no limit.
        args.timeoutMs = Number(next);
        i++;
        break;
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--refresh":
        args.refresh = true;
        break;
      case "--json":
        args.json = true;
        break;
      default:
        break;
    }
  }
  return args;
}

async function runLocalMetadataCommand(
  dbManager: DatabaseManager,
  args: DirectRunArgs,
): Promise<number | null> {
  const db = dbManager.getDatabase();
  const tasks = new TaskRepository(db);
  const taskEvents = new TaskEventRepository(db);
  const workspaces = new WorkspaceRepository(db);
  const approvals = new ApprovalRepository(db);
  const sessionMetadata = new TaskSessionMetadataRepository(db);
  // Synchronous like the task repositories it gets (storage slice C).
  const sessionRetention = new SessionRetentionService(
    new TaskStore(db),
    taskEvents,
    new TaskSessionMetadataStore(db),
    new WorkspaceStore(db),
  );

  if (String(args.command).startsWith("sessions-")) {
    await migrateLegacySessionMetadata(sessionMetadata);
  }

  switch (args.command) {
    case "pulse": {
      const pkg = await readPackageInfo();
      const service = new PulseService(db, { version: pkg.version, runtime: "cli" });
      try {
        const action = args.pulseAction || "status";
        let actionError: string | undefined;
        let sendOutcome: string | undefined;
        if (action === "on" || action === "off" || action === "reset") {
          const result =
            action === "reset"
              ? await service.resetIdentity()
              : await service.setEnabled(action === "on");
          if (!result.success) actionError = result.error || "pulse_operation_failed";
        }
        if (action === "send") {
          const result = await service.flush();
          sendOutcome = result.outcome;
          if (result.outcome === "error") actionError = result.error || "send_failed";
        }
        if (action === "delete") {
          const result = await service.deleteRemoteData();
          if (!result.success) {
            throw new Error(
              `Reporting is off; remote deletion is pending (${result.error || "deletion_failed"}). Run \`cowork telemetry delete\` again to retry.`,
            );
          }
        }
        const settings = await service.getSettings();
        writeEvent(
          args,
          { type: "pulse", action, ...(sendOutcome ? { sendOutcome } : {}), ...settings },
          action === "show"
            ? formatPulsePreview(settings.preview)
            : [
                `CoWork OS Pulse: ${
                  settings.deletion.state === "pending"
                    ? "off; deletion pending"
                    : settings.enabled
                      ? "on"
                      : "off"
                }`,
                `Consent: ${settings.consentState}`,
                `Installation: ${settings.installationId || "not created"}`,
                `Last sent: ${settings.lastSentAt ? new Date(settings.lastSentAt).toISOString() : "never"}`,
                `Last error: ${settings.lastErrorCode || "none"}`,
                ...(settings.deletion.state === "pending"
                  ? [
                      `Deletion error: ${settings.deletion.lastErrorCode || "not yet attempted"}`,
                      "Run `cowork telemetry delete` to retry deletion.",
                    ]
                  : []),
                ...(sendOutcome ? [`Send result: ${sendOutcome}`] : []),
                ...(actionError ? [`Action error: ${actionError}`] : []),
                `Next payload: ${describePulsePreview(settings.preview)}`,
                "Use `cowork telemetry show` to inspect it.",
              ].join("\n"),
        );
        return actionError && action !== "send" ? 1 : 0;
      } finally {
        await service.shutdown();
      }
    }
    case "doctor": {
      const providerStatus = LLMProviderFactory.getConfigStatus();
      const allWorkspaces = await workspaces.findAll();
      const payload = {
        type: "doctor",
        ok: true,
        runtime: "local",
        profileData: "local",
        currentProvider: providerStatus.currentProvider,
        currentModel: providerStatus.currentModel,
        configuredProviders: providerStatus.providers.filter((provider) => provider.configured),
        workspaceCount: allWorkspaces.length,
        cwd: path.resolve(args.cwd),
      };
      writeEvent(args, payload, formatDoctor(payload));
      return 0;
    }
    case "version": {
      const pkg = await readPackageInfo();
      const payload = {
        type: "version",
        version: pkg.version,
        name: pkg.name,
        node: process.versions.node,
        electron: process.versions.electron || null,
        platform: process.platform,
        arch: process.arch,
        userData: getUserDataDir(),
      };
      writeEvent(
        args,
        payload,
        [
          `CoWork OS ${pkg.version}`,
          `Node ${process.versions.node}`,
          ...(process.versions.electron ? [`Electron ${process.versions.electron}`] : []),
          `${process.platform} ${process.arch}`,
        ].join("\n"),
      );
      return 0;
    }
    case "providers-list": {
      const providerStatus = LLMProviderFactory.getConfigStatus();
      const llmSettings = LLMProviderFactory.loadSettings();
      const providers = providerStatus.providers.map((provider) => {
        const keySource = providerKeySource(llmSettings, provider.type);
        return keySource ? { ...provider, keySource } : provider;
      });
      const configured = providers.filter((provider) => provider.configured);
      writeEvent(
        args,
        {
          type: "providers",
          currentProvider: providerStatus.currentProvider,
          currentModel: providerStatus.currentModel,
          providers,
        },
        [
          `Current: ${providerStatus.currentProvider} (${providerStatus.currentModel || "default model"})`,
          ...(configured.length
            ? configured.map(
                (provider) =>
                  `- ${provider.name} (${provider.type}) configured${"keySource" in provider ? `, key from ${provider.keySource}` : ""}`,
              )
            : [
                "No local providers configured. Open Settings > LLM in the desktop app or import provider env settings.",
              ]),
        ].join("\n"),
      );
      return 0;
    }
    case "providers-configure": {
      if (!args.providerType)
        throw new Error(
          "Usage: cowork providers configure <provider> [--api-key <key>] [--model <model>] [--base-url <url>]",
        );
      const result = configureLocalProvider(args);
      writeEvent(
        args,
        { type: "provider_configured", providerType: result.providerType, model: result.model },
        `Configured local provider "${result.providerType}"${result.model ? ` (${result.model})` : ""}.`,
      );
      return 0;
    }
    case "workspace-list": {
      const allWorkspaces = await workspaces.findAll();
      const visibleWorkspaces = allWorkspaces.filter(
        (workspace) => !workspace.isTemp && !workspace.id.startsWith("__temp_workspace__"),
      );
      writeEvent(
        args,
        {
          type: "workspaces",
          workspaces: visibleWorkspaces,
          totalCount: allWorkspaces.length,
          hiddenTemporaryCount: allWorkspaces.length - visibleWorkspaces.length,
        },
        visibleWorkspaces.length
          ? [
              ...visibleWorkspaces.map(
                (workspace) => `${workspace.name}  ${workspace.path}  (${workspace.id})`,
              ),
              ...(allWorkspaces.length > visibleWorkspaces.length
                ? [
                    `Hidden temporary workspaces: ${allWorkspaces.length - visibleWorkspaces.length}`,
                  ]
                : []),
            ].join("\n")
          : "No local workspaces configured.",
      );
      return 0;
    }
    case "workspace-create": {
      const workspacePath = path.resolve(args.cwd);
      await fs.mkdir(workspacePath, { recursive: true });
      const existing = await workspaces.findByPath(workspacePath);
      const workspace =
        existing ||
        (await workspaces.create(
          args.workspaceName || path.basename(workspacePath) || "Workspace",
          workspacePath,
          { ...DEFAULT_WORKSPACE_PERMISSIONS },
        ));
      writeEvent(
        args,
        { type: "workspace", workspace, created: !existing },
        `${existing ? "Workspace exists" : "Created workspace"}: ${workspace.name}  ${workspace.path}  (${workspace.id})`,
      );
      return 0;
    }
    case "tail": {
      if (!args.taskId) throw new Error("Usage: cowork tail <taskId> [--limit <n>]");
      const task = await tasks.findById(args.taskId);
      if (!task) throw new Error(`Task not found: ${args.taskId}`);
      const events = taskEvents.findRecentByTaskId(args.taskId, args.limit || 200);
      writeEvent(
        args,
        { type: "task_events", task, events },
        events.length
          ? events.map((event) => formatTaskEventLine(event)).join("\n")
          : `No events found for task ${args.taskId}.`,
      );
      return 0;
    }
    case "approvals-list": {
      const rows = (await approvals.findPending(args.limit || 100)).map(presentApprovalRevision);
      writeEvent(
        args,
        { type: "approvals", approvals: rows },
        rows.length ? rows.map(formatApproval).join("\n") : "No pending approvals.",
      );
      return 0;
    }
    case "status":
    case "dashboard-status": {
      const providerStatus = LLMProviderFactory.getConfigStatus();
      const mcpSettings = MCPSettingsManager.loadSettings();
      const toolSettings = BuiltinToolsSettingsManager.loadSettings();
      const taskCounts = countTasksByStatus(db);
      const workspaceCount = (await workspaces.findAll()).length;
      const pendingApprovals = (await approvals.findPending(1000)).length;
      const enabledToolCategories = Object.entries(toolSettings.categories)
        .filter(([, value]) => value.enabled)
        .map(([key]) => key);
      const payload = {
        type: args.command === "dashboard-status" ? "dashboard_status" : "status",
        runtime: "local",
        controlPlaneRequired: false,
        currentProvider: providerStatus.currentProvider,
        currentModel: providerStatus.currentModel,
        configuredProviders: providerStatus.providers.filter((provider) => provider.configured),
        workspaceCount,
        taskCounts,
        pendingApprovals,
        mcpServers: mcpSettings.servers.length,
        enabledToolCategories,
      };
      writeEvent(
        args,
        payload,
        [
          "CoWork OS local status",
          "- runtime: local direct runner",
          "- control plane: not required",
          `- provider: ${providerStatus.currentProvider} (${providerStatus.currentModel || "default model"})`,
          `- workspaces: ${workspaceCount}`,
          `- tasks: ${formatCountMap(taskCounts) || "none"}`,
          `- pending approvals: ${pendingApprovals}`,
          `- mcp servers: ${mcpSettings.servers.length}`,
          `- enabled tool categories: ${enabledToolCategories.join(", ") || "none"}`,
        ].join("\n"),
      );
      return 0;
    }
    case "sessions-list":
      return listSessions(sessionRetention, args);
    case "sessions-show":
      return showSession(sessionRetention, sessionMetadata, args);
    case "sessions-export":
      return await exportSession(sessionRetention, args);
    case "sessions-rename":
      return renameSession(sessionRetention, args);
    case "sessions-archive":
      return archiveSession(sessionRetention, args);
    case "sessions-delete":
      return archiveSession(sessionRetention, args);
    case "sessions-prune":
      return await pruneSessions(sessionRetention, taskEvents, args);
    case "tasks-list":
      return listCliTasks(tasks, args);
    case "tasks-cancel":
      return cancelCliTask(tasks, args);
    case "tasks-attach":
      return await attachCliTask(tasks, new TaskEventRepository(db), args);
    case "tasks-stale":
      return listStaleCliTasks(tasks, args);
    case "tasks-cleanup":
      return cleanupStaleCliTasks(tasks, args);
    case "logs-latest":
    case "logs-tail":
    case "logs-grep":
      return await logsCommand(args);
    case "tools-list":
    case "tools-info":
    case "tools-enable":
    case "tools-disable":
      return toolsCommand(args);
    case "tools-auto-approve":
      return toolsAutoApproveCommand(args);
    case "mcp-list":
    case "mcp-add":
    case "mcp-remove":
    case "mcp-enable":
    case "mcp-disable":
      return mcpSettingsCommand(args);
    case "mcp-test":
      return await mcpTestCommand(args);
    case "skills-list":
    case "skills-info":
    case "skills-audit":
      return await skillsCommand(new SkillRepository(db), args);
    case "agent-card":
    case "agent-card-publish":
      return await agentCardCommand(args);
    case "task-plan-estimate":
      return await taskPlanEstimateCommand(args);
    case "models-list":
      return modelsCommand(new LLMModelRepository(db), args);
    case "providers-fallback-list":
    case "providers-fallback-add":
    case "providers-fallback-remove":
      return providerFallbackCommand(args);
    case "backup-create":
      return await createBackup(dbManager, args);
    case "backup-restore":
      return await restoreBackup(args);
    case "agent-import":
      return await runAgentImportCommand(
        {
          source: args.importSource,
          dryRun: args.dryRun === true,
          withSecrets: args.withSecrets === true,
          workspaceId: args.workspaceId,
        },
        {
          db,
          findWorkspace: async (workspaceId) => {
            const workspace = await workspaces.findById(workspaceId);
            return workspace && !workspace.isTemp
              ? { id: workspace.id, name: workspace.name, path: workspace.path }
              : null;
          },
          listWorkspacePaths: async () =>
            (await workspaces.findAll()).map((workspace) => workspace.path),
          write: (event, text) => writeEvent(args, event, text),
        },
      );
    case "security-audit":
      return securityAuditCommand(db, args);
    case "security-rules-list":
      return securityRulesListCommand(db, args);
    case "security-rules-remove":
      return securityRulesRemoveCommand(db, args);
    case "agent-security-status":
    case "agent-security-findings":
    case "agent-security-finding-update":
    case "agent-security-decisions":
    case "agent-security-inventory":
    case "agent-security-inventory-refresh":
    case "agent-security-scan":
    case "agent-security-check-rules":
    case "agent-security-hook-status":
    case "agent-security-hook-install":
    case "agent-security-hook-uninstall":
    case "agent-security-case-build":
    case "agent-security-case-verify":
    case "agent-security-prune":
      return await agentSecurityCommand(db, args);
    case "prompt-size":
    case "prompt-preview":
      return promptCommand(args);
    default:
      return null;
  }
}

function listSessions(sessionRetention: SessionRetentionService, args: DirectRunArgs): number {
  const limited = sessionRetention.listSessions({
    limit: args.limit || 50,
    includeArchived: args.includeArchived,
  });
  writeEvent(
    args,
    { type: "sessions", sessions: limited },
    limited.length ? limited.map(formatSessionSummaryLine).join("\n") : "No local sessions found.",
  );
  return 0;
}

async function showSession(
  sessionRetention: SessionRetentionService,
  sessionMetadata: TaskSessionMetadataRepository,
  args: DirectRunArgs,
): Promise<number> {
  const sessionId = requireSessionId(args);
  const rows = sessionRetention.tasksForSession(sessionId, args.limit || 200);
  const metadata = await sessionMetadata.findBySessionId(sessionId);
  if (rows.length === 0) throw new Error(`Session not found: ${sessionId}`);
  writeEvent(
    args,
    { type: "session", sessionId, metadata: metadata || null, tasks: rows },
    [
      `Session: ${sessionId}`,
      ...(metadata?.name ? [`Name: ${metadata.name}`] : []),
      ...(metadata?.archivedAt ? [`Archived: ${formatDate(metadata.archivedAt)}`] : []),
      ...rows.map(
        (task) =>
          `${formatDate(task.updatedAt || task.createdAt)}  ${cliTaskStatus(task)}  ${task.id}  ${task.title}`,
      ),
    ].join("\n"),
  );
  return 0;
}

async function exportSession(
  sessionRetention: SessionRetentionService,
  args: DirectRunArgs,
): Promise<number> {
  const sessionId = requireSessionId(args);
  const rows = sessionRetention.tasksForSession(sessionId, args.limit || 1000);
  if (rows.length === 0) throw new Error(`Session not found: ${sessionId}`);
  const payload = {
    type: "session_export",
    exportedAt: new Date().toISOString(),
    sessionId,
    tasks: rows,
  };
  if (args.output) {
    await fs.writeFile(path.resolve(args.output), JSON.stringify(payload, null, 2));
    writeEvent(args, payload, `Exported session ${sessionId} to ${path.resolve(args.output)}.`);
  } else {
    writeEvent(args, payload, JSON.stringify(payload, null, 2));
  }
  return 0;
}

function renameSession(sessionRetention: SessionRetentionService, args: DirectRunArgs): number {
  const sessionId = requireSessionId(args);
  const name = (args.name || args.title || "").trim();
  if (!name) throw new Error("Usage: cowork sessions rename <sessionId> <name>");
  sessionRetention.renameSession(sessionId, name);
  writeEvent(
    args,
    { type: "session_renamed", sessionId, name },
    `Renamed session ${sessionId} to "${name}".`,
  );
  return 0;
}

function archiveSession(sessionRetention: SessionRetentionService, args: DirectRunArgs): number {
  const sessionId = requireSessionId(args);
  const rows = sessionRetention.tasksForSession(sessionId, 10000);
  if (rows.length === 0) throw new Error(`Session not found: ${sessionId}`);
  if (args.command === "sessions-delete" && !args.yes) {
    writeEvent(
      args,
      { type: "session_archive_preview", sessionId, taskCount: rows.length, requiresYes: true },
      `Session ${sessionId} has ${rows.length} task(s). Re-run with --yes to archive it.`,
    );
    return 1;
  }
  const result = sessionRetention.archiveSession(sessionId);
  writeEvent(
    args,
    { type: "session_archived", sessionId, taskCount: result.taskCount, metadata: result.metadata },
    `Archived session ${sessionId}. No task data was deleted.`,
  );
  return 0;
}

export function buildSessionRetentionFilters(args: DirectRunArgs): SessionRetentionFilters {
  const minTokens = requireNonNegativeNumber("--min-tokens", args.minTokens);
  const maxTokens = requireNonNegativeNumber("--max-tokens", args.maxTokens);
  const minCost = requireNonNegativeNumber("--min-cost", args.minCost);
  const maxCost = requireNonNegativeNumber("--max-cost", args.maxCost);
  const title = requireFilterValue("--title", args.title);
  const source = requireFilterValue("--source", args.source);
  const cwd = requireFilterValue("--cwd-filter", args.cwdFilter);
  const provider = requireFilterValue("--provider", args.providerType);
  const model = requireFilterValue("--model", args.model);
  const endReason = requireFilterValue("--end-reason", args.endReason);
  const hasExplicitWindowOrSelection = Boolean(
    args.all ||
    args.olderThan ||
    args.newerThan ||
    args.after ||
    args.before ||
    title ||
    source ||
    cwd ||
    provider ||
    model ||
    endReason ||
    typeof minTokens === "number" ||
    typeof maxTokens === "number" ||
    typeof minCost === "number" ||
    typeof maxCost === "number",
  );
  const olderThanMs = args.all
    ? undefined
    : (requireDurationMs("--older-than", args.olderThan) ??
      (hasExplicitWindowOrSelection ? undefined : (args.days || 30) * 24 * 60 * 60 * 1000));

  return {
    limit: args.limit || 10000,
    includeArchived: args.includeArchived,
    all: args.all,
    olderThanMs,
    newerThanMs: requireDurationMs("--newer-than", args.newerThan),
    afterMs: requireTimestampMs("--after", args.after),
    beforeMs: requireTimestampMs("--before", args.before),
    title,
    source,
    cwd,
    provider,
    model,
    endReason,
    minTokens,
    maxTokens,
    minCost,
    maxCost,
  };
}

function formatSessionSummaryLine(session: TaskSessionSummary): string {
  const label =
    session.latestOutcome.kind === "active" ? session.latestStatus : session.latestOutcome.label;
  const archived = session.archivedAt ? "  archived" : "";
  const pinned = session.pinned ? "  pinned" : "";
  const tokenPart = session.totalTokens > 0 ? `  tokens=${session.totalTokens}` : "";
  const costPart = session.totalCost > 0 ? `  cost=${session.totalCost.toFixed(4)}` : "";
  return `${session.id}  ${session.title || "Untitled"}  tasks=${session.count}  latest=${label}  updated=${formatDate(session.updatedAt)}${tokenPart}${costPart}${pinned}${archived}`;
}

async function pruneSessions(
  sessionRetention: SessionRetentionService,
  taskEvents: TaskEventRepository,
  args: DirectRunArgs,
): Promise<number> {
  const filters = buildSessionRetentionFilters(args);
  const preview = await sessionRetention.pruneSessions(filters, { dryRun: true });
  if (!args.yes || args.dryRun) {
    writeEvent(
      args,
      { type: "sessions_prune_preview", ...preview, requiresYes: !args.yes },
      preview.sessions.length
        ? [
            `Would delete ${preview.sessionCount} terminal session(s) (${preview.taskCount} task(s)).`,
            ...preview.sessions.slice(0, 20).map(formatSessionSummaryLine),
            ...(preview.sessions.length > 20
              ? [`...and ${preview.sessions.length - 20} more.`]
              : []),
            ...(args.yes ? [] : ["Re-run with --yes to delete the listed sessions."]),
          ].join("\n")
        : "No matching terminal sessions found.",
    );
    return preview.sessions.length && !args.yes ? 1 : 0;
  }
  const result = await sessionRetention.pruneSessions(filters, { dryRun: false });
  const vacuumed = args.vacuum ? taskEvents.vacuumIfNeeded(0) : false;
  writeEvent(
    args,
    { type: "sessions_pruned", ...result, vacuumed },
    `Deleted ${result.sessionCount} session(s) and ${result.taskCount} task(s).${vacuumed ? " Vacuum completed." : ""}`,
  );
  return 0;
}

async function listCliTasks(taskRepo: TaskRepository, args: DirectRunArgs): Promise<number> {
  const rows = (await taskRepo.findAll(args.limit || 1000))
    .filter((task) => !args.activeOnly || classifyRunOutcome(task).exitCode === null)
    .filter((task) => !args.cliOnly || Boolean(getCliOwnership(task)))
    .slice(0, args.limit || 50);
  writeEvent(
    args,
    { type: "tasks", tasks: rows },
    rows.length ? rows.map(formatCliTaskLine).join("\n") : "No matching local tasks found.",
  );
  return 0;
}

export async function cancelCliTask(
  taskRepo: TaskRepository,
  args: DirectRunArgs,
): Promise<number> {
  const taskId = (args.taskId || args.name || args.prompt || "").trim();
  if (!taskId) throw new Error("Usage: cowork tasks cancel <taskId>");
  const task = await taskRepo.findById(taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  if (isTerminalTaskStatus(task.status)) {
    writeEvent(
      args,
      { type: "task_cancel_noop", task },
      `Task ${task.id} has ended. ${classifyRunOutcome(task).label}.`,
    );
    return 0;
  }
  if (!getCliOwnership(task)) {
    throw new Error(
      "Local task cancellation is limited to CLI-owned tasks. Use `cowork tasks cancel <taskId> --remote` to cancel a task owned by the desktop app.",
    );
  }
  if (!(await markTaskCancelled(taskRepo, task, "Task was stopped by CLI command", 130))) {
    writeError(args, "The run changed before cancellation. Check its current status.", taskId);
    return 1;
  }
  terminateCliOwner(task);
  writeEvent(args, { type: "task_cancelled", taskId: task.id }, `Cancelled task ${task.id}.`);
  return 0;
}

export async function attachCliTask(
  taskRepo: TaskRepository,
  eventRepo: TaskEventRepository,
  args: DirectRunArgs,
): Promise<number> {
  const taskId = (args.taskId || args.name || args.prompt || "").trim();
  if (!taskId) throw new Error("Usage: cowork tasks attach <taskId>");
  const seen = new Set<string>();
  const answers = CliAnswerDisplay.forAttachment(taskId, args.json === true, (payload, text) =>
    writeEvent(args, payload, text),
  );
  const printNewEvents = () => {
    const events = eventRepo.findRecentByTaskId(taskId, args.limit || 200);
    for (const event of events) {
      if (event.taskId && event.taskId !== taskId) continue;
      const key =
        event.id || `${event.timestamp}:${event.type}:${JSON.stringify(event.payload || {})}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size > (args.limit || 200) * 2) seen.delete(seen.values().next().value!);
      const data = payloadRecord(event.payload);
      const kind =
        typeof data.legacyType === "string" ? data.legacyType : event.legacyType || event.type;
      const answer = answers.event(kind, data);
      if (args.json || answer !== null)
        writeEvent(
          args,
          { type: "task_event", taskId, event },
          args.json ? "" : formatTaskEventLine(event, answer ?? undefined),
        );
    }
  };
  let interrupted = false;
  const removeSignals = onFirstStopSignal(() => {
    interrupted = true;
  });
  try {
    while (!interrupted) {
      printNewEvents();
      const task = await taskRepo.findById(taskId);
      if (interrupted) break;
      if (!task || task.id !== taskId) throw new Error(`Task not found: ${taskId}`);
      const action = describeUserActionStop(task, { exitOnInput: args.exitOnInput === true });
      const outcome = followedTaskOutcome(task, action ? String(action.payload.reason) : undefined);
      if (outcome) {
        printNewEvents();
        answers.finishAttachment(action ? undefined : task.resultSummary, task.runId);
        if (action) writeEvent(args, action.payload, action.text);
        return printTaskOutcome(args, outcome);
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return printTaskOutcome(args, clientStopOutcome(taskId, "client_interrupted"));
  } finally {
    removeSignals();
  }
}

async function listStaleCliTasks(taskRepo: TaskRepository, args: DirectRunArgs): Promise<number> {
  const rows = await findStaleCliTasks(taskRepo, args.limit || 1000);
  writeEvent(
    args,
    { type: "stale_cli_tasks", tasks: rows },
    rows.length ? rows.map(formatCliTaskLine).join("\n") : "No stale attached CLI tasks found.",
  );
  return rows.length ? 1 : 0;
}

async function cleanupStaleCliTasks(
  taskRepo: TaskRepository,
  args: DirectRunArgs,
): Promise<number> {
  if (!args.interruptedCli) {
    throw new Error("Usage: cowork tasks cleanup --interrupted-cli --yes");
  }
  const rows = await findStaleCliTasks(taskRepo, args.limit || 1000);
  if (!args.yes) {
    writeEvent(
      args,
      { type: "stale_cli_tasks_cleanup_preview", tasks: rows, requiresYes: true },
      rows.length
        ? `Would cancel ${rows.length} stale attached CLI task(s). Re-run with --yes.`
        : "No stale attached CLI tasks found.",
    );
    return rows.length ? 1 : 0;
  }
  const taskIds: string[] = [];
  for (const task of rows) {
    if (await markTaskCancelled(taskRepo, task, "CLI task owner exited before completion", 130))
      taskIds.push(task.id);
  }
  writeEvent(
    args,
    { type: "stale_cli_tasks_cleaned", taskIds },
    taskIds.length
      ? `Cancelled ${taskIds.length} stale attached CLI task(s).`
      : "No stale attached CLI tasks found.",
  );
  return 0;
}

async function logsCommand(args: DirectRunArgs): Promise<number> {
  const root = await findPackageRoot();
  const latest = path.join(root, "logs", "dev-latest.log");
  let text = "";
  try {
    text = await fs.readFile(latest, "utf8");
  } catch {
    writeEvent(
      args,
      { type: "logs", path: latest, exists: false },
      `No development log found at ${latest}.`,
    );
    return 1;
  }
  const limit = args.limit || 80;
  let lines = text.split(/\r?\n/).filter(Boolean);
  if (args.command === "logs-grep") {
    const query = (args.query || args.prompt || "").trim();
    if (!query) throw new Error("Usage: cowork logs grep <query>");
    lines = lines.filter((line) => line.toLowerCase().includes(query.toLowerCase()));
  }
  const tail = lines.slice(-limit);
  writeEvent(
    args,
    { type: "logs", path: latest, lines: tail },
    tail.length ? tail.join("\n") : "No matching log lines.",
  );
  return 0;
}

function toolsCommand(args: DirectRunArgs): number {
  const settings = BuiltinToolsSettingsManager.loadSettings();
  if (args.command === "tools-list") {
    const categories = Object.entries(settings.categories).map(([name, config]) => ({
      name,
      enabled: config.enabled,
      priority: config.priority,
      tools: BuiltinToolsSettingsManager.getToolsByCategory()[name] || [],
    }));
    writeEvent(
      args,
      { type: "tools", categories, overrides: settings.toolOverrides },
      categories
        .map(
          (category) =>
            `${category.name}  ${category.enabled ? "enabled" : "disabled"}  ${category.priority}  tools=${category.tools.length}`,
        )
        .join("\n"),
    );
    return 0;
  }
  const target = args.category || args.tool || args.name || args.prompt;
  if (!target) throw new Error("Usage: cowork tools info|enable|disable <category-or-tool>");
  const categories: Record<string, ToolCategoryConfig> = settings.categories;
  const isCategory = Boolean(categories[target]);
  if (args.command === "tools-info") {
    const payload = isCategory
      ? {
          type: "tool_category",
          name: target,
          ...categories[target],
          tools: BuiltinToolsSettingsManager.getToolsByCategory()[target] || [],
        }
      : {
          type: "tool",
          name: target,
          enabled: BuiltinToolsSettingsManager.isToolEnabled(target),
          category: BuiltinToolsSettingsManager.getToolCategory(target),
          priority: BuiltinToolsSettingsManager.getToolPriority(target),
          autoApprove: BuiltinToolsSettingsManager.getToolAutoApprove(target),
          timeoutMs: BuiltinToolsSettingsManager.getToolTimeoutMs(target),
        };
    writeEvent(args, payload, JSON.stringify(payload, null, 2));
    return 0;
  }
  const enabled = args.command === "tools-enable";
  if (isCategory) {
    BuiltinToolsSettingsManager.setCategoryEnabled(
      target as keyof typeof settings.categories,
      enabled,
    );
  } else {
    BuiltinToolsSettingsManager.setToolOverride(target, {
      enabled,
      priority: BuiltinToolsSettingsManager.getToolPriority(target),
    });
  }
  writeEvent(
    args,
    { type: "tool_updated", target, enabled },
    `${enabled ? "Enabled" : "Disabled"} ${isCategory ? "category" : "tool"} ${target}.`,
  );
  return 0;
}

function toolsAutoApproveCommand(args: DirectRunArgs): number {
  const { tool, enabled } = setCommandAutoApprove(args.name, args.prompt);
  writeEvent(
    args,
    { type: "tool_updated", target: tool, autoApprove: enabled },
    describeCommandAutoApprove(tool, enabled, getUserDataDir()),
  );
  return 0;
}

function mcpSettingsCommand(args: DirectRunArgs): number {
  MCPSettingsManager.initialize();
  if (args.command === "mcp-list") {
    const settings = MCPSettingsManager.getSettingsForDisplay();
    writeEvent(
      args,
      { type: "mcp_servers", servers: settings.servers },
      settings.servers.length
        ? settings.servers
            .map(
              (server) =>
                `${server.id}  ${server.name}  ${server.enabled ? "enabled" : "disabled"}  ${server.transport}  ${server.command || server.url || ""}`,
            )
            .join("\n")
        : "No MCP servers configured.",
    );
    return 0;
  }
  if (args.command === "mcp-add") {
    const name = (args.name || "").trim();
    if (!name)
      throw new Error("Usage: cowork mcp add --name <name> (--command <cmd> | --url <url>)");
    const transport = normalizeMcpTransport(
      args.transport || (args.url ? "streamable-http" : "stdio"),
    );
    const commandParts = args.commandLine ? splitCommandLine(args.commandLine) : [];
    if (transport === "stdio" && commandParts.length === 0)
      throw new Error("stdio MCP servers require --command.");
    if (transport !== "stdio" && !args.url)
      throw new Error(`${transport} MCP servers require --url.`);
    const server = MCPSettingsManager.addServer({
      name,
      enabled: true,
      transport,
      ...(transport === "stdio"
        ? { command: commandParts[0], args: commandParts.slice(1), cwd: path.resolve(args.cwd) }
        : { url: args.url }),
    });
    writeEvent(
      args,
      { type: "mcp_server_added", server },
      `Added MCP server ${server.name} (${server.id}).`,
    );
    return 0;
  }
  const id = args.name || args.prompt || "";
  if (!id) throw new Error("Usage: cowork mcp remove|enable|disable <serverId>");
  if (args.command === "mcp-remove") {
    const removed = MCPSettingsManager.removeServer(id);
    writeEvent(
      args,
      { type: "mcp_server_removed", id, removed },
      removed ? `Removed MCP server ${id}.` : `MCP server not found: ${id}.`,
    );
    return removed ? 0 : 1;
  }
  const enabled = args.command === "mcp-enable";
  const server = MCPSettingsManager.toggleServer(id, enabled);
  writeEvent(
    args,
    { type: "mcp_server_updated", id, enabled, server },
    server
      ? `${enabled ? "Enabled" : "Disabled"} MCP server ${id}.`
      : `MCP server not found: ${id}.`,
  );
  return server ? 0 : 1;
}

async function mcpTestCommand(args: DirectRunArgs): Promise<number> {
  MCPSettingsManager.initialize();
  const manager = MCPClientManager.getInstance();
  const target = args.name || args.prompt || "";
  if (target) {
    const result = await manager.testServer(target);
    writeEvent(
      args,
      { type: "mcp_test", id: target, ...result },
      result.success
        ? `MCP server ${target} connected. tools=${result.tools || 0}`
        : `MCP server ${target} failed: ${result.error}`,
    );
    return result.success ? 0 : 1;
  }
  const statuses = manager.getStatus();
  writeEvent(
    args,
    { type: "mcp_status", statuses },
    statuses.length
      ? statuses
          .map(
            (status) =>
              `${status.id}  ${status.name}  ${status.status}  tools=${status.tools.length}${status.error ? `  error=${status.error}` : ""}`,
          )
          .join("\n")
      : "No MCP servers configured.",
  );
  return statuses.some((status) => status.status === "error") ? 1 : 0;
}

/**
 * `cowork agent-card`: CoWork's own A2A card from this profile's skills, connectors and model
 * (WP16); `publish on|off` serves it at /.well-known/agent-card.json on the Control Plane.
 */
async function agentCardCommand(args: DirectRunArgs): Promise<number> {
  if (args.command === "agent-card-publish") {
    const value = String(args.name || "").toLowerCase();
    if (value !== "on" && value !== "off") {
      throw new Error("Usage: cowork agent-card publish on|off");
    }
    ControlPlaneSettingsManager.updateSettings({ publishAgentCard: value === "on" });
    writeEvent(
      args,
      { type: "agent_card_publish", published: value === "on" },
      value === "on"
        ? `The Control Plane now serves the agent card at ${AGENT_CARD_PATH} (it names your skills and connectors).`
        : `The Control Plane no longer serves ${AGENT_CARD_PATH}.`,
    );
    return 0;
  }
  const skills = (await readOnlySkillStatus(args)).skills.filter((skill) => !skill.disabled);
  const providerStatus = LLMProviderFactory.getConfigStatus();
  const pkg = await readPackageInfo();
  const card = buildCoworkAgentCard({
    version: String(pkg.version || ""),
    skills,
    mcpServers: MCPSettingsManager.loadSettings().servers.map((server) => ({
      id: server.id,
      name: server.name,
      enabled: server.enabled,
      tools: server.tools ?? [],
    })),
    model: { provider: providerStatus.currentProvider, modelId: providerStatus.currentModel },
  });
  const published = ControlPlaneSettingsManager.loadSettings().publishAgentCard === true;
  writeEvent(
    args,
    { type: "agent_card", published, card },
    `${JSON.stringify(card, null, 2)}\n${
      published
        ? `Published at ${AGENT_CARD_PATH} on the Control Plane.`
        : `Not published. Turn it on with: cowork agent-card publish on`
    }`,
  );
  return 0;
}

/** `cowork task plan --estimate`: cost and duration from this profile's history (WP16). */
async function taskPlanEstimateCommand(args: DirectRunArgs): Promise<number> {
  const providerStatus = LLMProviderFactory.getConfigStatus();
  const modelId = String(args.model || providerStatus.currentModel || "").trim();
  if (!modelId) throw new Error("No model is configured; pass --model <id>.");
  const estimate = buildTaskEstimate({
    prompt: args.prompt || "",
    modelId,
    provider: args.model ? null : providerStatus.currentProvider,
    cost: await estimateTaskCost(modelId),
    duration: await estimateTaskDuration(modelId),
  });
  writeEvent(args, { type: "task_estimate", estimate }, estimate.summary);
  return 0;
}

async function skillsCommand(skillRepo: SkillRepository, args: DirectRunArgs): Promise<number> {
  const dbSkills = await skillRepo.findAll();
  const status = await readOnlySkillStatus(args);
  const skills = status.skills;
  if (args.command === "skills-list") {
    const limited = skills.slice(0, args.limit || 200);
    writeEvent(
      args,
      { type: "skills", skills: limited, summary: status.summary, databaseSkills: dbSkills },
      limited.length
        ? limited
            .map(
              (skill) =>
                `${skill.id}  ${skill.name}  ${skill.source}  ${skill.category || "uncategorized"}`,
            )
            .join("\n")
        : "No local skills registered.",
    );
    return 0;
  }
  if (args.command === "skills-info") {
    const query = (args.name || args.prompt || "").toLowerCase();
    if (!query) throw new Error("Usage: cowork skills info <skillId-or-name>");
    const skill = skills.find(
      (candidate) =>
        candidate.id === query ||
        candidate.name.toLowerCase() === query ||
        candidate.name.toLowerCase().includes(query),
    );
    if (!skill) throw new Error(`Skill not found: ${query}`);
    writeEvent(args, { type: "skill", skill }, JSON.stringify(skill, null, 2));
    return 0;
  }
  const invalid = skills.filter(
    (skill) => !skill.id || !skill.name || (!skill.prompt && !skill.filePath),
  );
  writeEvent(
    args,
    { type: "skills_audit", summary: status.summary, invalid, databaseSkills: dbSkills },
    invalid.length
      ? `Skill audit found ${invalid.length} issue(s).`
      : `Skill audit passed. ${skills.length} skill(s) registered.`,
  );
  return invalid.length ? 1 : 0;
}

async function modelsCommand(modelRepo: LLMModelRepository, args: DirectRunArgs): Promise<number> {
  const status = LLMProviderFactory.getConfigStatus();
  const configuredModels = status.models;
  const dbModels = await modelRepo.findAll();
  writeEvent(
    args,
    {
      type: "models",
      currentProvider: status.currentProvider,
      currentModel: status.currentModel,
      models: configuredModels,
      databaseModels: dbModels,
    },
    [
      `Current provider: ${status.currentProvider}`,
      `Current model: ${status.currentModel || "default"}`,
      ...configuredModels
        .slice(0, args.limit || 100)
        .map((model) => `${model.key}  ${model.displayName || model.key}`),
      ...(dbModels.length ? [`Database model presets: ${dbModels.length}`] : []),
    ].join("\n"),
  );
  return 0;
}

function providerFallbackCommand(args: DirectRunArgs): number {
  const settings = LLMProviderFactory.loadSettings();
  const fallbacks = Array.isArray(settings.fallbackProviders) ? settings.fallbackProviders : [];
  if (args.command === "providers-fallback-list") {
    writeEvent(
      args,
      { type: "provider_fallbacks", fallbackProviders: fallbacks },
      fallbacks.length
        ? fallbacks
            .map(
              (fallback, index: number) =>
                `${index + 1}. ${fallback.providerType}${fallback.modelKey ? ` (${fallback.modelKey})` : ""}`,
            )
            .join("\n")
        : "No global provider fallbacks configured.",
    );
    return 0;
  }
  if (args.command === "providers-fallback-add") {
    if (!args.providerType)
      throw new Error("Usage: cowork providers fallback add <provider> [--model <model>]");
    const next = [
      ...fallbacks,
      {
        providerType: resolveSupportedProviderType(args.providerType),
        ...(args.model ? { modelKey: args.model } : {}),
      },
    ];
    settings.fallbackProviders = next;
    LLMProviderFactory.saveSettings(settings);
    writeEvent(
      args,
      { type: "provider_fallback_added", fallbackProviders: next },
      `Added fallback provider ${args.providerType}.`,
    );
    return 0;
  }
  const rawProvider = args.providerType || args.name || args.prompt;
  if (!rawProvider) throw new Error("Usage: cowork providers fallback remove <provider>");
  const provider = normalizeProviderType(rawProvider);
  const next = fallbacks.filter((fallback) => fallback.providerType !== provider);
  settings.fallbackProviders = next;
  LLMProviderFactory.saveSettings(settings);
  writeEvent(
    args,
    { type: "provider_fallback_removed", provider, fallbackProviders: next },
    `Removed fallback provider ${provider}.`,
  );
  return fallbacks.length === next.length ? 1 : 0;
}

async function createBackup(dbManager: DatabaseManager, args: DirectRunArgs): Promise<number> {
  if (args.includeSecrets && !args.yes) {
    throw new Error(
      "Refusing to export secrets without --yes. Re-run with --include-secrets --yes if you really need them.",
    );
  }
  const db = dbManager.getDatabase();
  const payload = {
    type: "cowork_backup",
    version: (await readPackageInfo()).version,
    exportedAt: new Date().toISOString(),
    includeSecrets: Boolean(args.includeSecrets),
    contentMode: args.includeSecrets ? "full_sensitive" : "redacted_metadata",
    userData: getUserDataDir(),
    workspaces: await new WorkspaceRepository(db).findAll(),
    tasks: sanitizeTasksForBackup(
      await new TaskRepository(db).findAll(args.limit || 500),
      Boolean(args.includeSecrets),
    ),
    approvals: sanitizeApprovalsForBackup(
      await new ApprovalRepository(db).findPending(1000),
      Boolean(args.includeSecrets),
    ),
    providers: redactObject(LLMProviderFactory.loadSettings(), !args.includeSecrets),
    tools: BuiltinToolsSettingsManager.loadSettings(),
    mcp: sanitizeMcpForBackup(
      args.includeSecrets
        ? MCPSettingsManager.loadSettings()
        : MCPSettingsManager.getSettingsForDisplay(),
      Boolean(args.includeSecrets),
    ),
    skills: await new SkillRepository(db).findAll(),
  };
  const output =
    args.output ||
    path.resolve(
      process.cwd(),
      `cowork-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
    );
  await fs.writeFile(path.resolve(output), JSON.stringify(payload, null, 2));
  writeEvent(
    args,
    { type: "backup_created", output: path.resolve(output) },
    `Created backup: ${path.resolve(output)}`,
  );
  return 0;
}

async function restoreBackup(args: DirectRunArgs): Promise<number> {
  const input = args.output || args.prompt;
  if (!input) throw new Error("Usage: cowork backup restore <backup.json> [--dry-run] [--yes]");
  const parsed = JSON.parse(await fs.readFile(path.resolve(input), "utf8")) as Payload;
  if (parsed.type !== "cowork_backup") throw new Error("Not a CoWork OS backup file.");
  const summary = {
    workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces.length : 0,
    tasks: Array.isArray(parsed.tasks) ? parsed.tasks.length : 0,
    skills: Array.isArray(parsed.skills) ? parsed.skills.length : 0,
    hasProviders: Boolean(parsed.providers),
    hasTools: Boolean(parsed.tools),
    hasMcp: Boolean(parsed.mcp),
  };
  if (args.dryRun || !args.yes) {
    writeEvent(
      args,
      { type: "backup_restore_preview", input: path.resolve(input), summary, requiresYes: true },
      `Backup is valid. Restore preview: ${JSON.stringify(summary)}. Re-run with --yes to restore settings.`,
    );
    return args.dryRun ? 0 : 1;
  }
  if (parsed.providers) {
    // A backup made before subscription tokens were refused may still hold one.
    const restoredProviders = removeAnthropicSubscriptionTokens(
      preserveRedactedSecrets(parsed.providers, LLMProviderFactory.loadSettings()) as Payload,
    ).settings;
    LLMProviderFactory.saveSettings(
      LLMSettingsSchema.parse(restoredProviders) as ReturnType<
        typeof LLMProviderFactory.loadSettings
      >,
    );
  }
  if (parsed.tools)
    BuiltinToolsSettingsManager.saveSettings(validateBuiltinToolsSettings(parsed.tools));
  if (parsed.mcp) {
    const currentMcp = MCPSettingsManager.loadSettings();
    MCPSettingsManager.saveSettings(
      disableRestoredMcpServers(
        MCPSettingsSchema.parse(preserveRedactedMcpSecrets(parsed.mcp, currentMcp)),
      ),
    );
  }
  writeEvent(
    args,
    { type: "backup_restored", input: path.resolve(input), summary },
    "Restored provider, tool, and MCP settings from backup.",
  );
  return 0;
}

async function securityAuditCommand(db: Database.Database, args: DirectRunArgs): Promise<number> {
  const providerStatus = LLMProviderFactory.getConfigStatus();
  const tools = BuiltinToolsSettingsManager.loadSettings();
  const workspaces = await new WorkspaceRepository(db).findAll();
  const permissionRepo = new WorkspacePermissionRuleRepository(db);
  const rules = (
    await Promise.all(workspaces.map((workspace) => permissionRepo.listByWorkspaceId(workspace.id)))
  ).flat();
  const warnings: string[] = [];
  if (providerStatus.providers.filter((provider) => provider.configured).length === 0)
    warnings.push("No configured LLM provider.");
  if (tools.categories.shell?.enabled && tools.runCommandApprovalMode === "single_bundle")
    warnings.push("Shell tools are enabled with bundled approval mode.");
  if (tools.categories.computer_use?.enabled) warnings.push("Computer-use tools are enabled.");
  if (Object.keys(tools.toolAutoApprove || {}).length > 0)
    warnings.push("Some tools have auto-approval overrides.");
  const allowRules = rules.filter((rule) => rule.effect === "allow");
  if (allowRules.length > 0)
    warnings.push(`${allowRules.length} workspace allow rule(s) configured.`);
  const payload = {
    type: "security_audit",
    ok: warnings.length === 0,
    warnings,
    providerStatus,
    permissionRules: rules.length,
  };
  writeEvent(
    args,
    payload,
    warnings.length
      ? ["Security audit warnings:", ...warnings.map((warning) => `- ${warning}`)].join("\n")
      : "Security audit passed with no local warnings.",
  );
  return warnings.length ? 1 : 0;
}

async function securityRulesListCommand(
  db: Database.Database,
  args: DirectRunArgs,
): Promise<number> {
  const repo = new WorkspacePermissionRuleRepository(db);
  const workspaces = await new WorkspaceRepository(db).findAll();
  const workspaceRows = args.workspaceId
    ? workspaces.filter((workspace) => workspace.id === args.workspaceId)
    : workspaces;
  const rules = (
    await Promise.all(
      workspaceRows.map(async (workspace) =>
        (await repo.listByWorkspaceId(workspace.id)).map((rule) => ({
          ...rule,
          workspaceName: workspace.name,
          workspacePath: workspace.path,
        })),
      ),
    )
  ).flat();
  writeEvent(
    args,
    { type: "security_rules", rules },
    rules.length
      ? rules
          .map((rule) => `${rule.id}  ${rule.effect}  ${rule.scope.kind}  ${rule.workspaceName}`)
          .join("\n")
      : "No workspace permission rules found.",
  );
  return 0;
}

async function securityRulesRemoveCommand(
  db: Database.Database,
  args: DirectRunArgs,
): Promise<number> {
  const id = args.ruleId || args.name || args.prompt || "";
  if (!id) throw new Error("Usage: cowork security rules remove <ruleId> --yes");
  if (!args.yes) {
    writeEvent(
      args,
      { type: "security_rule_remove_preview", id, requiresYes: true },
      `Re-run with --yes to remove permission rule ${id}.`,
    );
    return 1;
  }
  const repo = new WorkspacePermissionRuleRepository(db);
  const removed = await repo.deleteById(id);
  writeEvent(
    args,
    { type: "security_rule_removed", id, removed },
    removed ? `Removed permission rule ${id}.` : `Permission rule not found: ${id}.`,
  );
  return removed ? 0 : 1;
}

async function agentSecurityCommand(db: Database.Database, args: DirectRunArgs): Promise<number> {
  if (requiresAgentSecurityConfirmation(args.command) && !args.yes) {
    writeEvent(
      args,
      { type: "agent_security_confirmation_required", command: args.command, requiresYes: true },
      `Refusing to run ${args.command} without --yes.`,
    );
    return 1;
  }
  const service = NumbatService.initialize(db);
  if (args.command === "agent-security-status") {
    const status = await service.getStatus(args.refresh);
    writeEvent(
      args,
      { type: "agent_security_status", ...status },
      [
        `Agent security: ${status.enabled ? status.mode : "disabled"}`,
        `Health: ${status.health}`,
        `Runtime: ${status.binaryVersion || "unavailable"}`,
        ...(status.lastError ? [`Error: ${status.lastError}`] : []),
      ].join("\n"),
    );
    return status.enabled && status.health === "unavailable" ? 1 : 0;
  }
  if (args.command === "agent-security-findings") {
    const findings = await service.listFindings({
      taskId: args.taskId,
      limit: args.limit || 100,
    });
    writeEvent(
      args,
      { type: "agent_security_findings", findings },
      findings.length
        ? findings
            .map(
              (finding) =>
                `${finding.severity.padEnd(8)} ${finding.status.padEnd(14)} ${finding.ruleId}  ${finding.title}`,
            )
            .join("\n")
        : "No agent security findings.",
    );
    return 0;
  }
  if (args.command === "agent-security-finding-update") {
    const findingId = args.ruleId || "";
    const status = args.category as AgentSecurityFindingStatus;
    if (!findingId || !["open", "acknowledged", "resolved", "false_positive"].includes(status)) {
      throw new Error(
        "Usage: cowork security finding <findingId> open|acknowledged|resolved|false_positive",
      );
    }
    const finding = await service.updateFindingStatus(findingId, status);
    if (!finding) throw new Error(`Agent security finding not found: ${findingId}`);
    writeEvent(
      args,
      { type: "agent_security_finding_updated", finding },
      `Updated ${findingId} to ${status}.`,
    );
    return 0;
  }
  if (args.command === "agent-security-decisions") {
    const decisions = await service.listDecisions(args.taskId, args.limit || 100);
    writeEvent(
      args,
      { type: "agent_security_decisions", decisions },
      decisions.length
        ? decisions
            .map(
              (decision) =>
                `${decision.decision.padEnd(11)} ${decision.hostOutcome || "unknown"}  ${decision.ruleIds.join(",") || "no rule"}  ${decision.decisionId}`,
            )
            .join("\n")
        : "No agent security decisions.",
    );
    return 0;
  }
  if (args.command === "agent-security-inventory") {
    const inventory = await service.listInventory();
    writeEvent(
      args,
      { type: "agent_security_inventory", inventory },
      formatAgentSecurityInventory(inventory),
    );
    return 0;
  }
  if (args.command === "agent-security-inventory-refresh") {
    const inventory = await service.refreshInventory();
    writeEvent(
      args,
      { type: "agent_security_inventory", inventory },
      formatAgentSecurityInventory(inventory),
    );
    return 0;
  }
  if (args.command === "agent-security-scan") {
    const result = await service.runScan();
    writeEvent(
      args,
      { type: "agent_security_scan", ...result },
      `Numbat scan completed with ${result.findings} finding(s).\nRecords: ${result.outputFile}`,
    );
    return 0;
  }
  if (args.command === "agent-security-check-rules") {
    const result = await service.checkRules();
    writeEvent(
      args,
      { type: "agent_security_rules_check", ...result },
      result.output || "Numbat rules passed validation.",
    );
    return 0;
  }
  if (args.command === "agent-security-prune") {
    const result = await service.prune();
    writeEvent(
      args,
      { type: "agent_security_prune", ...result },
      `Pruned ${result.findings} findings, ${result.decisions} decisions, and ${result.diagnostics} diagnostics.`,
    );
    return 0;
  }
  if (args.command === "agent-security-case-build") {
    const caseId = args.name || "";
    const taskId = args.taskId || "";
    if (!caseId || !taskId) {
      throw new Error("Usage: cowork security case build <caseId> --task-id <taskId>");
    }
    const result = await service.buildCase(caseId, taskId);
    writeEvent(
      args,
      { type: "agent_security_case_built", ...result },
      `Built case bundle ${result.bundleName}\n${result.bundlePath}`,
    );
    return 0;
  }
  if (args.command === "agent-security-case-verify") {
    const bundleName = args.name || "";
    if (!bundleName) {
      throw new Error("Usage: cowork security case verify <bundleName>");
    }
    const result = await service.verifyCase(bundleName);
    writeEvent(
      args,
      { type: "agent_security_case_verified", ...result },
      result.output || `Verified case bundle ${result.bundleName}.`,
    );
    return 0;
  }
  const agent = args.name || "";
  if (!agent) {
    throw new Error("Usage: cowork security hooks status|install|uninstall <agent> [--yes]");
  }
  const result =
    args.command === "agent-security-hook-install"
      ? await service.installHook(agent)
      : args.command === "agent-security-hook-uninstall"
        ? await service.uninstallHook(agent)
        : await service.hookStatus(agent);
  writeEvent(
    args,
    { type: args.command.replaceAll("-", "_"), agent, ...result },
    result.output || `${args.command} completed for ${agent}.`,
  );
  return 0;
}

function formatAgentSecurityInventory(
  inventory: Awaited<ReturnType<NumbatService["listInventory"]>>,
): string {
  return inventory.length
    ? inventory
        .map(
          (agent) =>
            `${agent.agentId.padEnd(14)} ${agent.present ? "detected" : "absent"}  ${agent.wired ? "hook installed" : "hook not installed"}${agent.liveMode ? `  ${agent.liveMode}` : ""}`,
        )
        .join("\n")
    : "No external agent inventory is available.";
}

function promptCommand(args: DirectRunArgs): number {
  const text = args.prompt || "";
  if (!text)
    throw new Error(
      `Usage: cowork ${args.command === "prompt-size" ? "prompt-size" : "prompt-preview"} <prompt text>`,
    );
  const chars = text.length;
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const estimatedTokens = Math.max(1, Math.ceil(chars / 4));
  const payload = {
    type: args.command,
    chars,
    words,
    estimatedTokens,
    preview: truncate(text, 500),
  };
  writeEvent(
    args,
    payload,
    args.command === "prompt-preview"
      ? [`Chars: ${chars}`, `Estimated tokens: ${estimatedTokens}`, "", truncate(text, 1200)].join(
          "\n",
        )
      : `Chars: ${chars}\nWords: ${words}\nEstimated tokens: ${estimatedTokens}`,
  );
  return 0;
}

function configureLocalProvider(args: DirectRunArgs): {
  providerType: LLMProviderType;
  model?: string;
} {
  const rawProviderType = (args.providerType || "").trim();
  if (!rawProviderType) throw new Error("Provider is required.");
  const providerType = resolveSupportedProviderType(rawProviderType);

  const settings = LLMProviderFactory.loadSettings() as ReturnType<
    typeof LLMProviderFactory.loadSettings
  > &
    Payload;
  const apiKey = args.apiKey?.trim();
  assertNotAnthropicSubscriptionToken(apiKey);
  const model = args.model?.trim();
  const baseUrl = args.baseUrl?.trim();
  const status = LLMProviderFactory.getConfigStatus();
  const providerIsConfigured = status.providers.some(
    (provider) => provider.type === providerType && provider.configured,
  );
  const switchingProvider = settings.providerType !== providerType;
  if (switchingProvider && !providerIsConfigured && !apiKey && !baseUrl) {
    throw new Error(
      `Provider "${providerType}" is not configured. Pass --api-key/--base-url, configure it in the desktop app, or configure the active provider instead.`,
    );
  }

  settings.providerType = providerType;
  if (model) settings.modelKey = model;

  const ensureNode = (key: string): Payload => {
    const existing = settings[key];
    if (isPayload(existing)) return existing;
    const node: Payload = {};
    settings[key] = node;
    return node;
  };

  switch (providerType) {
    case "anthropic": {
      const node = ensureNode("anthropic");
      if (apiKey) node.apiKey = apiKey;
      break;
    }
    case "openai": {
      const node = ensureNode("openai");
      if (apiKey) {
        node.apiKey = apiKey;
        node.authMethod = "api_key";
      }
      if (model) node.model = model;
      break;
    }
    case "gemini":
    case "openrouter":
    case "deepseek":
    case "groq":
    case "xai":
    case "kimi":
    case "ollama": {
      const node = ensureNode(providerType);
      if (apiKey) node.apiKey = apiKey;
      if (model) node.model = model;
      if (baseUrl) node.baseUrl = baseUrl;
      break;
    }
    case "openai-compatible": {
      const node = ensureNode("openaiCompatible");
      if (apiKey) node.apiKey = apiKey;
      if (model) node.model = model;
      if (baseUrl) node.baseUrl = baseUrl;
      break;
    }
    case "azure": {
      const node = ensureNode("azure");
      if (apiKey) node.apiKey = apiKey;
      if (model) node.deployment = model;
      if (baseUrl) node.endpoint = baseUrl;
      break;
    }
    case "azure-anthropic": {
      const node = ensureNode("azureAnthropic");
      if (apiKey) node.apiKey = apiKey;
      if (model) node.deployment = model;
      if (baseUrl) node.endpoint = baseUrl;
      break;
    }
    case "bedrock": {
      const node = ensureNode("bedrock");
      if (apiKey) node.accessKeyId = apiKey;
      if (model) node.model = model;
      break;
    }
    default: {
      const customProviders = settings.customProviders || {};
      settings.customProviders = customProviders;
      const node =
        customProviders[providerType] && typeof customProviders[providerType] === "object"
          ? customProviders[providerType]
          : {};
      customProviders[providerType] = node;
      if (apiKey) node.apiKey = apiKey;
      if (model) node.model = model;
      if (baseUrl) node.baseUrl = baseUrl;
      break;
    }
  }

  LLMProviderFactory.saveSettings(settings);
  return { providerType, model };
}

/** "1Password" when a provider's saved key is a vault reference, else null. */
function providerKeySource(settings: unknown, providerType: string): string | null {
  const record = payloadRecord(settings);
  const sectionName = providerType.replace(/-([a-z])/g, (_match, letter: string) =>
    letter.toUpperCase(),
  );
  const section = payloadRecord(
    record[sectionName] ?? payloadRecord(record.customProviders)[providerType],
  );
  for (const field of ["apiKey", "secretAccessKey", "accessKeyId"]) {
    const label = secretReferenceSourceLabel(section[field]);
    if (label) return label;
  }
  return null;
}

function shouldImportEnvForCommand(command: DirectRunArgs["command"]): boolean {
  return command === "run" || command === "providers-configure";
}

function getCliOwnership(task: Task | undefined | null): CliTaskOwnership | undefined {
  const cli = task?.agentConfig?.cli;
  if (!cli || cli.owner !== "cowork-run" || typeof cli.runId !== "string") return undefined;
  return cli;
}

async function findStaleCliTasks(taskRepo: TaskRepository, limit: number): Promise<Task[]> {
  const now = Date.now();
  return (await taskRepo.findAll(limit)).filter((task) => {
    if (isTerminalTaskStatus(task.status)) return false;
    const cli = getCliOwnership(task);
    if (!cli || cli.mode !== "attached") return false;
    if (cli.endedAt) return false;
    if (isPidAlive(cli.pid)) return false;
    const lastSeenAt = cli.lastSeenAt || cli.startedAt || task.updatedAt || task.createdAt;
    return now - lastSeenAt > 30_000;
  });
}

async function markTaskCancelled(
  taskRepo: TaskRepository,
  task: Task,
  message: string,
  exitCode: number,
): Promise<boolean> {
  const completedAt = Date.now();
  const cli = getCliOwnership(task);
  return taskRepo.transition(
    task,
    {
      status: "cancelled",
      completedAt,
      lastRunDurationMs: Math.max(0, completedAt - (task.createdAt || completedAt)),
      error: null,
      terminalStatus: "failed",
      outcomeReason: "cancelled",
      failureClass: undefined,
      ...(cli
        ? {
            agentConfig: {
              ...task.agentConfig,
              cli: {
                ...cli,
                endedAt: completedAt,
                exitCode,
              },
            },
          }
        : {}),
    },
    {
      id: randomUUID(),
      taskId: task.id,
      timestamp: completedAt,
      type: "task_cancelled",
      legacyType: "task_cancelled",
      schemaVersion: 2,
      status: "cancelled",
      payload: { message, status: "cancelled", runId: task.runId },
    },
  );
}

function terminateCliOwner(task: Task): void {
  const cli = getCliOwnership(task);
  if (!cli || cli.pid === process.pid || cli.endedAt) return;
  if (!isPidAlive(cli.pid)) return;
  try {
    process.kill(cli.pid, "SIGTERM");
  } catch {
    // Best-effort; the database cancellation still prevents stale UI state.
  }
}

function isPidAlive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return code === "EPERM";
  }
}

function cliTaskStatus(task: Task): string {
  const outcome = classifyRunOutcome(task);
  return outcome.kind === "active" ? task.status : outcome.label;
}

function formatCliTaskLine(task: Task): string {
  const cli = getCliOwnership(task);
  const mode = cli ? `cli:${cli.mode}` : "app";
  const updatedAt = formatDate(task.updatedAt || task.createdAt);
  return `${task.id}  ${cliTaskStatus(task)}  ${mode}  updated=${updatedAt}  ${task.title}`;
}

function requireSessionId(args: DirectRunArgs): string {
  const sessionId = (args.sessionId || args.name || args.prompt || "").trim();
  if (!sessionId) throw new Error("Missing session id.");
  return sessionId;
}

type SessionMetadata = Record<string, { name?: string; updatedAt?: number; archivedAt?: number }>;

async function migrateLegacySessionMetadata(
  metadataRepo: TaskSessionMetadataRepository,
): Promise<void> {
  const metadata = await readSessionMetadata();
  const entries = Object.entries(metadata);
  if (entries.length === 0) return;

  let imported = 0;
  for (const [sessionId, value] of entries) {
    if (!sessionId || (await metadataRepo.findBySessionId(sessionId))) continue;
    await metadataRepo.upsert(sessionId, {
      name: value?.name,
      archivedAt: value?.archivedAt,
    });
    imported += 1;
  }

  if (imported === 0) return;
  try {
    const file = sessionMetadataPath();
    await fs.rename(file, `${file}.migrated`);
  } catch {
    // Leaving the legacy file in place is harmless; existing database rows win.
  }
}

async function readSessionMetadata(): Promise<SessionMetadata> {
  try {
    const text = await fs.readFile(sessionMetadataPath(), "utf8");
    const parsed = JSON.parse(text) as SessionMetadata;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function sessionMetadataPath(): string {
  return path.join(getUserDataDir(), "cli-session-metadata.json");
}

function countTasksByStatus(db: Database.Database): Record<string, number> {
  try {
    const rows = db
      .prepare("SELECT status, COUNT(1) as count FROM tasks GROUP BY status")
      .all() as Payload[];
    return Object.fromEntries(
      rows.map((row) => [String(row.status || "unknown"), Number(row.count || 0)]),
    );
  } catch {
    return {};
  }
}

function formatCountMap(counts: Record<string, number>): string {
  return Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join(", ");
}

function formatDate(value: unknown): string {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "unknown";
  return new Date(timestamp).toISOString();
}

async function writeDetachedReadyFile(file: string, task: Task): Promise<void> {
  const resolved = path.resolve(file);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(
    resolved,
    JSON.stringify(
      {
        taskId: task.id,
        title: task.title,
        status: task.status,
        workspaceId: task.workspaceId,
      },
      null,
      2,
    ),
  );
}

async function readPackageInfo(): Promise<{ name: string; version: string }> {
  const root = await findPackageRoot();
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8")) as {
      name?: string;
      version?: string;
    };
    return { name: pkg.name || "cowork-os", version: pkg.version || "dev" };
  } catch {
    return { name: "cowork-os", version: "dev" };
  }
}

async function findPackageRoot(): Promise<string> {
  const candidates = [
    path.resolve(__dirname, "..", "..", ".."),
    path.resolve(__dirname, "..", ".."),
    process.cwd(),
  ];
  for (const candidate of candidates) {
    try {
      const text = await fs.readFile(path.join(candidate, "package.json"), "utf8");
      const pkg = JSON.parse(text) as { name?: string };
      if (pkg.name === "cowork-os" || pkg.name === "@cowork/os") return candidate;
    } catch {
      // Try the next layout.
    }
  }
  return process.cwd();
}

function normalizeMcpTransport(value: string): "stdio" | "sse" | "websocket" | "streamable-http" {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "stdio" ||
    normalized === "sse" ||
    normalized === "websocket" ||
    normalized === "streamable-http"
  ) {
    return normalized;
  }
  if (normalized === "http") return "streamable-http";
  throw new Error(`Unsupported MCP transport: ${value}`);
}

function splitCommandLine(input: string): string[] {
  const result: string[] = [];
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
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        result.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) result.push(current);
  return result;
}

function redactObject(value: unknown, redact: boolean): unknown {
  if (!redact) return value;
  if (Array.isArray(value)) return value.map((item) => redactObject(item, redact));
  if (!value || typeof value !== "object") return value;
  const out: Payload = {};
  for (const [key, child] of Object.entries(value as Payload)) {
    if (/api.?key|token|secret|password|credential|accessKeyId|sessionToken/i.test(key)) {
      out[key] = child ? "[redacted]" : child;
    } else {
      out[key] = redactObject(child, redact);
    }
  }
  return out;
}

function preserveRedactedSecrets(value: unknown, current: unknown): unknown {
  if (value === "[redacted]") return current;
  if (Array.isArray(value)) {
    return value.map((entry, index) =>
      preserveRedactedSecrets(entry, Array.isArray(current) ? current[index] : undefined),
    );
  }
  if (!value || typeof value !== "object") return value;
  const currentObject = current && typeof current === "object" ? (current as Payload) : {};
  // A live secret may only stay with the endpoint it was configured for.
  const endpointKeys = new Set(
    [...Object.keys(value as Payload), ...Object.keys(currentObject)].filter((key) =>
      /(?:url|endpoint|host)$/i.test(key),
    ),
  );
  const sameEndpoint = [...endpointKeys].every(
    (key) => (value as Payload)[key] === currentObject[key],
  );
  return Object.fromEntries(
    Object.entries(value as Payload)
      .filter(([, child]) => child !== "[redacted]" || sameEndpoint)
      .map(([key, child]) => [key, preserveRedactedSecrets(child, currentObject[key])])
      .filter(([, restored]) => restored !== undefined),
  );
}

const MCP_REDACTED_VALUES = new Set(["[redacted]", "***configured***"]);
const MCP_AUTH_SECRET_KEYS = ["token", "apiKey", "password", "refreshToken", "clientSecret"];

function isMcpRedactedValue(value: unknown): boolean {
  return typeof value === "string" && MCP_REDACTED_VALUES.has(value);
}

function restoreMcpSecretMap(value: unknown, current: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const currentMap: Payload = isPayload(current) ? current : {};
  const restored: Payload = {};
  for (const [key, entry] of Object.entries(value as Payload)) {
    if (!isMcpRedactedValue(entry)) {
      restored[key] = entry;
      continue;
    }
    const currentEntry = (currentMap as Payload)[key];
    if (typeof currentEntry === "string" && !isMcpRedactedValue(currentEntry))
      restored[key] = currentEntry;
  }
  return restored;
}

function mcpServerSecretCompatibility(
  backup: Payload,
  current: Payload | undefined,
): {
  endpoint: boolean;
  auth: boolean;
} {
  if (!backup || typeof backup !== "object" || !current || typeof current !== "object")
    return { endpoint: false, auth: false };
  if (backup.transport !== current.transport) return { endpoint: false, auth: false };
  const endpoint =
    backup.transport === "stdio"
      ? backup.command === current.command &&
        backup.cwd === current.cwd &&
        JSON.stringify(backup.args) === JSON.stringify(current.args)
      : backup.url === current.url;
  return {
    endpoint,
    auth: endpoint && payloadRecord(backup.auth).type === payloadRecord(current.auth).type,
  };
}

/**
 * Merge secrets from the live MCP config into a redacted backup by server ID.
 * A redaction marker is removed when there is no compatible live credential;
 * it must never reach MCPSettingsManager.saveSettings().
 */
function preserveRedactedMcpSecrets(value: unknown, current: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const backup = value as Payload;
  const candidateServers = payloadRecord(current).servers;
  const currentServers: unknown[] = Array.isArray(candidateServers) ? candidateServers : [];
  const currentById = new Map<string, Payload>(
    currentServers
      .filter(
        (server): server is Payload & { id: string } =>
          isPayload(server) && typeof server.id === "string",
      )
      .map((server) => [server.id, server]),
  );

  return {
    ...backup,
    servers: Array.isArray(backup.servers)
      ? backup.servers.map((server: Payload) => {
          if (!server || typeof server !== "object") return server;
          const live: Payload | undefined =
            typeof server.id === "string" ? currentById.get(server.id) : undefined;
          const compatibility = mcpServerSecretCompatibility(server, live);
          const restored = { ...server };

          if (server.auth && typeof server.auth === "object" && !Array.isArray(server.auth)) {
            const auth: Payload = { ...server.auth };
            const liveAuth = payloadRecord(live?.auth);
            for (const key of MCP_AUTH_SECRET_KEYS) {
              if (!isMcpRedactedValue(auth[key])) continue;
              if (
                compatibility.auth &&
                typeof liveAuth?.[key] === "string" &&
                !isMcpRedactedValue(liveAuth[key])
              )
                auth[key] = liveAuth[key];
              else delete auth[key];
            }
            restored.auth = auth;
          }
          if (Object.prototype.hasOwnProperty.call(server, "env"))
            restored.env = restoreMcpSecretMap(
              server.env,
              compatibility.endpoint ? live?.env : undefined,
            );
          if (Object.prototype.hasOwnProperty.call(server, "headers"))
            restored.headers = restoreMcpSecretMap(
              server.headers,
              compatibility.endpoint ? live?.headers : undefined,
            );
          return restored;
        })
      : backup.servers,
  };
}

function sanitizeTasksForBackup(tasks: Task[], includeSensitiveContent: boolean): unknown[] {
  if (includeSensitiveContent) return tasks;
  return tasks.map((task) => ({
    id: task.id,
    title: task.title,
    status: task.status,
    workspaceId: task.workspaceId,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    completedAt: task.completedAt,
    sessionId: task.sessionId,
    parentTaskId: task.parentTaskId,
    source: task.source,
    labels: task.labels,
    resultSummary: task.resultSummary ? "[redacted]" : undefined,
    prompt: task.prompt ? "[redacted]" : undefined,
    rawPrompt: task.rawPrompt ? "[redacted]" : undefined,
    userPrompt: task.userPrompt ? "[redacted]" : undefined,
    error: task.error ? "[redacted]" : undefined,
  }));
}

function sanitizeApprovalsForBackup(
  approvals: unknown[],
  includeSensitiveContent: boolean,
): unknown[] {
  if (includeSensitiveContent) return approvals;
  return approvals.map((approval) => {
    if (!approval || typeof approval !== "object") return approval;
    const row = approval as Payload;
    return {
      id: row.id,
      taskId: row.taskId,
      type: row.type,
      status: row.status,
      createdAt: row.createdAt,
      description: row.description ? "[redacted]" : undefined,
      payload: row.payload ? "[redacted]" : undefined,
    };
  });
}

function sanitizeMcpForBackup(settings: unknown, includeSensitiveContent: boolean): unknown {
  if (includeSensitiveContent) return settings;
  const cloned = redactObject(settings, true) as Payload;
  if (Array.isArray(cloned?.servers)) {
    cloned.servers = cloned.servers.map((server: Payload) => ({
      ...server,
      env: server.env ? redactObject(server.env, true) : undefined,
      headers: server.headers ? redactObject(server.headers, true) : undefined,
      auth: server.auth ? redactObject(server.auth, true) : undefined,
    }));
  }
  return cloned;
}

interface CliSkillEntry {
  id: string;
  name: string;
  description?: string;
  category?: string;
  prompt?: string;
  filePath: string;
  source: "bundled" | "managed" | "workspace";
  disabled?: boolean;
}

async function readOnlySkillStatus(args: DirectRunArgs): Promise<{
  skills: CliSkillEntry[];
  summary: { total: number; bundled: number; managed: number; workspace: number; disabled: number };
}> {
  const root = await findPackageRoot();
  const dirs = [
    { source: "bundled" as const, dir: path.join(root, "resources", "skills") },
    { source: "managed" as const, dir: path.join(getUserDataDir(), "skills") },
    { source: "workspace" as const, dir: path.join(path.resolve(args.cwd), ".cowork", "skills") },
  ];
  const byId = new Map<string, CliSkillEntry>();
  for (const entry of dirs) {
    const skills = await scanSkillDir(entry.dir, entry.source);
    for (const skill of skills) byId.set(skill.id, skill);
  }
  const skills = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  return {
    skills,
    summary: {
      total: skills.length,
      bundled: skills.filter((skill) => skill.source === "bundled").length,
      managed: skills.filter((skill) => skill.source === "managed").length,
      workspace: skills.filter((skill) => skill.source === "workspace").length,
      disabled: skills.filter((skill) => skill.disabled).length,
    },
  };
}

async function scanSkillDir(
  dir: string,
  source: CliSkillEntry["source"],
): Promise<CliSkillEntry[]> {
  let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const skills: CliSkillEntry[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    try {
      if (entry.isFile() && entry.name.endsWith(".json")) {
        const parsed = JSON.parse(await fs.readFile(fullPath, "utf8")) as Payload;
        const id = String(parsed.id || path.basename(entry.name, ".json")).trim();
        const name = String(parsed.name || id).trim();
        if (!id || !name) continue;
        skills.push({
          id,
          name,
          description: typeof parsed.description === "string" ? parsed.description : undefined,
          category: typeof parsed.category === "string" ? parsed.category : undefined,
          prompt: typeof parsed.prompt === "string" ? parsed.prompt : undefined,
          disabled: parsed.enabled === false || parsed.disabled === true,
          filePath: fullPath,
          source,
        });
        continue;
      }
      if (entry.isDirectory()) {
        const skillMd = path.join(fullPath, "SKILL.md");
        const text = await fs.readFile(skillMd, "utf8");
        const id = path.basename(fullPath);
        const frontmatter = parseSkillMarkdownFrontmatter(text);
        skills.push({
          id,
          name: frontmatterString(frontmatter, "name") || id,
          description: frontmatterString(frontmatter, "description"),
          category: frontmatterString(frontmatter, "category"),
          prompt: text,
          filePath: skillMd,
          source,
        });
      }
    } catch {
      // Ignore unreadable or malformed entries; audit reports only parseable skills.
    }
  }
  return skills;
}

function parseSkillMarkdownFrontmatter(text: string): Record<string, unknown> {
  if (!text.startsWith("---")) return {};
  const end = text.indexOf("\n---", 3);
  if (end < 0) return {};
  return parseFrontmatterBlock(text.slice(3, end));
}

function validateBuiltinToolsSettings(
  value: unknown,
): ReturnType<typeof BuiltinToolsSettingsManager.loadSettings> {
  const defaults = BuiltinToolsSettingsManager.getDefaultSettings();
  if (!value || typeof value !== "object")
    throw new Error("Invalid built-in tools settings in backup.");
  const raw = value as Payload;
  if (!raw.categories || typeof raw.categories !== "object") {
    throw new Error("Invalid built-in tools settings: missing categories.");
  }
  const next = {
    ...defaults,
    ...raw,
    categories: {
      ...defaults.categories,
      ...raw.categories,
    },
    toolOverrides:
      typeof raw.toolOverrides === "object" && raw.toolOverrides ? raw.toolOverrides : {},
    toolTimeouts: typeof raw.toolTimeouts === "object" && raw.toolTimeouts ? raw.toolTimeouts : {},
    toolAutoApprove:
      typeof raw.toolAutoApprove === "object" && raw.toolAutoApprove ? raw.toolAutoApprove : {},
    runCommandApprovalMode:
      raw.runCommandApprovalMode === "per_command"
        ? "per_command"
        : defaults.runCommandApprovalMode,
    codexRuntimeMode: raw.codexRuntimeMode === "acpx" ? "acpx" : "native",
  } as ReturnType<typeof BuiltinToolsSettingsManager.loadSettings>;

  for (const [name, category] of Object.entries(next.categories)) {
    if (!category || typeof category !== "object")
      throw new Error(`Invalid tool category in backup: ${name}`);
    if (typeof category.enabled !== "boolean")
      throw new Error(`Invalid enabled flag for tool category: ${name}`);
    if (!["high", "normal", "low"].includes(category.priority)) {
      throw new Error(`Invalid priority for tool category: ${name}`);
    }
  }
  return next;
}

function disableRestoredMcpServers(
  settings: ReturnType<typeof MCPSettingsSchema.parse>,
): ReturnType<typeof MCPSettingsManager.loadSettings> {
  return {
    ...settings,
    registryUrl: settings.registryUrl ?? DEFAULT_MCP_SETTINGS.registryUrl,
    servers: Array.isArray(settings.servers)
      ? settings.servers.map((server) => ({
          ...server,
          id: server.id ?? randomUUID(),
          enabled: false,
          lastError: "Restored by CLI backup restore; disabled until re-enabled.",
        }))
      : [],
  };
}

function sanitizeLimit(raw: unknown): number | undefined {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return Math.min(2000, Math.floor(value));
}

function sanitizeDays(raw: unknown): number | undefined {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return Math.min(36500, Math.floor(value));
}

// Like the time flags: a token or cost bound the user typed but we cannot read must stop the
// command, not drop the bound and widen what `sessions prune` deletes.
function requireNonNegativeNumber(flag: string, raw: unknown): number | undefined {
  const text = requireFilterValue(flag, raw);
  if (text === undefined) return undefined;
  const value = Number(text.trim());
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(
      `Invalid ${flag} value "${String(raw)}". Use a number of 0 or more, such as 5000 or 0.5.`,
    );
  }
  return value;
}

function parseDurationMs(raw: unknown): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const text = String(raw).trim().toLowerCase();
  if (!text) return undefined;
  const match = text.match(/^(\d+(?:\.\d+)?)(ms|s|m|h|d|w|mo|y)?$/);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const unit = match[2] || "d";
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
    mo: 30 * 24 * 60 * 60 * 1000,
    y: 365 * 24 * 60 * 60 * 1000,
  };
  return Math.floor(value * multipliers[unit]);
}

// A prune filter typed without a value (a trailing `--max-tokens`, or `--title ""`) must stop
// the command like an unreadable one: dropping it would widen what `sessions prune` deletes.
function requireFilterValue(flag: string, raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  const value = String(raw);
  if (!value.trim()) throw new Error(`Missing value for ${flag}.`);
  return value;
}

// A time flag the user typed but we cannot parse must stop the command. Dropping it would
// widen what `sessions prune` deletes.
function requireDurationMs(flag: string, raw: unknown): number | undefined {
  if (requireFilterValue(flag, raw) === undefined) return undefined;
  const ms = parseDurationMs(raw);
  if (ms === undefined) {
    throw new Error(
      `Invalid ${flag} value "${String(raw)}". Use a positive duration such as 30m, 12h, 7d, 2w, 3mo or 1y.`,
    );
  }
  return ms;
}

function requireTimestampMs(flag: string, raw: unknown): number | undefined {
  if (requireFilterValue(flag, raw) === undefined) return undefined;
  const ms = parseTimestampMs(raw);
  if (ms === undefined) {
    throw new Error(
      `Invalid ${flag} value "${String(raw)}". Use an ISO date such as 2026-01-31 or a Unix time in milliseconds.`,
    );
  }
  return ms;
}

function parseTimestampMs(raw: unknown): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const text = String(raw).trim();
  if (!text) return undefined;
  const numeric = Number(text);
  if (Number.isFinite(numeric) && numeric > 0) return Math.floor(numeric);
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function describePulsePreview(preview: PulsePreviewState): string {
  switch (preview.state) {
    case "queued":
      return `queued for ${preview.package.period.start.slice(0, 10)} (exact bytes of the next attempt)`;
    case "candidate":
      return `estimate for ${preview.package.period.start.slice(0, 10)}; not queued yet`;
    case "already_sent":
      return `${preview.periodStart.slice(0, 10)} already acknowledged; nothing to resend`;
    case "ineligible":
      if (preview.reason === "deletion_pending") return "none; remote deletion is pending";
      if (preview.reason === "disabled") return "none; Pulse is off";
      return preview.eligibleFrom
        ? `none yet; the first fully consented UTC day is ${preview.eligibleFrom.slice(0, 10)}`
        : "none yet; no fully consented UTC day";
  }
}

function formatPulsePreview(preview: PulsePreviewState): string {
  if (preview.state === "queued" || preview.state === "candidate") {
    return [
      preview.state === "queued"
        ? "# Queued: exact payload of the next send attempt"
        : "# Candidate: estimate for the eligible day; nothing queued yet",
      JSON.stringify(preview.package, null, 2),
    ].join("\n");
  }
  return describePulsePreview(preview);
}

function formatDoctor(payload: Record<string, unknown>): string {
  const providers = Array.isArray(payload.configuredProviders)
    ? (payload.configuredProviders as Array<{ name?: string; type?: string }>)
    : [];
  return [
    "CoWork OS CLI doctor",
    "- runtime: local direct runner",
    "- control plane: not required for local CLI",
    `- cwd: ${payload.cwd || process.cwd()}`,
    `- workspaces: ${payload.workspaceCount ?? 0}`,
    `- current provider: ${payload.currentProvider || "unknown"} (${payload.currentModel || "default model"})`,
    providers.length
      ? `- configured providers: ${providers.map((provider) => provider.name || provider.type).join(", ")}`
      : "- configured providers: none found",
  ].join("\n");
}

function formatTaskEventLine(
  event: {
    timestamp?: number;
    ts?: number;
    type: string;
    legacyType?: string;
    payload?: unknown;
  },
  answer?: string,
): string {
  const at = new Date(event.ts || event.timestamp || Date.now()).toISOString();
  const type = event.legacyType || event.type;
  return `${at}  ${type}  ${answer ?? summarizeEventPayload(event.payload)}`;
}

function summarizeEventPayload(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const obj = payload as Record<string, unknown>;
  const candidates = [
    obj.message,
    obj.content,
    obj.text,
    obj.summary,
    obj.error,
    obj.path,
    obj.tool,
    obj.name,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return truncate(candidate.trim(), 240);
  }
  try {
    return truncate(JSON.stringify(obj), 240);
  } catch {
    return "";
  }
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}...` : value;
}

/** Both entry points exit explicitly. Drain large task histories and the final record first. */
async function flushCliOutput(): Promise<void> {
  if (process.stdout.destroyed || !process.stdout.writableLength) return;
  await new Promise<void>((resolve) => process.stdout.write("", () => resolve()));
}

function writeLine(args: DirectRunArgs, message: string): void {
  const text = message.trim();
  if (!text) return;
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ message: text })}\n`);
  } else {
    process.stdout.write(`${text}\n`);
  }
}

function writeEvent(args: DirectRunArgs, event: Record<string, unknown>, text: string): void {
  if (args.json) {
    process.stdout.write(`${JSON.stringify(event)}\n`);
  } else {
    writeLine(args, text);
  }
}

function writeError(args: DirectRunArgs, message: string, taskId?: string): void {
  const text = message.trim();
  if (!text) return;
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ type: "error", taskId, message: text })}\n`);
  } else {
    process.stderr.write(`${text}\n`);
  }
}

function stringifyMessage(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  return JSON.stringify(value);
}

function hasProviderEnv(): boolean {
  return Boolean(
    process.env.OPENAI_API_KEY ||
    process.env.ANTHROPIC_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.OPENROUTER_API_KEY,
  );
}

function formatError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (process.env.COWORK_CLI_DEBUG === "1" || process.env.COWORK_CLI_DEBUG === "true") {
    return error.stack || error.message;
  }
  return error.message;
}

function installCliLogFilter(): () => void {
  if (process.env.COWORK_CLI_DEBUG === "1" || process.env.COWORK_CLI_DEBUG === "true") {
    return () => {};
  }

  const original = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  };
  const noisyPrefixes = [
    "[AgentDaemon]",
    "[AppearanceManager]",
    "[DatabaseManager]",
    "[GuardrailManager]",
    "[LLM:",
    "[MCP",
    "[MemoryFeaturesManager]",
    "[MemoryService]",
    "[OpenAI]",
    "[PersonalityManager]",
    "[SearchProviderFactory]",
    "[SecureSettingsRepository]",
    "[TaskExecutor]",
    "[TaskQueueManager]",
    "[ToolRegistry]",
    "[VoiceSettingsManager]",
  ];

  const shouldSuppress = (items: unknown[]): boolean => {
    const text = items.map(formatLogItem).join(" ");
    return (
      text === "Agent daemon shutdown complete" ||
      noisyPrefixes.some((prefix) => text.startsWith(prefix))
    );
  };

  console.log = (...items: unknown[]) => {
    if (!shouldSuppress(items)) original.log(...items);
  };
  console.warn = (...items: unknown[]) => {
    if (!shouldSuppress(items)) original.warn(...items);
  };
  console.error = (...items: unknown[]) => {
    if (!shouldSuppress(items)) original.error(...items);
  };

  return () => {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
  };
}

function formatLogItem(item: unknown): string {
  if (typeof item === "string") return item;
  try {
    return JSON.stringify(item);
  } catch {
    return String(item);
  }
}

function shouldRunEntrypoint(): boolean {
  return shouldRunDirectRunEntrypoint({
    isMainModule: typeof require !== "undefined" && require.main === module,
    isElectron: Boolean(process.versions.electron),
    argv: process.argv,
  });
}

if (shouldRunEntrypoint()) {
  main()
    .then((code) => {
      process.exit(code);
    })
    .catch((error) => {
      process.stderr.write(
        `${error instanceof Error ? error.stack || error.message : String(error)}\n`,
      );
      process.exit(1);
    });
}
