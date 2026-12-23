import { withExternalAction } from "../agent/runtime/external-action";
import type { ChildProcess } from "child_process";
import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { relativePathEscapes } from "../utils/path-containment";
import type { Workspace } from "../../shared/types";
import {
  hookMatchesFile,
  hookMatchesTool,
  LIFECYCLE_HOOKS_FILE,
  lifecycleHookCanonical,
  parseLifecycleHooks,
  type LifecycleHook,
  type LifecycleHookEvent,
  type LifecycleHooksStatus,
} from "../../shared/lifecycle-hooks";

/** The hooks file is read only up to this size. */
const MAX_HOOKS_FILE_BYTES = 64 * 1024;
const MAX_HOOK_OUTPUT_BYTES = 16 * 1024;
/** The reason shown when a before_tool hook stops a tool: its first characters of output. */
const MAX_BLOCK_REASON_CHARS = 600;

export interface HookSandbox {
  type: string;
  execute(
    command: string,
    args: string[],
    options: {
      cwd?: string;
      timeout?: number;
      maxOutputSize?: number;
      allowNetwork?: boolean;
      envPassthrough?: string[];
      signal?: AbortSignal;
      onProcess?: (process: ChildProcess) => void;
    },
  ): Promise<{
    exitCode: number;
    stdout: string;
    stderr: string;
    killed: boolean;
    timedOut: boolean;
    error?: string;
  }>;
  cleanup?(): void | Promise<void>;
}

export interface LifecycleHooksDeps {
  /** Approved fingerprints per workspace id. */
  loadApprovals(): Record<string, string[]>;
  saveApprovals(approvals: Record<string, string[]>): void;
  createSandbox(workspace: Workspace): Promise<HookSandbox>;
  log?(message: string, error?: unknown): void;
}

export interface HookContext {
  toolName?: string;
  toolInput?: unknown;
  /** Absolute path of the edited file (after_file_edit). */
  filePath?: string;
}

export interface HookRun {
  hook: LifecycleHook;
  exitCode: number | null;
  timedOut: boolean;
  /** Set when the hook didn't run (or was stopped before it ended), and why. */
  skipped?: "no_shell" | "no_sandbox" | "failed" | "stopped";
  output: string;
}

export interface HookRunOptions {
  /** Stops the running hook and leaves out the rest. */
  signal?: AbortSignal;
  /** Called as each hook ends, so a long list of hooks shows progress. */
  onRun?: (run: HookRun) => void;
}

/** Stop a hook with everything it started; the macOS sandbox runs it in its own process group. */
function stopHookProcess(child: ChildProcess): void {
  if (child.pid) {
    try {
      process.kill(-child.pid, "SIGKILL");
      return;
    } catch {
      // Not a group leader, or already gone: stop the process itself.
    }
  }
  child.kill("SIGKILL");
}

export function fingerprintHook(hook: LifecycleHook): string {
  return createHash("sha256").update(lifecycleHookCanonical(hook)).digest("hex");
}

/** The text passed as $4: the command a run_command call would run, or a file tool's path. */
function toolSubject(toolInput: unknown): string {
  if (!toolInput || typeof toolInput !== "object") return "";
  const input = toolInput as Record<string, unknown>;
  for (const key of ["command", "path", "file_path", "destination", "url"]) {
    if (typeof input[key] === "string") return (input[key] as string).slice(0, 4000);
  }
  return "";
}

/**
 * The workspace's lifecycle hooks (`.cowork/policy/hooks.json`) and running them. Only hooks the
 * person approved, by exact content, run; only where the workspace allows shell commands; only
 * inside the OS sandbox, without network.
 */
export class LifecycleHooksService {
  private readonly cache = new Map<
    string,
    { mtimeMs: number; size: number; hooks: LifecycleHook[]; skipped: number; error?: string }
  >();

  constructor(private readonly deps: LifecycleHooksDeps) {}

