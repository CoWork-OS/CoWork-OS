import { dispatchExternal, auditShellEnvironment } from "../runtime/external-action";
/**
 * Sandbox Factory
 *
 * Provides a unified interface for sandbox implementations and factory
 * function to create the appropriate sandbox based on platform and availability.
 *
 * Supports:
 * - macOS sandbox-exec (native, preferred on macOS)
 * - Docker containers (cross-platform)
 * - No sandbox (fallback)
 */

import { Workspace } from "../../../shared/types";
import { MacOSSandbox } from "./macos-sandbox";
import { DockerSandbox } from "./docker-sandbox";
import { SpaceSandbox } from "./space-sandbox";
import { spawn, type ChildProcess } from "child_process";
import * as os from "os";
import { createSecureTempFile } from "./security-utils";
import { BoundedOutputBuffer } from "./bounded-output";
import { releaseHeldOutput } from "./release-held-output";

/**
 * Sandbox type enumeration
 */
export type SandboxType = "macos" | "docker" | "space" | "none";

/**
 * Sandbox execution options
 */
export interface SandboxOptions {
  /** Internal document interpreter: workspace is a fresh app-owned disposable
   * directory, with no user toolchain configuration or shared cache grants. */
  privateDocumentWorkspace?: boolean;
  /** Working directory for command execution */
  cwd?: string;
  /** Command execution timeout in milliseconds */
  timeout?: number;
  /** Maximum output size in bytes */
  maxOutputSize?: number;
  /** Allow network access */
  allowNetwork?: boolean;
  /**
   * @deprecated Ignored. TCP listeners on macOS require allowNetwork and the
   * effective workspace/administrator network authority. A loopback exception
   * cannot be safely enforced by macOS seatbelt or a process-group monitor.
   */
  allowLoopbackListen?: boolean;
  /**
   * Lead a new process group so the whole tree can be stopped. Used by spawnProcess, and by
   * execute without a sandbox; the sandboxes' own execute decides for itself.
   */
  detached?: boolean;
  /** Additional allowed paths for read access */
  allowedReadPaths?: string[];
  /** Additional allowed paths for write access */
  allowedWritePaths?: string[];
  /** Environment variables to pass through */
  envPassthrough?: string[];
  /** Called with the backing process once the sandbox starts it. */
  onProcess?: (process: ChildProcess) => void;
  /** Remote execution cancellation, independent of local child-process handles. */
  signal?: AbortSignal;
}

/**
 * Sandbox execution result
 */
export interface SandboxResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  killed: boolean;
  timedOut: boolean;
  error?: string;
  /** True when stdout or stderr exceeded maxOutputSize and had its middle omitted. */
  truncated?: boolean;
  /** Remote completion could not be established; never automatically replay. */
  outcomeUnknown?: boolean;
}

/**
 * Handle for a process that intentionally outlives the call that started it
 * (for example, a local QA dev server). The sandbox owns the launch boundary;
 * the caller owns the process lifetime and must terminate it when finished.
 */
export interface SandboxedProcess {
  process: ChildProcess;
  cleanup: () => void;
}

/**
 * Unified sandbox interface
 * All sandbox implementations must implement this interface
 */
export interface ISandbox {
  /** The type of sandbox implementation */
  readonly type: SandboxType;

  /**
   * Initialize the sandbox environment
   * Must be called before execute()
   */
  initialize(): Promise<void>;

  /**
   * Execute a command in the sandbox
   */
  execute(command: string, args?: string[], options?: SandboxOptions): Promise<SandboxResult>;

  /** Start a long-running command without waiting for it to exit. */
  spawnProcess?(command: string, args?: string[], options?: SandboxOptions): SandboxedProcess;

  /**
   * Execute code in the sandbox (Python or JavaScript)
   */
  executeCode(
    code: string,
    language: "python" | "javascript",
    options?: SandboxOptions,
  ): Promise<SandboxResult>;

  /**
   * Cleanup sandbox resources
   */
  cleanup(): void | Promise<void>;
}

/**
 * No-op sandbox implementation for when sandboxing is unavailable
 * Still enforces timeouts and output limits, but no OS-level isolation
 */
export class NoSandbox implements ISandbox {
  readonly type: SandboxType = "none";
  private workspace: Workspace;

  constructor(workspace: Workspace) {
    this.workspace = workspace;
  }

  async initialize(): Promise<void> {
    // No initialization needed
  }