  /** The hooks file's hooks, read again when it changes. Never follows a symlink out. */
  private read(workspace: Workspace): {
    exists: boolean;
    hooks: LifecycleHook[];
    skipped: number;
    error?: string;
  } {
    const file = path.join(workspace.path, ...LIFECYCLE_HOOKS_FILE.split("/"));
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(file);
    } catch {
      this.cache.delete(workspace.path);
      return { exists: false, hooks: [], skipped: 0 };
    }
    if (!stat.isFile())
      return { exists: true, hooks: [], skipped: 0, error: "The hooks file isn't a regular file." };
    if (stat.size > MAX_HOOKS_FILE_BYTES)
      return { exists: true, hooks: [], skipped: 0, error: "The hooks file is larger than 64 KB." };
    const cached = this.cache.get(workspace.path);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return { exists: true, ...cached };
    }
    let entry: {
      mtimeMs: number;
      size: number;
      hooks: LifecycleHook[];
      skipped: number;
      error?: string;
    };
    try {
      // Exactly <workspace>/.cowork/policy/hooks.json: a symlinked folder on the way (which
      // could point into a folder the agent can write) isn't followed.
      const realRoot = fs.realpathSync(workspace.path);
      const realFile = fs.realpathSync(file);
      if (realFile !== path.join(realRoot, ...LIFECYCLE_HOOKS_FILE.split("/")))
        throw new Error("outside");
      const parsed = parseLifecycleHooks(JSON.parse(fs.readFileSync(realFile, "utf8")));
      entry = { mtimeMs: stat.mtimeMs, size: stat.size, ...parsed };
    } catch {
      entry = {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        hooks: [],
        skipped: 0,
        error: "The hooks file isn't valid JSON, or isn't at .cowork/policy/hooks.json itself.",
      };
    }
    this.cache.set(workspace.path, entry);
    return { exists: true, ...entry };
  }

  /** Approvals, read once and kept until they're saved again (hooks are checked on every call). */
  private approvals: Record<string, string[]> | null = null;

  private loadApprovals(): Record<string, string[]> {
    if (!this.approvals) {
      try {
        this.approvals = this.deps.loadApprovals();
      } catch {
        return {};
      }
    }
    return this.approvals;
  }

  private approvedSet(workspaceId: string): Set<string> {
    return new Set(this.loadApprovals()[workspaceId] ?? []);
  }

  /** What Settings shows for a workspace: each hook, its fingerprint and whether it's approved. */
  status(workspace: Workspace): LifecycleHooksStatus {
    const { exists, hooks, skipped, error } = this.read(workspace);
    const approved = this.approvedSet(workspace.id);
    return {
      workspaceId: workspace.id,
      file: LIFECYCLE_HOOKS_FILE,
      exists,
      ...(error
        ? { error }
        : skipped > 0
          ? { error: `${skipped} hook${skipped === 1 ? " was" : "s were"} left out as invalid.` }
          : {}),
      shellAllowed: workspace.permissions?.shell === true,
      hooks: hooks.map((hook, index) => {
        const fingerprint = fingerprintHook(hook);
        return { ...hook, index, fingerprint, approved: approved.has(fingerprint) };
      }),
    };
  }

  /**
   * Approve or revoke one hook by fingerprint. Approving needs the hook to be in the file now, so
   * only the content the person was shown can be approved.
   */
  setApproval(workspace: Workspace, fingerprint: string, approved: boolean): LifecycleHooksStatus {
    const approvals = { ...this.loadApprovals() };
    const current = new Set(approvals[workspace.id] ?? []);
    if (approved) {
      const present = this.read(workspace).hooks.some(
        (hook) => fingerprintHook(hook) === fingerprint,
      );
      if (!present) throw new Error("That hook isn't in the hooks file any more.");
      current.add(fingerprint);
    } else {
      current.delete(fingerprint);
    }
    // Approvals for hooks no longer in the file are dropped, so a removed hook coming back
    // needs approval again.
    const inFile = new Set(this.read(workspace).hooks.map(fingerprintHook));
    approvals[workspace.id] = [...current].filter((item) => inFile.has(item)).slice(0, 200);
    this.deps.saveApprovals(approvals);
    this.approvals = approvals;
    return this.status(workspace);
  }

  /** Approved hooks for an event that apply to this tool or file. */
  hooksFor(workspace: Workspace, event: LifecycleHookEvent, context: HookContext): LifecycleHook[] {
    const { hooks } = this.read(workspace);
    if (hooks.length === 0) return [];
    const approved = this.approvedSet(workspace.id);
    const relative = context.filePath ? path.relative(workspace.path, context.filePath) : "";
    return hooks.filter((hook) => {
      if (hook.event !== event || !approved.has(fingerprintHook(hook))) return false;
      if (event === "after_file_edit")
        return !!relative && !relativePathEscapes(relative) && hookMatchesFile(hook, relative);
      if (event === "before_tool" || event === "after_tool")
        return hookMatchesTool(hook, context.toolName ?? "");
      return true;
    });
  }

  /** Run the event's approved hooks one after another; a before_tool hook that fails stops there. */
  async run(
    workspace: Workspace,
    event: LifecycleHookEvent,
    context: HookContext,
    options: HookRunOptions = {},
  ): Promise<HookRun[]> {
    const hooks = this.hooksFor(workspace, event, context);
    if (hooks.length === 0) return [];
    const runs: HookRun[] = [];
    const add = (run: HookRun) => {
      runs.push(run);
      options.onRun?.(run);
    };
    /** Report every hook that hasn't run yet as not run. */
    const skipRest = (skipped: NonNullable<HookRun["skipped"]>): HookRun[] => {
      for (const hook of hooks.slice(runs.length))
        add({ hook, exitCode: null, timedOut: false, skipped, output: "" });
      return runs;
    };
    if (workspace.permissions?.shell !== true) return skipRest("no_shell");
    let sandbox: HookSandbox | null = null;
    try {
      sandbox = await this.deps.createSandbox(workspace);
      if (sandbox.type === "none") return skipRest("no_sandbox");
      for (const hook of hooks) {
        if (options.signal?.aborted) return skipRest("stopped");
        let child: ChildProcess | undefined;
        const stop = () => child && stopHookProcess(child);
        options.signal?.addEventListener("abort", stop, { once: true });
        try {
          const result = await withExternalAction(
            { workspaceId: workspace.id, tool: "lifecycle_hook", route: "shell" },
            () =>
              sandbox!.execute(
                "/bin/sh",
                [
                  "-c",
                  hook.command,
                  "cowork-hook",
                  event,
                  context.toolName ?? "",
                  context.filePath ?? "",
                  toolSubject(context.toolInput),
                ],
                {
                  cwd: workspace.path,
                  timeout: hook.timeoutSeconds * 1000,
                  maxOutputSize: MAX_HOOK_OUTPUT_BYTES,
                  allowNetwork: false,
                  envPassthrough: ["PATH", "HOME", "USER", "LANG", "TMPDIR"],
                  ...(options.signal ? { signal: options.signal } : {}),
                  onProcess: (started) => {
                    child = started;
                    if (options.signal?.aborted) stop();
                  },
                },
              ),
          );
          if (options.signal?.aborted) return skipRest("stopped");
          const output =
            `${result.stdout || ""}${result.stderr ? `\n${result.stderr}` : ""}`.trim();
          const run: HookRun = {
            hook,
            exitCode: result.error && result.exitCode === 0 ? 1 : result.exitCode,
            timedOut: result.timedOut,
            output,
          };
          add(run);
          if (event === "before_tool" && (run.exitCode !== 0 || run.timedOut)) break;
        } catch (error) {
          if (options.signal?.aborted) return skipRest("stopped");
          this.deps.log?.("A lifecycle hook couldn't run", error);
          add({ hook, exitCode: null, timedOut: false, skipped: "failed", output: "" });
          if (event === "before_tool") break;
        } finally {
          options.signal?.removeEventListener("abort", stop);
        }
      }
      return runs;
    } catch (error) {
      this.deps.log?.("Lifecycle hooks couldn't start a sandbox", error);
      return skipRest("failed");
    } finally {
      await Promise.resolve(sandbox?.cleanup?.()).catch(() => undefined);
    }
  }
}

/** Whether a hook that had to pass didn't: it failed, timed out or couldn't run. */
export function hookRunFailed(run: HookRun): boolean {
  return Boolean(run.skipped) || run.timedOut || (run.exitCode !== null && run.exitCode !== 0);
}

/** What went wrong with a failed run, as the end of "the hook failed: …". */
export function hookFailureReason(run: HookRun): string {
  if (run.timedOut) return "it timed out";
  switch (run.skipped) {
    case "no_shell":
      return "hooks need this workspace to allow shell commands";
    case "no_sandbox":
      return "hooks run only inside the OS sandbox, which isn't available";
    case "failed":
      return "it couldn't run";
    case "stopped":
      return "it was stopped";
    default:
      return `it exited with ${run.exitCode}`;
  }
}

/** Why a before_tool hook stopped the tool, or null when every hook passed. */
export function beforeToolBlockReason(runs: readonly HookRun[]): string | null {
  // A guard that can't run stops the tool rather than letting it through.
  const failed = runs.find(hookRunFailed);
  if (!failed) return null;
  const label = failed.hook.description || failed.hook.command;
  const output = failed.output.slice(0, MAX_BLOCK_REASON_CHARS);
  return `the workspace hook "${label.slice(0, 120)}" stopped it (${hookFailureReason(failed)})${output ? `: ${output}` : ""}`;
}

let activeService: LifecycleHooksService | null = null;

export function setLifecycleHooksService(service: LifecycleHooksService | null): void {
  activeService = service;
}

export function getLifecycleHooksService(): LifecycleHooksService | null {
  return activeService;
}