  async execute(
    command: string,
    args: string[] = [],
    options: SandboxOptions = {},
  ): Promise<SandboxResult> {
    const timeout = options.timeout ?? 5 * 60 * 1000;
    const maxOutputSize = options.maxOutputSize ?? 100 * 1024;
    const cwd = options.cwd || this.workspace.path;

    return new Promise((resolve) => {
      // Keep the start and the end of long output; errors and summaries print last.
      const stdout = new BoundedOutputBuffer(maxOutputSize);
      const stderr = new BoundedOutputBuffer(maxOutputSize);
      let killed = false;
      let timedOut = false;

      const shell = process.platform === "win32" ? process.env.COMSPEC || "cmd.exe" : "/bin/sh";
      const auditEnv = auditShellEnvironment();
      const processEnv = options.envPassthrough
        ? { env: this.minimalEnvironment(options.envPassthrough) }
        : auditEnv
          ? { env: { ...process.env, ...auditEnv } }
          : {};
      const detached = options.detached === true && process.platform !== "win32";
      const proc =
        args.length > 0
          ? dispatchExternal(() =>
              spawn(command, args, {
                cwd,
                ...processEnv,
                detached,
                shell: false,
                stdio: ["pipe", "pipe", "pipe"],
              }),
            )
          : dispatchExternal(() =>
              spawn(
                shell,
                process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-c", command],
                {
                  cwd,
                  ...processEnv,
                  detached,
                  shell: false,
                  stdio: ["pipe", "pipe", "pipe"],
                },
              ),
            );
      options.onProcess?.(proc);

      const timeoutHandle = setTimeout(() => {
        timedOut = true;
        killed = true;
        if (detached && proc.pid) {
          try {
            process.kill(-proc.pid, "SIGKILL");
          } catch {
            // The group is already gone.
          }
        }
        proc.kill("SIGKILL");
        releaseHeldOutput(proc);
      }, timeout);

      proc.stdout?.on("data", (data: Buffer) => stdout.append(data.toString()));
      proc.stderr?.on("data", (data: Buffer) => stderr.append(data.toString()));

      proc.on("close", (code) => {
        clearTimeout(timeoutHandle);
        resolve({
          exitCode: code ?? 1,
          stdout: stdout.toString(),
          stderr: stderr.toString(),
          killed,
          timedOut,
          truncated: stdout.truncated || stderr.truncated,
        });
      });

      proc.on("error", (err) => {
        clearTimeout(timeoutHandle);
        resolve({
          exitCode: 1,
          stdout: stdout.toString(),
          stderr: err.message,
          killed,
          timedOut,
          error: err.message,
          truncated: stdout.truncated,
        });
      });
    });
  }

  /** Only the named variables, so the app's API keys do not reach the process. */
  private minimalEnvironment(passthrough: string[]): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const key of passthrough) {
      if (process.env[key]) env[key] = process.env[key];
    }
    Object.assign(env, auditShellEnvironment());
    env.PATH ||= process.env.PATH || "/usr/local/bin:/usr/bin:/bin";
    env.HOME ||= process.env.HOME || os.homedir();
    env.TMPDIR ||= process.env.TMPDIR;
    return env;
  }

  spawnProcess(
    command: string,
    args: string[] = [],
    options: SandboxOptions = {},
  ): SandboxedProcess {
    const cwd = options.cwd || this.workspace.path;
    const env = this.minimalEnvironment(
      options.envPassthrough || ["PATH", "HOME", "USER", "SHELL", "LANG", "TERM", "TMPDIR"],
    );

    const proc = dispatchExternal(() =>
      spawn(command, args, {
        cwd,
        env,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      }),
    );
    options.onProcess?.(proc);
    return { process: proc, cleanup: () => undefined };
  }

  async executeCode(code: string, language: "python" | "javascript"): Promise<SandboxResult> {
    const ext = language === "python" ? ".py" : ".js";
    const { filePath, cleanup } = createSecureTempFile(ext, code);

    try {
      const interpreter = language === "python" ? "python3" : "node";
      return await this.execute(interpreter, [filePath], {
        timeout: 60 * 1000,
        allowNetwork: false,
      });
    } finally {
      cleanup();
    }
  }

  cleanup(): void {
    // No cleanup needed
  }
}

/**
 * Cached Docker availability status
 */
let dockerAvailable: boolean | null = null;
let dockerCheckPromise: Promise<boolean> | null = null;
let macOSSandboxAvailable: boolean | null = null;
let macOSSandboxCheckPromise: Promise<boolean> | null = null;

/**
 * Check if Docker is available and running
 */
export async function isDockerAvailable(): Promise<boolean> {
  // Return cached result if available
  if (dockerAvailable !== null) {
    return dockerAvailable;
  }

  // Return existing promise if check is in progress
  if (dockerCheckPromise) {
    return dockerCheckPromise;
  }

  dockerCheckPromise = new Promise((resolve) => {
    const proc = spawn("docker", ["info"], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let resolved = false;

    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        proc.kill();
        dockerAvailable = false;
        resolve(false);
      }
    }, 5000);

    proc.on("close", (code) => {
      clearTimeout(timeout);
      if (!resolved) {
        resolved = true;
        dockerAvailable = code === 0;
        resolve(dockerAvailable);
      }
    });

    proc.on("error", () => {
      clearTimeout(timeout);
      if (!resolved) {
        resolved = true;
        dockerAvailable = false;
        resolve(false);
      }
    });
  });

  return dockerCheckPromise;
}

/**
 * Check whether macOS sandbox-exec can actually apply a trivial profile.
 * Some local/dev launches have the binary present but sandbox_apply fails or
 * aborts immediately; treating that as available causes every shell command to
 * enter a broken execution path.
 */
export async function isMacOSSandboxAvailable(): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  if (macOSSandboxAvailable !== null) {
    return macOSSandboxAvailable;
  }
  if (macOSSandboxCheckPromise) {
    return macOSSandboxCheckPromise;
  }

  macOSSandboxCheckPromise = new Promise((resolve) => {
    const proc = spawn("sandbox-exec", ["-p", "(version 1)\n(allow default)", "/bin/echo", "ok"], {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stderr = "";
    let stdout = "";
    let resolved = false;
    const finish = (available: boolean) => {
      if (resolved) return;
      resolved = true;
      macOSSandboxAvailable = available;
      resolve(available);
    };

    const timeout = setTimeout(() => {
      proc.kill();
      finish(false);
    }, 3_000);

    proc.stdout?.on("data", (data: Buffer) => {
      stdout += data.toString("utf8");
    });
    proc.stderr?.on("data", (data: Buffer) => {
      stderr += data.toString("utf8");
    });
    proc.on("close", (code) => {
      clearTimeout(timeout);
      const combined = `${stdout}\n${stderr}`;
      const failedRuntime = /Operation not permitted|Abort trap|sandbox_apply/i.test(combined);
      finish(code === 0 && !failedRuntime);
    });
    proc.on("error", () => {
      clearTimeout(timeout);
      finish(false);
    });
  });

  return macOSSandboxCheckPromise;
}

/**
 * Detect the best available sandbox type for the current platform
 */
export async function detectAvailableSandbox(): Promise<SandboxType> {
  // On macOS, prefer native sandbox-exec
  if (process.platform === "darwin" && (await isMacOSSandboxAvailable())) {
    return "macos";
  }

  // Check for Docker when native sandboxing is unavailable.
  if (await isDockerAvailable()) {
    return "docker";
  }

  // Fallback to no sandbox
  return "none";
}

/**
 * Whether `createSandbox` would end up without an OS sandbox. Answered without starting one:
 * that can pull a Docker image or reach a remote machine.
 */
export async function hasNoSandbox(preferredType?: SandboxType | "auto"): Promise<boolean> {
  if (preferredType === "none") return true;
  if (preferredType === "space") return false;
  return (await detectAvailableSandbox()) === "none";
}

/**
 * Create a sandbox instance for the given workspace
 *
 * @param workspace - The workspace to create a sandbox for
 * @param preferredType - Optional preferred sandbox type (overrides auto-detection)
 * @returns An initialized sandbox instance
 */
export async function createSandbox(
  workspace: Workspace,
  preferredType?: SandboxType | "auto",
): Promise<ISandbox> {
  let sandboxType: SandboxType;

  if (preferredType && preferredType !== "auto") {
    // Validate the preferred type is available
    if (
      preferredType === "macos" &&
      (process.platform !== "darwin" || !(await isMacOSSandboxAvailable()))
    ) {
      console.warn("macOS sandbox requested but unavailable, falling back to auto-detect");
      sandboxType = await detectAvailableSandbox();
    } else if (preferredType === "docker" && !(await isDockerAvailable())) {
      console.warn(
        "Docker sandbox requested but Docker not available, falling back to auto-detect",
      );
      sandboxType = await detectAvailableSandbox();
    } else {
      sandboxType = preferredType;
    }
  } else {
    sandboxType = await detectAvailableSandbox();
  }

  let sandbox: ISandbox;

  switch (sandboxType) {
    case "space":
      // Explicit selection only. A connection/policy failure must never run locally.
      sandbox = new SpaceSandbox(workspace);
      break;
    case "macos":
      sandbox = new MacOSSandbox(workspace);
      break;
    case "docker":
      sandbox = new DockerSandbox(workspace);
      break;
    case "none":
    default:
      sandbox = new NoSandbox(workspace);
      break;
  }

  await sandbox.initialize();
  return sandbox;
}

/**
 * Reset Docker availability cache (useful for testing or after Docker installation)
 */
export function resetDockerCache(): void {
  dockerAvailable = null;
  dockerCheckPromise = null;
}

export function resetMacOSSandboxCache(): void {
  macOSSandboxAvailable = null;
  macOSSandboxCheckPromise = null;
}
