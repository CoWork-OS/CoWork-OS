import { refinementGuard } from "../runtime/run-evidence";
import { enforceResponsibilityToolPolicy } from "../../automation/responsibility-task-policy";
import {
  getResponsibilityActionReviewContext,
  getResponsibilityReviewTargetGrant,
  type ResponsibilityActionReviewPayload,
  type ResponsibilityActionReviewRun,
} from "../../automation/responsibility-task-policy";
import { getAutomationRuntime } from "../../automation/AutomationRuntime";
import { openDocumentArchive, readDocumentArchiveBuffer } from "../../security/document-archive";
import { ARTIFACT_FINDING_LIMIT, describeArtifactFinding } from "../../../shared/artifact-review";
import { inspectOfficeArtifact } from "./office-artifact-inspection";
import { BINARY_CHECK_BYTES, looksBinary } from "./looks-binary";
import { createHash, randomUUID } from "node:crypto";
import * as fs from "fs/promises";
import * as fsSync from "fs";
import * as os from "os";
import * as path from "path";
import {
  SensitiveSourceRef,
  Task,
  Workspace,
  WorkspacePathAliasPolicy,
} from "../../../shared/types";
import { countLineChanges } from "../../../shared/line-change-stats";
import { describeExistingFileLoss } from "./existing-file-guard";
import { AgentDaemon } from "../daemon";
import { IMAGE_FILE_EXTENSION_REGEX } from "../executor-helpers";
import { GuardrailManager } from "../../guardrails/guardrail-manager";
import {
  checkProjectAccess,
  getProjectIdFromWorkspaceRelPath,
  getWorkspaceRelativePosixPath,
} from "../../security/project-access";
import { extractPptxContentFromFile } from "../../utils/pptx-extractor";
import { extractPdfText } from "../../utils/pdf-text";
import { detectWorkspacePathAlias, shouldRewriteWorkspaceAliasPath } from "../path-alias";
import { relativePathEscapes } from "../../utils/path-containment";
import { watchFileChanges } from "../../turn-changes/turn-change-journal";
import {
  buildManagedAutomatedOutputPath,
  isAlreadyInManagedOutputZone,
  shouldUseManagedAutomatedOutput,
} from "../managed-output-paths";
import {
  ensureCoWorkPrivatePathsExcluded,
  isCoWorkPrivateGeneratedPath,
} from "../workspace-private-paths";
import {
  buildSensitiveSourceRefForPath,
  buildUntrustedContentBanner,
  isUntrustedExternalSource,
} from "../security/export-permission-context";
import {
  authorizeToolActionWithFallback,
  canonicalizeAccessPath,
  createWorkspaceFilesystemApprovalHandlers,
  evaluateWorkspaceFilesystemAccess,
  isProtectedFilesystemPath,
  isAccessPathWithin,
  preserveLexicalMacAlias,
  resolveAccessControlledPath,
  resolveWorkspaceFilesystemAccessesWithApproval,
  type AccessFilesystemOperation,
} from "../../security/access-profile-paths";

// Limits to prevent context overflow. Default windows are sized to what one tool result
// can deliver to the model (context-manager caps a result at ~40K chars, ~120K for
// DOCX/PDF/PPTX, after JSON escaping), so a default read is never silently cut down and
// long files are paged deliberately via nextStartChar.
const DEFAULT_READ_WINDOW_CHARS = 30_000;
const DEFAULT_DOCUMENT_READ_WINDOW_CHARS = 100_000;
const MAX_READ_WINDOW_CHARS = 1_000_000; // 1MB max read window
const PPTX_MIN_EXTRACTION_CHARS = 300 * 1024;
const MAX_DIR_ENTRIES = 100; // Max files to list per directory
const MAX_SEARCH_RESULTS = 50; // Max search results
const WRITE_FILE_LINE_STATS_MAX_BYTES = 1024 * 1024; // Skip line stats when overwriting larger files
const MAX_NAME_PAD = 48; // Cap for aligned directory listings

interface ReadWindow {
  start: number;
  end: number;
  total: number;
}

interface ReadWindowOptions {
  startChar: number;
  maxChars: number;
}

/**
 * Bytes of buffer[0, length) that end on a UTF-8 character boundary, so a read window
 * never splits a character (which would decode to U+FFFD on both sides of the cut).
 */
function utf8CompleteLength(buffer: Buffer, length: number): number {
  let index = length - 1;
  let continuationBytes = 0;
  while (index >= 0 && continuationBytes < 3 && (buffer[index]! & 0xc0) === 0x80) {
    index -= 1;
    continuationBytes += 1;
  }
  if (index <= 0) return length;
  const lead = buffer[index]!;
  const sequenceLength = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return sequenceLength > continuationBytes + 1 ? index : length;
}

interface WriteFileOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Records that a reviewed write is still waiting for its approval, across a restart. */
  approvalBarrier?: { hold: () => Promise<void>; release: () => Promise<void> };
  /** Refuse to drop most of a file this task did not make. For the agent's own write calls. */
  protectExisting?: boolean;
}

interface ResolvedFilesystemPath {
  path: string;
  externalApprovalGranted: boolean;
}

interface MutationPathBinding extends ResolvedFilesystemPath {
  operation: AccessFilesystemOperation;
  targetRealPath: string | null;
  targetIdentity: fsSync.Stats | null;
  parentRealPath: string | null;
  parentIdentity: fsSync.Stats | null;
}

interface ResponsibilityActionReviewExecution {
  approvalId: string;
  requestRevisionHash: string;
  executionId: string;
  canonicalPath: string;
  baseRevision: {
    status: "present" | "missing";
    path: string;
    sha256?: string;
    size?: number;
  };
  contentSha256: string;
  contentBytes: number;
  responsibilityRun: ResponsibilityActionReviewRun;
  runtime: string;
}

function getElectronShell(): Any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    // oxlint-disable-next-line typescript/no-require-imports
    const electron = require("electron") as Any;
    const shell = electron?.shell;
    if (shell) return shell;
  } catch {
    // Not running under Electron.
  }
  return null;
}

/**
 * FileTools implements safe file operations within the workspace
 */
export class FileTools {
  private workspacePathAliasPolicy: WorkspacePathAliasPolicy = "rewrite_and_retry";

  private async assertResponsibilityPolicy(toolName: string, resolvedPath: string): Promise<void> {
    if (typeof this.daemon.getDatabase === "function") {
      await enforceResponsibilityToolPolicy(
        this.daemon.getDatabase(),
        this.taskId,
        this.workspace.id,
        this.workspace.path,
        toolName,
        { path: resolvedPath },
      );
    } else if (typeof this.daemon.getTaskById === "function") {
      const task = await this.daemon.getTaskById(this.taskId);
      if (task?.agentConfig?.responsibilityRun || task?.agentConfig?.automationRoutineId)
        throw new Error("Responsibility policy storage is unavailable");
    }
  }

  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
  ) {
    this.ensurePrivatePathsExcluded();
  }

  /**
   * Update the workspace for this tool
   */
  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
    this.ensurePrivatePathsExcluded();
  }

  private ensurePrivatePathsExcluded(): void {
    ensureCoWorkPrivatePathsExcluded(this.workspace.path, undefined, {
      canRead: (candidatePath) =>
        evaluateWorkspaceFilesystemAccess(this.workspace, candidatePath, "read").decision ===
        "allow",
      canWrite: (candidatePath) =>
        evaluateWorkspaceFilesystemAccess(this.workspace, candidatePath, "write").decision ===
        "allow",
    });
  }

  setWorkspacePathAliasPolicy(policy: WorkspacePathAliasPolicy | undefined): void {
    this.workspacePathAliasPolicy = this.resolveWorkspacePathAliasPolicy(policy);
  }

  private resolveWorkspacePathAliasPolicy(value: unknown): WorkspacePathAliasPolicy {
    if (value === "rewrite_and_retry" || value === "strict_fail" || value === "disabled") {
      return value;
    }
    return "rewrite_and_retry";
  }

  private buildReadProvenance(absolutePath: string): SensitiveSourceRef {
    return buildSensitiveSourceRefForPath(this.workspace, absolutePath);
  }

  private applyReadProvenance(content: string, provenance: SensitiveSourceRef): string {
    if (!isUntrustedExternalSource(provenance)) {
      return content;
    }
    this.daemon.recordSensitiveSourceRead(this.taskId, provenance);
    return buildUntrustedContentBanner(provenance) + content;
  }

  /**
   * Check if a path is in a protected system location
   */
  private isProtectedPath(absolutePath: string): boolean {
    return isProtectedFilesystemPath(absolutePath);
  }

  /**
   * Check if path is allowed based on allowedPaths configuration
   */
  private isPathAllowed(
    absolutePath: string,
    operation: AccessFilesystemOperation = "read",
  ): boolean {
    return (
      evaluateWorkspaceFilesystemAccess(this.workspace, absolutePath, operation).decision ===
      "allow"
    );
  }

  private assertAccessProfilePathAllowed(
    absolutePath: string,
    operation: AccessFilesystemOperation,
    externalApprovalGranted = false,
  ): void {
    const decision = evaluateWorkspaceFilesystemAccess(this.workspace, absolutePath, operation, {
      externalApprovalGranted,
    });
    if (decision.decision !== "allow") {
      if (decision.reason === "profile_filesystem_denied") {
        throw new Error(`Path is denied by the active access profile: ${absolutePath}`);
      }
      // Leave lexical in-workspace symlink escapes to the async realpath
      // guard. That guard can report the escape precisely and also checks the
      // nearest existing parent for writes/deletes. The central evaluator
      // intentionally canonicalizes first, so it cannot distinguish this
      // case from an ordinary outside path on its own.
      const lexicalWorkspace = path.resolve(this.workspace.path);
      const lexicalRelative = path.relative(lexicalWorkspace, path.resolve(absolutePath));
      if (decision.reason === "outside_workspace" && !relativePathEscapes(lexicalRelative)) {
        return;
      }
      throw new Error(`Path is denied by the active workspace access policy: ${absolutePath}`);
    }
  }

  /**
   * If the model produced a stale absolute path rooted in a previous location
   * (for example "/old/root/<workspaceName>/..."), remap it into the active
   * workspace when the original absolute path no longer exists.
   */
  private remapStaleAbsolutePathToWorkspace(
    absolutePath: string,
    normalizedWorkspace: string,
  ): string | null {
    if (!path.isAbsolute(absolutePath)) return null;
    if (fsSync.existsSync(absolutePath)) return null;

    const workspaceName = path.basename(normalizedWorkspace).toLowerCase();
    if (!workspaceName) return null;

    const normalizedAbsolute = path.normalize(absolutePath);
    const parts = normalizedAbsolute.split(path.sep).filter(Boolean);
    const workspaceIdx = parts.findIndex((part) => part.toLowerCase() === workspaceName);
    if (workspaceIdx < 0) return null;

    const suffix = parts.slice(workspaceIdx + 1);
    const remapped =
      suffix.length > 0 ? path.join(normalizedWorkspace, ...suffix) : normalizedWorkspace;
    const relative = path.relative(normalizedWorkspace, remapped);
    if (relativePathEscapes(relative)) return null;

    return remapped;
  }

  private remapWorkspaceAliasAbsolutePathToWorkspace(
    absolutePath: string,
    normalizedWorkspace: string,
    operation: "read" | "write" | "delete",
  ): string | null {
    const aliasMatch = detectWorkspacePathAlias(absolutePath, normalizedWorkspace);
    if (!aliasMatch) return null;

    const policy = this.resolveWorkspacePathAliasPolicy(this.workspacePathAliasPolicy);
    if (policy === "strict_fail") {
      throw new Error(
        `Workspace alias path "${absolutePath}" is blocked by strict alias policy. ` +
          `Use a workspace-relative path (for example "${aliasMatch.normalizedPath}") instead.`,
      );
    }
    if (!shouldRewriteWorkspaceAliasPath(aliasMatch, policy, { requireSourceMissing: true })) {
      return null;
    }

    this.daemon.logEvent(this.taskId, "workspace_path_alias_normalized", {
      tool: "file_tools",
      operation,
      attemptedPath: absolutePath,
      normalizedPath: aliasMatch.normalizedPath,
      workspace: normalizedWorkspace,
      source: "file_tools_resolve_path",
    });
    return aliasMatch.normalizedAbsolutePath;
  }

  private getWorkspaceReadRecoveryCandidates(
    absolutePath: string,
    normalizedWorkspace: string,
  ): string[] {
    const candidates = new Set<string>();
    const pushCandidate = (candidate: string | null): void => {
      if (!candidate) return;
      const relative = path.relative(normalizedWorkspace, candidate);
      if (relativePathEscapes(relative)) return;
      candidates.add(candidate);
    };

    pushCandidate(this.remapStaleAbsolutePathToWorkspace(absolutePath, normalizedWorkspace));
    pushCandidate(
      this.remapWorkspaceAliasAbsolutePathToWorkspace(absolutePath, normalizedWorkspace, "read"),
    );

    const normalizedAbsolute = path.normalize(absolutePath);
    const parts = normalizedAbsolute.split(path.sep).filter(Boolean);
    for (let suffixLength = Math.min(parts.length, 6); suffixLength >= 1; suffixLength--) {
      pushCandidate(path.join(normalizedWorkspace, ...parts.slice(parts.length - suffixLength)));
    }

    return Array.from(candidates);
  }

  private resolveExistingWorkspaceReadRecoveryPath(
    absolutePath: string,
    normalizedWorkspace: string,
  ): string | null {
    for (const candidate of this.getWorkspaceReadRecoveryCandidates(
      absolutePath,
      normalizedWorkspace,
    )) {
      try {
        if (fsSync.statSync(candidate).isFile()) {
          this.daemon.logEvent(this.taskId, "log", {
            message: `Recovered stale absolute read path to workspace: ${absolutePath} -> ${candidate}`,
            originalPath: absolutePath,
            recoveredPath: candidate,
          });
          return candidate;
        }
      } catch {
        // Try the next candidate.
      }
    }

    return null;
  }

  /**
   * Resolve path, supporting both workspace-relative and absolute paths
   * When unrestrictedFileAccess is enabled, allows absolute paths anywhere (except protected locations)
   * When allowedPaths is configured, allows specific paths outside workspace
   */
  private resolvePath(
    inputPath: string,
    operation: "read" | "write" | "delete" = "read",
    externalApprovalGranted = false,
  ): string {
    inputPath = this.expandHomeShortcutPath(inputPath);
    const normalizedWorkspace = path.resolve(this.workspace.path);
    const finish = (resolvedPath: string): string => {
      this.assertAccessProfilePathAllowed(resolvedPath, operation, externalApprovalGranted);
      return resolvedPath;
    };

    // Handle absolute paths
    if (path.isAbsolute(inputPath)) {
      const absolutePath = path.normalize(inputPath);

      // Check if it's inside workspace (always allowed)
      const relativeToWorkspace = path.relative(normalizedWorkspace, absolutePath);
      if (!relativePathEscapes(relativeToWorkspace)) {
        return finish(absolutePath);
      }

      // Recover from stale absolute paths that still embed the current
      // workspace folder name but point to an old root.
      const remappedPath = this.remapStaleAbsolutePathToWorkspace(
        absolutePath,
        normalizedWorkspace,
      );
      if (remappedPath) {
        this.daemon.logEvent(this.taskId, "log", {
          message: `Remapped stale absolute path to workspace: ${absolutePath} -> ${remappedPath}`,
        });
        return finish(remappedPath);
      }

      const aliasRemappedPath = this.remapWorkspaceAliasAbsolutePathToWorkspace(
        absolutePath,
        normalizedWorkspace,
        operation,
      );
      if (aliasRemappedPath) {
        return finish(aliasRemappedPath);
      }

      if (operation === "read" && !fsSync.existsSync(absolutePath)) {
        const recoveredReadPath = this.resolveExistingWorkspaceReadRecoveryPath(
          absolutePath,
          normalizedWorkspace,
        );
        if (recoveredReadPath) {
          return finish(recoveredReadPath);
        }
      }

      // Outside workspace - check permissions
      const legacyTemporaryAccess =
        this.workspace.isTemp === true &&
        !this.workspace.permissions.accessProfileId &&
        this.workspace.permissions.accessProfileScoped !== true;
      if (legacyTemporaryAccess || this.workspace.permissions.unrestrictedFileAccess) {
        // With unrestricted access, block protected paths for writes
        if (operation !== "read" && this.isProtectedPath(absolutePath)) {
          throw new Error(`Cannot ${operation} protected system path: ${absolutePath}`);
        }
        return finish(absolutePath);
      }

      // Check if in allowed paths
      if (this.isPathAllowed(absolutePath, operation)) {
        if (operation !== "read" && this.isProtectedPath(absolutePath)) {
          throw new Error(`Cannot ${operation} protected system path: ${absolutePath}`);
        }
        return finish(absolutePath);
      }

      if (externalApprovalGranted) {
        if (operation !== "read" && this.isProtectedPath(absolutePath)) {
          throw new Error(`Cannot ${operation} protected system path: ${absolutePath}`);
        }
        return finish(absolutePath);
      }

      throw new Error(
        'Path is outside workspace boundary. Enable "Unrestricted File Access" in workspace settings ' +
          'or add specific paths to "Allowed Paths" to access files outside the workspace. ' +
          `Attempted path: ${absolutePath}. Workspace: ${normalizedWorkspace}.`,
      );
    }

    // Handle relative paths (relative to workspace)
    const resolved = path.resolve(normalizedWorkspace, inputPath);
    const relative = path.relative(normalizedWorkspace, resolved);

    if (relativePathEscapes(relative)) {
      // Path escapes workspace via ../ traversal
      const legacyTemporaryAccess =
        this.workspace.isTemp === true &&
        !this.workspace.permissions.accessProfileId &&
        this.workspace.permissions.accessProfileScoped !== true;
      if (legacyTemporaryAccess || this.workspace.permissions.unrestrictedFileAccess) {
        if (operation !== "read" && this.isProtectedPath(resolved)) {
          throw new Error(`Cannot ${operation} protected system path: ${resolved}`);
        }
        return finish(resolved);
      }

      if (this.isPathAllowed(resolved, operation)) {
        if (operation !== "read" && this.isProtectedPath(resolved)) {
          throw new Error(`Cannot ${operation} protected system path: ${resolved}`);
        }
        return finish(resolved);
      }

      if (externalApprovalGranted) {
        if (operation !== "read" && this.isProtectedPath(resolved)) {
          throw new Error(`Cannot ${operation} protected system path: ${resolved}`);
        }
        return finish(resolved);
      }

      throw new Error(
        'Path traversal outside workspace is not allowed. Enable "Unrestricted File Access" ' +
          "in workspace settings to access files outside the workspace. " +
          `Attempted path: ${resolved}. Workspace: ${normalizedWorkspace}.`,
      );
    }

    return finish(resolved);
  }

  /**
   * Resolve a mutation path, requesting a one-shot approval only when the
   * central evaluator identifies a plain external-workspace crossing. Profile
   * denies, protected system paths, and disabled capabilities remain hard
   * denials and never turn into prompts.
   */
  private async resolvePathWithExternalApproval(
    inputPath: string,
    operation: "read" | "write" | "delete",
    label: string,
  ): Promise<ResolvedFilesystemPath> {
    let resolvedPath: string | null = null;
    let resolutionFailed = false;
    let resolutionError: unknown;
    try {
      resolvedPath = this.resolvePath(inputPath, operation);
    } catch (error) {
      resolutionFailed = true;
      resolutionError = error;
    }

    // `resolvePath` also handles legacy `/workspace` aliases and stale absolute
    // paths. Reuse that resolved spelling when it succeeded so the central
    // evaluator checks the actual workspace target instead of treating the
    // alias itself as an external path.
    const candidate = resolvedPath ?? resolveAccessControlledPath(this.workspace.path, inputPath);
    const access = evaluateWorkspaceFilesystemAccess(this.workspace, candidate, operation);
    if (access.reason !== "outside_workspace") {
      if (resolutionFailed) throw resolutionError;
      return {
        path: preserveLexicalMacAlias(candidate, access.path),
        externalApprovalGranted: false,
      };
    }
    if (operation !== "read" && this.isProtectedPath(candidate)) {
      throw new Error(`Cannot ${operation} protected system path: ${candidate}`);
    }

    const granted = await resolveWorkspaceFilesystemAccessesWithApproval(
      this.workspace,
      [{ rawPath: resolvedPath ?? inputPath, operation, label }],
      createWorkspaceFilesystemApprovalHandlers(this.daemon, this.taskId, "file_tools"),
    );
    const result = granted[0];
    if (result.decision !== "allow") {
      if (resolutionFailed && result.reason !== "outside_workspace") throw resolutionError;
      if (!resolutionFailed && resolvedPath) {
        const lexicalWorkspace = path.resolve(this.workspace.path);
        const lexicalRelative = path.relative(lexicalWorkspace, path.resolve(resolvedPath));
        if (!relativePathEscapes(lexicalRelative)) {
          // Keep an in-workspace symlink on the normal path so the async
          // symlink guard reports the boundary that blocked the mutation.
          return { path: resolvedPath, externalApprovalGranted: false };
        }
      }
      throw new Error(`External ${label} access was not approved.`);
    }
    return {
      path: preserveLexicalMacAlias(resolvedPath ?? inputPath, result.path),
      externalApprovalGranted: result.externalApprovalGranted,
    };
  }

  private async resolvePathsWithExternalApproval(
    requests: Array<{
      inputPath: string;
      operation: "read" | "write" | "delete";
      label: string;
    }>,
  ): Promise<ResolvedFilesystemPath[]> {
    const access = await resolveWorkspaceFilesystemAccessesWithApproval(
      this.workspace,
      requests.map(({ inputPath, operation, label }) => ({
        rawPath: inputPath,
        operation,
        label,
      })),
      createWorkspaceFilesystemApprovalHandlers(this.daemon, this.taskId, "file_tools"),
    );
    return access.map((result, index) => {
      if (result.decision !== "allow") {
        const request = requests[index];
        if (result.reason === "outside_workspace") {
          throw new Error(`External ${request.label} access was not approved.`);
        }
        throw new Error(
          `Access denied for ${request.label} "${request.inputPath}": ${result.reason}`,
        );
      }
      return {
        path: result.path,
        externalApprovalGranted: result.externalApprovalGranted,
      };
    });
  }

  private normalizeWorkspaceBoundaryReadPath(
    inputPath: string,
    toolName: "list_directory" | "list_directory_with_sizes" | "search_files",
  ): string {
    const normalizedInput =
      typeof inputPath === "string" && inputPath.trim().length > 0 ? inputPath : ".";
    const homeExpandedInput = this.expandHomeShortcutPath(normalizedInput);
    if (homeExpandedInput !== normalizedInput) {
      this.daemon.logEvent(this.taskId, "home_path_expanded", {
        tool: toolName,
        attemptedPath: normalizedInput,
        normalizedPath: homeExpandedInput,
        source: "file_tools_read_preflight",
      });
      return homeExpandedInput;
    }
    if (path.isAbsolute(normalizedInput) && normalizedInput !== "/") {
      const normalizedWorkspace = path.resolve(this.workspace.path);
      const aliasMatch = detectWorkspacePathAlias(normalizedInput, normalizedWorkspace);
      if (aliasMatch) {
        const policy = this.resolveWorkspacePathAliasPolicy(this.workspacePathAliasPolicy);
        if (policy === "strict_fail") {
          throw new Error(
            `Workspace alias path "${normalizedInput}" is blocked by strict alias policy. ` +
              `Use a workspace-relative path (for example "${aliasMatch.normalizedPath}") instead.`,
          );
        }
        if (shouldRewriteWorkspaceAliasPath(aliasMatch, policy, { requireSourceMissing: true })) {
          this.daemon.logEvent(this.taskId, "workspace_path_alias_normalized", {
            tool: toolName,
            attemptedPath: normalizedInput,
            normalizedPath: aliasMatch.normalizedPath,
            workspace: normalizedWorkspace,
            source: "file_tools_read_preflight",
          });
          return aliasMatch.normalizedPath;
        }
      }
    }
    if (normalizedInput !== "/") return normalizedInput;

    const rootPath = path.normalize("/");
    if (
      this.workspace.isTemp ||
      this.workspace.permissions.unrestrictedFileAccess ||
      this.isPathAllowed(rootPath)
    ) {
      return normalizedInput;
    }

    this.daemon.logEvent(this.taskId, "workspace_boundary_recovery", {
      tool: toolName,
      attemptedPath: normalizedInput,
      normalizedPath: ".",
      workspace: path.resolve(this.workspace.path),
      recovered: true,
      source: "file_tools",
    });
    return ".";
  }

  private expandHomeShortcutPath(inputPath: string): string {
    if (inputPath === "~") return os.homedir();
    if (inputPath.startsWith("~/") || inputPath.startsWith("~\\")) {
      return path.join(os.homedir(), inputPath.slice(2));
    }
    return inputPath;
  }

  /**
   * Check if operation is allowed based on permissions
   */
  private checkPermission(operation: "read" | "write" | "delete"): void {
    if (operation === "read" && !this.workspace.permissions.read) {
      throw new Error("Read permission not granted");
    }
    if (operation === "write" && !this.workspace.permissions.write) {
      throw new Error("Write permission not granted");
    }
    if (operation === "delete" && !this.workspace.permissions.delete) {
      throw new Error("Delete permission not granted");
    }
  }

  private async enforceProjectAccess(absolutePath: string): Promise<void> {
    const relPosix = getWorkspaceRelativePosixPath(this.workspace.path, absolutePath);
    if (relPosix === null) return;
    const projectId = getProjectIdFromWorkspaceRelPath(relPosix);
    if (!projectId) return;

    const taskGetter = (this.daemon as Any)?.getTask;
    const task =
      typeof taskGetter === "function" ? taskGetter.call(this.daemon, this.taskId) : null;
    const agentRoleId = task?.assignedAgentRoleId || null;
    const res = await checkProjectAccess({
      workspacePath: this.workspace.path,
      projectId,
      agentRoleId,
    });
    if (!res.allowed) {
      throw new Error(res.reason || `Access denied for project "${projectId}"`);
    }
  }

  private assertResolvedPathAllowed(
    absolutePath: string,
    operation: AccessFilesystemOperation,
    context: "target" | "parent",
    externalApprovalGranted = false,
  ): void {
    const result = evaluateWorkspaceFilesystemAccess(this.workspace, absolutePath, operation, {
      externalApprovalGranted,
    });
    if (result.decision !== "allow") {
      throw new Error(
        `Path resolves outside workspace boundary via symbolic link (${context}). ` +
          `Resolved path: ${absolutePath}. Workspace: ${path.resolve(this.workspace.path)}.`,
      );
    }
    const workspaceRoot = canonicalizeAccessPath(this.workspace.path);
    if (
      operation !== "read" &&
      !isAccessPathWithin(workspaceRoot, absolutePath) &&
      this.isProtectedPath(absolutePath)
    ) {
      throw new Error(`Cannot ${operation} protected system path: ${absolutePath}`);
    }
  }

  private async realpathIfExists(p: string): Promise<string | null> {
    try {
      return await fs.realpath(p);
    } catch (error) {
      if (this.isNotFoundError(error)) return null;
      throw error;
    }
  }

  private async realpathNearestExistingAncestor(p: string): Promise<string | null> {
    let current = path.resolve(p);
    while (true) {
      const real = await this.realpathIfExists(current);
      if (real) return real;
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }

  private getCurrentTask(): Task | null {
    const taskGetter = (this.daemon as Any)?.getTask;
    if (typeof taskGetter !== "function") return null;
    return (taskGetter.call(this.daemon, this.taskId) as Task | null) || null;
  }

  private async maybeRedirectAutomatedOutputPath(
    requestedPath: string,
    preserveSelectedResponsibilityWrite = false,
  ): Promise<{ requestedPath: string; redirectedFrom?: string }> {
    const task = this.getCurrentTask();
    if (!shouldUseManagedAutomatedOutput(task)) {
      return { requestedPath };
    }

    let resolvedPath: string;
    try {
      resolvedPath = this.resolvePath(requestedPath, "write");
    } catch {
      return { requestedPath };
    }

    if (preserveSelectedResponsibilityWrite && typeof this.daemon.getDatabase === "function") {
      const workspaceRelative = getWorkspaceRelativePosixPath(this.workspace.path, resolvedPath);
      if (workspaceRelative) {
        try {
          const selectedReview = await getResponsibilityActionReviewContext(
            this.daemon.getDatabase(),
            this.taskId,
            this.workspace.id,
            this.workspace.path,
            workspaceRelative,
          );
          if (selectedReview) return { requestedPath };
        } catch {
          // Managed-output redirection stays the fallback unless trusted host policy
          // proves this exact task/path is the selected native review operation.
        }
      }
    }

    const exists = fsSync.existsSync(resolvedPath);
    if (exists) {
      return { requestedPath };
    }

    const workspaceRelative =
      getWorkspaceRelativePosixPath(this.workspace.path, resolvedPath) ||
      (path.isAbsolute(requestedPath) ? null : requestedPath.replace(/\\/g, "/"));
    if (!workspaceRelative) {
      return { requestedPath };
    }

    if (isAlreadyInManagedOutputZone(workspaceRelative)) {
      return { requestedPath };
    }

    const redirectedPath = buildManagedAutomatedOutputPath(this.taskId, workspaceRelative);
    this.ensurePrivatePathsExcluded();
    this.daemon.logEvent(this.taskId, "log", {
      message: `Redirected automated task output to managed zone: ${workspaceRelative} -> ${redirectedPath}`,
      source: "managed_output_policy",
    });
    return {
      requestedPath: redirectedPath,
      redirectedFrom: workspaceRelative,
    };
  }

  /**
   * Prevent symlink-based workspace escapes by validating the real path target.
   * For writes, also validates the nearest existing ancestor of the destination path.
   */
  private async enforceSymlinkSafeAccess(
    absolutePath: string,
    operation: AccessFilesystemOperation,
    externalApprovalGranted = false,
  ): Promise<void> {
    const realTarget = await this.realpathIfExists(absolutePath);
    if (realTarget) {
      this.assertResolvedPathAllowed(realTarget, operation, "target", externalApprovalGranted);
    }

    if (operation === "write" || operation === "delete") {
      const ancestor = await this.realpathNearestExistingAncestor(path.dirname(absolutePath));
      if (ancestor) {
        this.assertResolvedPathAllowed(ancestor, operation, "parent", externalApprovalGranted);
      }
    }
  }

  private async statIfExists(absolutePath: string): Promise<fsSync.Stats | null> {
    try {
      return await fs.stat(absolutePath);
    } catch (error) {
      if (this.isNotFoundError(error)) return null;
      throw error;
    }
  }

  private hasSameFilesystemIdentity(
    expected: fsSync.Stats | null,
    actual: fsSync.Stats | null,
  ): boolean {
    if (!expected || !actual) return expected === actual;
    if (expected.dev === 0 || actual.dev === 0 || expected.ino === 0 || actual.ino === 0) {
      return true;
    }
    return expected.dev === actual.dev && expected.ino === actual.ino;
  }

  private async bindMutationPath(
    resolved: ResolvedFilesystemPath,
    operation: AccessFilesystemOperation,
  ): Promise<MutationPathBinding> {
    const targetRealPath = await this.realpathIfExists(resolved.path);
    if (targetRealPath) {
      this.assertResolvedPathAllowed(
        targetRealPath,
        operation,
        "target",
        resolved.externalApprovalGranted,
      );
    }

    const parentRealPath =
      operation === "write" || operation === "delete"
        ? await this.realpathNearestExistingAncestor(path.dirname(resolved.path))
        : null;
    if (parentRealPath) {
      this.assertResolvedPathAllowed(
        parentRealPath,
        operation,
        "parent",
        resolved.externalApprovalGranted,
      );
    }

    return {
      ...resolved,
      operation,
      targetRealPath,
      targetIdentity: targetRealPath ? await this.statIfExists(targetRealPath) : null,
      parentRealPath,
      parentIdentity: parentRealPath ? await this.statIfExists(parentRealPath) : null,
    };
  }

  private async revalidateMutationPath(
    binding: MutationPathBinding,
    phase: string,
    allowParentGrowth = false,
  ): Promise<void> {
    const currentTargetRealPath = await this.realpathIfExists(binding.path);
    if (currentTargetRealPath !== binding.targetRealPath) {
      throw new Error(`File target changed during ${phase}`);
    }
    if (currentTargetRealPath) {
      this.assertResolvedPathAllowed(
        currentTargetRealPath,
        binding.operation,
        "target",
        binding.externalApprovalGranted,
      );
      if (
        !this.hasSameFilesystemIdentity(
          binding.targetIdentity,
          await this.statIfExists(currentTargetRealPath),
        )
      ) {
        throw new Error(`File target changed during ${phase}`);
      }
    }

    if (binding.operation !== "write" && binding.operation !== "delete") return;
    const currentParentRealPath = await this.realpathNearestExistingAncestor(
      path.dirname(binding.path),
    );
    if (currentParentRealPath) {
      this.assertResolvedPathAllowed(
        currentParentRealPath,
        binding.operation,
        "parent",
        binding.externalApprovalGranted,
      );
    }
    const parentStable =
      currentParentRealPath === binding.parentRealPath ||
      (allowParentGrowth &&
        !!binding.parentRealPath &&
        !!currentParentRealPath &&
        isAccessPathWithin(binding.parentRealPath, currentParentRealPath));
    if (!parentStable) {
      throw new Error(`File parent changed during ${phase}`);
    }
    if (currentParentRealPath && currentParentRealPath === binding.parentRealPath) {
      if (
        !this.hasSameFilesystemIdentity(
          binding.parentIdentity,
          await this.statIfExists(currentParentRealPath),
        )
      ) {
        throw new Error(`File parent changed during ${phase}`);
      }
    }
  }

  private async writeBoundFile(
    binding: MutationPathBinding,
    content: string,
    signal?: AbortSignal,
    beforeEffect?: () => Promise<void>,
  ): Promise<void> {
    const guard = async () => {
      if (signal?.aborted) throw new Error("File write cancelled before effect");
      await beforeEffect?.();
      if (signal?.aborted) throw new Error("File write cancelled before effect");
    };
    const noFollow = (fsSync.constants as Any).O_NOFOLLOW;
    const targetPath = binding.targetRealPath || binding.path;
    const flags =
      fsSync.constants.O_WRONLY |
      (binding.targetRealPath ? 0 : fsSync.constants.O_CREAT | fsSync.constants.O_EXCL) |
      (typeof noFollow === "number" ? noFollow : 0);
    await guard();
    const handle = await fs.open(targetPath, flags, 0o666);
    try {
      if (
        binding.targetIdentity &&
        !this.hasSameFilesystemIdentity(binding.targetIdentity, await handle.stat())
      ) {
        throw new Error("File target changed before writing");
      }
      await guard();
      const recheck = refinementGuard(this.taskId, binding.path);
      if (recheck) {
        await recheck();
        if (signal?.aborted) throw new Error("File write cancelled before effect");
      }
      await handle.truncate(0);
      await guard();
      await handle.writeFile(content, { encoding: "utf-8", signal });
    } finally {
      await handle.close();
    }
  }

  /** Commit reviewed bytes atomically after a final trusted authority/claim check. */
  private async writeReviewedBoundFile(
    binding: MutationPathBinding,
    content: string,
    review: ResponsibilityActionReviewExecution,
    signal: AbortSignal | undefined,
    beforeCommit: () => Promise<void>,
    afterClaim: () => Promise<void>,
  ): Promise<void> {
    const bytes = Buffer.from(content, "utf8");
    if (bytes.toString("utf8") !== content || bytes.length !== review.contentBytes)
      throw new Error("Reviewed write content is not exact UTF-8");

    const parentPath = binding.targetRealPath
      ? path.dirname(binding.targetRealPath)
      : await fs.realpath(path.dirname(binding.path));
    const targetForCommit =
      binding.targetRealPath || path.join(parentPath, path.basename(binding.path));
    const tempPath = path.join(
      parentPath,
      `.${path.basename(targetForCommit)}.cowork-review-${randomUUID()}.tmp`,
    );
    const noFollow = (fsSync.constants as Any).O_NOFOLLOW;
    const flags =
      fsSync.constants.O_RDWR |
      fsSync.constants.O_CREAT |
      fsSync.constants.O_EXCL |
      (typeof noFollow === "number" ? noFollow : 0);
    let claimAttempted = false;
    let committed = false;
    let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
    try {
      if (signal?.aborted) throw new Error("File write cancelled before effect");
      // The staged proposal stays private until the final authority gate.
      handle = await fs.open(tempPath, flags, 0o600);
      await handle.writeFile(bytes, { signal });
      await handle.sync();

      await this.revalidateMutationPath(binding, "reviewed write commit", true);
      if (signal?.aborted) throw new Error("File write cancelled before effect");
      claimAttempted = true;
      await beforeCommit();
      if (signal?.aborted) throw new Error("File write cancelled before effect");

      // The approval/claim unit is asynchronous. Recheck the target, current base and
      // authority after it returns, then verify the staged inode and exact bytes.
      await this.revalidateMutationPath(binding, "after reviewed approval claim", true);
      await afterClaim();
      await this.revalidateMutationPath(binding, "reviewed write commit", true);
      await afterClaim();
      // Do every asynchronous authority check before the final synchronous digest and
      // path checks. Node has no portable filesystem compare-and-replace primitive, so
      // this bounded critical section narrows (but cannot eliminate) races from another
      // process changing the directory after verification.
      const targetMode = binding.targetIdentity
        ? binding.targetIdentity.mode & 0o777
        : 0o666 & ~process.umask();
      // Keep proposed bytes private (0600) throughout asynchronous guards. The final
      // permission change is synchronous and immediately followed by verification/commit.
      fsSync.fchmodSync(handle.fd, targetMode);
      this.assertReviewedCommitPathCurrentSync(binding, targetForCommit);
      this.assertReviewedBaseCurrentSync(binding, targetForCommit, review.baseRevision);
      this.assertReviewedStagedBytesCurrentSync(handle.fd, tempPath, bytes, review);
      if (binding.targetIdentity) {
        // Replacement is atomic; no existing bytes are truncated before the final gate.
        fsSync.renameSync(tempPath, targetForCommit);
      } else {
        // link() gives the new-file case exclusive creation semantics at commit.
        fsSync.linkSync(tempPath, targetForCommit);
      }
      committed = true;

      const finalized = await this.daemon.finishResponsibilityActionApproval(
        this.toResponsibilityActionReviewClaim(review),
        "committed",
      );
      if (!finalized)
        throw new Error(
          "The reviewed write completed, but its durable receipt could not be finalized. Inspect the target before retrying.",
        );
    } catch (error) {
      if (claimAttempted && !committed) {
        await this.daemon.finishResponsibilityActionApproval(
          this.toResponsibilityActionReviewClaim(review),
          "uncertain",
        );
      } else if (committed) {
        await this.daemon.finishResponsibilityActionApproval(
          this.toResponsibilityActionReviewClaim(review),
          "uncertain",
        );
      }
      throw error;
    } finally {
      try {
        await handle?.close();
      } catch {
        // The descriptor is no longer needed after commit or failure.
      }
      try {
        await fs.unlink(tempPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          console.warn("Failed to remove temporary reviewed-write file", error);
        }
      }
    }
  }

  private assertReviewedCommitPathCurrentSync(
    binding: MutationPathBinding,
    targetForCommit: string,
  ): void {
    const currentParent = fsSync.realpathSync.native(path.dirname(binding.path));
    if (binding.parentRealPath && !isAccessPathWithin(binding.parentRealPath, currentParent))
      throw new Error("File parent changed during reviewed write commit");
    if (path.dirname(targetForCommit) !== currentParent)
      throw new Error("File parent changed during reviewed write commit");

    if (binding.targetIdentity) {
      const currentRealPath = fsSync.realpathSync.native(binding.path);
      if (currentRealPath !== binding.targetRealPath || currentRealPath !== targetForCommit)
        throw new Error("File target changed during reviewed write commit");
      const currentTarget = fsSync.lstatSync(binding.path);
      if (
        currentTarget.isSymbolicLink() ||
        !currentTarget.isFile() ||
        !this.hasSameFilesystemIdentity(binding.targetIdentity, currentTarget)
      )
        throw new Error("File target changed during reviewed write commit");
      return;
    }

    try {
      fsSync.lstatSync(targetForCommit);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    throw new Error("File target appeared during reviewed write commit");
  }

  private assertReviewedBaseCurrentSync(
    binding: MutationPathBinding,
    targetForCommit: string,
    baseRevision: ResponsibilityActionReviewExecution["baseRevision"],
  ): void {
    if (baseRevision.path !== targetForCommit)
      throw new Error("Reviewed write base path changed before commit");
    if (baseRevision.status === "missing") {
      try {
        fsSync.lstatSync(targetForCommit);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      throw new Error("Reviewed write base changed before commit");
    }
    if (
      !Number.isSafeInteger(baseRevision.size) ||
      (baseRevision.size as number) < 0 ||
      (baseRevision.size as number) > 4 * 1024 * 1024 ||
      typeof baseRevision.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(baseRevision.sha256)
    )
      throw new Error("Reviewed write base receipt is invalid");

    const noFollow = (fsSync.constants as Any).O_NOFOLLOW;
    const fd = fsSync.openSync(
      targetForCommit,
      fsSync.constants.O_RDONLY | (typeof noFollow === "number" ? noFollow : 0),
    );
    try {
      const before = fsSync.fstatSync(fd);
      const pathBefore = fsSync.lstatSync(targetForCommit);
      if (
        !before.isFile() ||
        pathBefore.isSymbolicLink() ||
        !pathBefore.isFile() ||
        !this.hasSameFilesystemIdentity(binding.targetIdentity, before) ||
        !this.hasSameFilesystemIdentity(before, pathBefore) ||
        before.size !== baseRevision.size
      )
        throw new Error("Reviewed write base changed before commit");

      const digest = createHash("sha256");
      const buffer = Buffer.allocUnsafe(64 * 1024);
      let readBytes = 0;
      while (true) {
        const bytesRead = fsSync.readSync(fd, buffer, 0, buffer.length, readBytes);
        if (bytesRead === 0) break;
        readBytes += bytesRead;
        if (readBytes > 4 * 1024 * 1024)
          throw new Error("Reviewed write base exceeds the 4 MiB revision limit");
        digest.update(buffer.subarray(0, bytesRead));
      }
      const after = fsSync.fstatSync(fd);
      const pathAfter = fsSync.lstatSync(targetForCommit);
      if (
        readBytes !== baseRevision.size ||
        digest.digest("hex") !== baseRevision.sha256 ||
        !this.hasSameFilesystemIdentity(before, after) ||
        !this.hasSameFilesystemIdentity(after, pathAfter) ||
        pathAfter.isSymbolicLink()
      )
        throw new Error("Reviewed write base changed before commit");
    } finally {
      fsSync.closeSync(fd);
    }
  }

  private assertReviewedStagedBytesCurrentSync(
    fd: number,
    tempPath: string,
    expectedBytes: Buffer,
    review: ResponsibilityActionReviewExecution,
  ): void {
    const before = fsSync.fstatSync(fd);
    const pathBefore = fsSync.lstatSync(tempPath);
    if (
      !before.isFile() ||
      pathBefore.isSymbolicLink() ||
      !pathBefore.isFile() ||
      !this.hasSameFilesystemIdentity(before, pathBefore) ||
      before.size !== expectedBytes.length
    )
      throw new Error("The staged reviewed write changed before commit");
    const stagedBytes = Buffer.alloc(expectedBytes.length);
    let offset = 0;
    while (offset < stagedBytes.length) {
      const bytesRead = fsSync.readSync(
        fd,
        stagedBytes,
        offset,
        stagedBytes.length - offset,
        offset,
      );
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const after = fsSync.fstatSync(fd);
    const pathAfter = fsSync.lstatSync(tempPath);
    if (
      offset !== expectedBytes.length ||
      !stagedBytes.equals(expectedBytes) ||
      createHash("sha256").update(stagedBytes).digest("hex") !== review.contentSha256 ||
      !this.hasSameFilesystemIdentity(before, after) ||
      !this.hasSameFilesystemIdentity(after, pathAfter) ||
      pathAfter.isSymbolicLink()
    )
      throw new Error("The staged reviewed write does not match the approved bytes");
  }

  private toResponsibilityActionReviewClaim(
    review: ResponsibilityActionReviewExecution,
  ): import("../../automation/responsibility-task-policy").ResponsibilityActionReviewClaimInput {
    return {
      taskId: this.taskId,
      workspaceId: this.workspace.id,
      workspacePath: this.workspace.path,
      ...review,
    };
  }

  private async copyBoundFile(
    source: MutationPathBinding,
    destination: MutationPathBinding,
  ): Promise<void> {
    const noFollow = (fsSync.constants as Any).O_NOFOLLOW;
    const sourcePath = source.targetRealPath || source.path;
    const destinationPath = destination.targetRealPath || destination.path;
    const noFollowFlag = typeof noFollow === "number" ? noFollow : 0;
    const sourceHandle = await fs.open(sourcePath, fsSync.constants.O_RDONLY | noFollowFlag);
    let destinationHandle: Awaited<ReturnType<typeof fs.open>> | undefined;
    try {
      const sourceStats = await sourceHandle.stat();
      if (
        source.targetIdentity &&
        !this.hasSameFilesystemIdentity(source.targetIdentity, sourceStats)
      ) {
        throw new Error("Source file changed before copying");
      }
      const destinationFlags =
        fsSync.constants.O_WRONLY |
        (destination.targetRealPath ? 0 : fsSync.constants.O_CREAT | fsSync.constants.O_EXCL) |
        noFollowFlag;
      destinationHandle = await fs.open(destinationPath, destinationFlags, 0o666);
      if (
        destination.targetIdentity &&
        !this.hasSameFilesystemIdentity(destination.targetIdentity, await destinationHandle.stat())
      ) {
        throw new Error("Destination file changed before copying");
      }
      await destinationHandle.truncate(0);
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      while (true) {
        const { bytesRead } = await sourceHandle.read(buffer, 0, buffer.length, null);
        if (bytesRead === 0) break;
        await destinationHandle.write(buffer, 0, bytesRead, null);
      }
      await destinationHandle.chmod(sourceStats.mode & 0o666);
    } finally {
      await destinationHandle?.close();
      await sourceHandle.close();
    }
  }

  /**
   * Read a plain-text file for local processing (does not append truncation markers).
   *
   * Intended for internal tools that do NOT return the raw content back to the LLM,
   * allowing a higher size ceiling than `read_file` without blowing up the context.
   */
  async readTextFileRaw(
    relativePath: string,
    options?: { maxBytes?: number },
  ): Promise<{ content: string; size: number; truncated: boolean }> {
    if (!relativePath || typeof relativePath !== "string") {
      throw new Error("Invalid path: path must be a non-empty string");
    }

    const maxBytes =
      typeof options?.maxBytes === "number" && Number.isFinite(options.maxBytes)
        ? Math.max(1, Math.min(10_000_000, options.maxBytes))
        : 1_000_000;

    const binaryExtensions = [
      ".docx",
      ".xlsx",
      ".pptx",
      ".ppt",
      ".pdf",
      ".zip",
      ".png",
      ".jpg",
      ".jpeg",
      ".gif",
      ".mp3",
      ".mp4",
      ".exe",
      ".dmg",
    ];

    this.checkPermission("read");
    let fullPath = this.resolvePath(relativePath, "read");
    let ext = path.extname(fullPath).toLowerCase();

    if (binaryExtensions.includes(ext)) {
      throw new Error(
        `readTextFileRaw does not support binary file type "${ext}". Use read_file instead.`,
      );
    }

    try {
      await this.enforceProjectAccess(fullPath);
      let stats: { size: number; isFile?: () => boolean };
      try {
        stats = await fs.stat(fullPath);
      } catch (error) {
        if (this.isNotFoundError(error) && !path.isAbsolute(relativePath)) {
          const fallbackPath = await this.resolveCaseInsensitivePath(relativePath);
          if (fallbackPath && fallbackPath !== fullPath) {
            fullPath = fallbackPath;
            ext = path.extname(fullPath).toLowerCase();
            if (binaryExtensions.includes(ext)) {
              throw new Error(
                `readTextFileRaw does not support binary file type "${ext}". Use read_file instead.`,
              );
            }
            await this.enforceProjectAccess(fullPath);
            stats = await fs.stat(fullPath);
          } else {
            throw error;
          }
        } else {
          throw error;
        }
      }
      await this.enforceSymlinkSafeAccess(fullPath, "read");

      if (!stats?.isFile?.()) {
        throw new Error("Path is not a file");
      }

      if (stats.size <= maxBytes) {
        const content = await fs.readFile(fullPath, "utf8");
        return { content, size: stats.size, truncated: false };
      }

      const fileHandle = await fs.open(fullPath, "r");
      try {
        const buffer = Buffer.alloc(maxBytes);
        const readRes = await fileHandle.read(buffer, 0, maxBytes, 0);
        const content = buffer.toString("utf8", 0, readRes.bytesRead);
        return { content, size: stats.size, truncated: true };
      } finally {
        await fileHandle.close();
      }
    } catch (error) {
      throw new Error(`Failed to read file: ${(error as Error).message}`, { cause: error });
    }
  }

  /**
   * Read file contents (with size limit to prevent context overflow)
   * Supports plain text, DOCX, PDF, and PPTX files
   */
  async readFile(
    relativePath: string,
    options?: { startChar?: number; maxChars?: number },
  ): Promise<{
    content: string;
    size: number;
    truncated?: boolean;
    format?: string;
    path: string;
    window?: ReadWindow;
    nextStartChar?: number;
    provenance?: SensitiveSourceRef;
  }> {
    // Validate input
    if (!relativePath || typeof relativePath !== "string") {
      throw new Error("Invalid path: path must be a non-empty string");
    }
    const readWindow = this.normalizeReadWindowOptions(options);
    const documentReadWindow = this.normalizeReadWindowOptions(
      options,
      DEFAULT_DOCUMENT_READ_WINDOW_CHARS,
    );
    const continuation = (window: ReadWindow) =>
      window.end < window.total ? { nextStartChar: window.end } : {};

    this.checkPermission("read");
    const normalizedPathInput = this.expandHomeShortcutPath(relativePath);
    if (normalizedPathInput !== relativePath) {
      this.daemon.logEvent(this.taskId, "home_path_expanded", {
        tool: "read_file",
        attemptedPath: relativePath,
        normalizedPath: normalizedPathInput,
        source: "file_tools_read_preflight",
      });
    }
    let fullPath = this.resolvePath(normalizedPathInput, "read");
    let ext = path.extname(fullPath).toLowerCase();

    try {
      await this.enforceProjectAccess(fullPath);
      let stats: { size: number };
      try {
        stats = await fs.stat(fullPath);
      } catch (error) {
        if (!this.isNotFoundError(error)) {
          throw error;
        }

        const fallbackPath = path.isAbsolute(normalizedPathInput)
          ? await this.resolveStaleAbsoluteReadPath(normalizedPathInput, fullPath)
          : await this.resolveCaseInsensitivePath(normalizedPathInput);
        if (!fallbackPath || fallbackPath === fullPath) {
          throw error;
        }

        fullPath = fallbackPath;
        ext = path.extname(fullPath).toLowerCase();
        await this.enforceProjectAccess(fullPath);
        stats = await fs.stat(fullPath);
      }
      await this.enforceSymlinkSafeAccess(fullPath, "read");
      let canonicalPath = fullPath;
      try {
        canonicalPath = await fs.realpath(fullPath);
      } catch {
        // Keep resolved path when realpath is unavailable.
      }
      await this.assertResponsibilityPolicy("read_file", canonicalPath);
      let canonicalWorkspacePath = this.workspace.path;
      try {
        canonicalWorkspacePath = await fs.realpath(this.workspace.path);
      } catch {
        // Keep configured workspace path when realpath is unavailable.
      }
      const toWorkspaceRelative = (base: string, target: string): string | null => {
        const rel = path.relative(base, target);
        if (!relativePathEscapes(rel)) {
          return rel.replace(/\\/g, "/");
        }
        return null;
      };
      const outputPath = (() => {
        const rel =
          toWorkspaceRelative(this.workspace.path, canonicalPath) ||
          toWorkspaceRelative(canonicalWorkspacePath, canonicalPath) ||
          toWorkspaceRelative(this.workspace.path, fullPath);
        if (rel) return rel;
        return canonicalPath;
      })();
      const provenance = this.buildReadProvenance(canonicalPath);

      // Handle DOCX files
      if (ext === ".docx") {
        const out = await this.readDocxFile(fullPath, stats.size, documentReadWindow);
        return {
          ...out,
          content: this.applyReadProvenance(out.content, provenance),
          path: outputPath,
          ...continuation(out.window),
          provenance,
        };
      }

      // Handle PDF files
      if (ext === ".pdf") {
        const out = await this.readPdfFile(fullPath, stats.size, documentReadWindow);
        return {
          ...out,
          content: this.applyReadProvenance(out.content, provenance),
          path: outputPath,
          ...continuation(out.window),
          provenance,
        };
      }

      // Handle PPTX files
      if (ext === ".pptx") {
        const out = await this.readPptxFile(fullPath, stats.size, documentReadWindow);
        return {
          ...out,
          content: this.applyReadProvenance(out.content, provenance),
          path: outputPath,
          ...continuation(out.window),
          provenance,
        };
      }

      // Legacy PPT files
      if (ext === ".ppt") {
        throw new Error("Legacy .ppt files are not supported. Please upload as .pptx.");
      }

      // Handle plain text files using an explicit read window.
      const start = Math.min(readWindow.startChar, Math.max(0, stats.size));
      const bytesRemaining = Math.max(0, stats.size - start);
      const bytesToRead = Math.min(readWindow.maxChars, bytesRemaining);

      const fileHandle = await fs.open(fullPath, "r");
      let content = "";
      let deliveredBytes = 0;
      try {
        // Binary bytes decoded as text tell the model nothing and fill its context.
        const head = Buffer.alloc(Math.min(BINARY_CHECK_BYTES, stats.size));
        const { bytesRead } = await fileHandle.read(head, 0, head.length, 0);
        if (looksBinary(head.subarray(0, bytesRead))) {
          throw new Error(
            `"${path.basename(fullPath)}" is a binary file (${stats.size} bytes), not text, so read_file cannot show it. ` +
              (IMAGE_FILE_EXTENSION_REGEX.test(fullPath)
                ? "Use analyze_image if you have it, or a command-line program that can decode images. "
                : "Use a tool made for this kind of file if you have one, or a command-line program that can decode it. ") +
              "If neither can open it, say so instead of guessing what it contains.",
          );
        }
        if (bytesToRead > 0) {
          const buffer = Buffer.alloc(bytesToRead);
          const readRes = await fileHandle.read(buffer, 0, bytesToRead, start);
          deliveredBytes = readRes.bytesRead;
          // Keep a partial window on a character boundary so paging never splits one.
          if (start + deliveredBytes < stats.size) {
            deliveredBytes = utf8CompleteLength(buffer, deliveredBytes);
          }
          content = buffer.toString("utf-8", 0, deliveredBytes);
        }
      } finally {
        await fileHandle.close();
      }

      const end = start + deliveredBytes;
      const truncated = start > 0 || end < stats.size;
      if (truncated) {
        content += `\n\n[... File window ${start}-${end} of ${stats.size} bytes ...]`;
      }
      content = this.applyReadProvenance(content, provenance);
      const window = { start, end, total: stats.size };

      return {
        content,
        size: stats.size,
        truncated,
        path: outputPath,
        window,
        ...continuation(window),
        provenance,
      };
    } catch (error) {
      throw new Error(`Failed to read file: ${(error as Error).message}`, { cause: error });
    }
  }

  private isNotFoundError(error: unknown): boolean {
    const code = (error as { code?: string })?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return true;
    const message = String((error as Error)?.message || "");
    return /no such file/i.test(message) || /not found/i.test(message);
  }

  /**
   * Try resolving a path case-insensitively within the workspace.
   * Only applies to workspace-relative paths without traversal.
   */
  private async resolveCaseInsensitivePath(relativePath: string): Promise<string | null> {
    const normalized = path.normalize(relativePath);
    if (path.isAbsolute(normalized)) return null;

    const parts = normalized.split(path.sep).filter(Boolean);
    if (parts.some((part) => part === "..")) return null;

    let current = this.workspace.path;
    for (let i = 0; i < parts.length; i++) {
      const segment = parts[i];
      const lower = segment.toLowerCase();
      let entries: Array<{ name: string; isDirectory: () => boolean }>;
      try {
        entries = await fs.readdir(current, { withFileTypes: true });
      } catch {
        return null;
      }

      if (entries.length > MAX_DIR_ENTRIES * 5) {
        return null;
      }

      const match = entries.find((entry) => entry.name.toLowerCase() === lower);
      if (!match) return null;

      const nextPath = path.join(current, match.name);
      const isLast = i === parts.length - 1;
      if (!isLast && !match.isDirectory()) {
        return null;
      }
      current = nextPath;
    }

    return current;
  }

  private async pathLooksLikeReadableFile(candidatePath: string): Promise<boolean> {
    try {
      const stats = await fs.stat(candidatePath);
      return stats.isFile();
    } catch {
      return false;
    }
  }

  private async resolveStaleAbsoluteReadPath(
    absolutePath: string,
    currentResolvedPath: string,
  ): Promise<string | null> {
    if (!path.isAbsolute(absolutePath)) return null;

    const normalizedWorkspace = path.resolve(this.workspace.path);
    for (const candidate of this.getWorkspaceReadRecoveryCandidates(
      absolutePath,
      normalizedWorkspace,
    )) {
      if (!(await this.pathLooksLikeReadableFile(candidate))) continue;
      this.daemon.logEvent(this.taskId, "log", {
        message: `Recovered stale absolute read path to workspace: ${absolutePath} -> ${candidate}`,
        originalPath: absolutePath,
        resolvedPath: currentResolvedPath,
        recoveredPath: candidate,
      });
      return candidate;
    }

    return null;
  }

  private normalizeReadWindowOptions(
    options?: {
      startChar?: number;
      maxChars?: number;
    },
    defaultMaxChars: number = DEFAULT_READ_WINDOW_CHARS,
  ): ReadWindowOptions {
    const startCandidate = Number(options?.startChar);
    const maxCharsCandidate = Number(options?.maxChars);

    const startChar =
      Number.isFinite(startCandidate) && startCandidate >= 0 ? Math.floor(startCandidate) : 0;
    const maxChars = Number.isFinite(maxCharsCandidate)
      ? Math.floor(maxCharsCandidate)
      : defaultMaxChars;

    return {
      startChar,
      maxChars: Math.min(MAX_READ_WINDOW_CHARS, Math.max(1, maxChars)),
    };
  }

  private sliceContentWindow(
    content: string,
    readWindow: ReadWindowOptions,
  ): {
    content: string;
    truncated: boolean;
    window: ReadWindow;
  } {
    const total = content.length;
    const start = Math.min(readWindow.startChar, total);
    const end = Math.min(total, start + readWindow.maxChars);
    const truncated = start > 0 || end < total;

    return {
      content: content.slice(start, end),
      truncated,
      window: { start, end, total },
    };
  }

  /**
   * Read DOCX file and extract text content
   */
  private async readDocxFile(
    fullPath: string,
    size: number,
    readWindow: ReadWindowOptions,
  ): Promise<{
    content: string;
    size: number;
    truncated?: boolean;
    format: string;
    window: ReadWindow;
  }> {
    try {
      // mammoth loads on first DOCX read rather than at app start.
      const mammoth = (await import("mammoth")).default;
      const result = await mammoth.extractRawText({
        buffer: await readDocumentArchiveBuffer(fullPath),
      });
      const sliced = this.sliceContentWindow(result.value || "", readWindow);
      let content = sliced.content;

      if (sliced.truncated) {
        content += `\n\n[... Content window ${sliced.window.start}-${sliced.window.end} of ${sliced.window.total} chars ...]`;
      }

      // Add any warnings from mammoth
      if (result.messages && result.messages.length > 0) {
        const warnings = result.messages.map((m) => m.message).join("\n");
        content = `[Document warnings: ${warnings}]\n\n${content}`;
      }

      return {
        content,
        size,
        truncated: sliced.truncated,
        format: "docx",
        window: sliced.window,
      };
    } catch (error) {
      throw new Error(`Failed to read DOCX file: ${(error as Error).message}`);
    }
  }

  /**
   * Read PDF file and extract text content
   */
  private async readPdfFile(
    fullPath: string,
    size: number,
    readWindow: ReadWindowOptions,
  ): Promise<{
    content: string;
    size: number;
    truncated?: boolean;
    format: string;
    window: ReadWindow;
    pdf_extraction: {
      status: "complete" | "recovered" | "ocr" | "preview" | "empty";
      mode: string;
      used_fallback: boolean;
      preview_limited: boolean;
      note: string;
      page_count: number;
    };
  }> {
    try {
      const extractedPdf = await extractPdfText(fullPath, {
        includeOcr: true,
      });

      let extracted = extractedPdf.text;

      // Add metadata header
      const metadata: string[] = [];
      if (extractedPdf.pageCount) metadata.push(`Pages: ${extractedPdf.pageCount}`);
      if (extractedPdf.extractionNote) metadata.push(`Extraction: ${extractedPdf.extractionNote}`);

      if (metadata.length > 0) {
        extracted = `[PDF Metadata: ${metadata.join(" | ")}]\n\n${extracted}`;
      }

      const sliced = this.sliceContentWindow(extracted, readWindow);
      let content = sliced.content;
      if (sliced.truncated) {
        content += `\n\n[... Content window ${sliced.window.start}-${sliced.window.end} of ${sliced.window.total} chars ...]`;
      }

      return {
        content,
        size,
        truncated: sliced.truncated,
        format: "pdf",
        window: sliced.window,
        pdf_extraction: {
          status: extractedPdf.extractionStatus,
          mode: extractedPdf.extractionMode,
          used_fallback: extractedPdf.usedFallback,
          preview_limited: extractedPdf.previewLimited,
          note: extractedPdf.extractionNote,
          page_count: extractedPdf.pageCount,
        },
      };
    } catch (error) {
      throw new Error(`Failed to read PDF file: ${(error as Error).message}`);
    }
  }

  /**
   * Read PPTX file and extract slide text content
   */
  private async readPptxFile(
    fullPath: string,
    size: number,
    readWindow: ReadWindowOptions,
  ): Promise<{
    content: string;
    size: number;
    truncated?: boolean;
    format: string;
    window: ReadWindow;
  }> {
    try {
      const extractionLimit = Math.min(
        MAX_READ_WINDOW_CHARS,
        Math.max(readWindow.startChar + readWindow.maxChars + 1024, PPTX_MIN_EXTRACTION_CHARS),
      );
      const extracted = await extractPptxContentFromFile(fullPath, {
        outputCharLimit: extractionLimit,
        maxFileSizeBytes: 50 * 1024 * 1024,
      });
      const sourceTruncated = extracted.includes("[... Content truncated.");
      const sliced = this.sliceContentWindow(extracted, readWindow);
      let content = sliced.content;
      const truncated = sourceTruncated || sliced.truncated;

      if (truncated) {
        content += `\n\n[... Content window ${sliced.window.start}-${sliced.window.end} of at least ${sliced.window.total} chars ...]`;
      }

      return {
        content,
        size,
        truncated,
        format: "pptx",
        window: sliced.window,
      };
    } catch (error) {
      throw new Error(`Failed to read PPTX file: ${(error as Error).message}`);
    }
  }

  /**
   * Write file contents
   */
  async writeFile(
    relativePath: string,
    content: string,
    options: WriteFileOptions = {},
  ): Promise<{ success: boolean; path: string; note?: string }> {
    // Validate inputs before proceeding
    if (!relativePath || typeof relativePath !== "string") {
      throw new Error("Invalid path: path must be a non-empty string");
    }

    // Check for binary file extensions that shouldn't be written with write_file
    const ext = path.extname(relativePath).toLowerCase();
    const binaryExtensions = [
      ".docx",
      ".xlsx",
      ".pptx",
      ".ppt",
      ".pdf",
      ".zip",
      ".png",
      ".jpg",
      ".jpeg",
      ".gif",
      ".mp3",
      ".mp4",
      ".exe",
      ".dmg",
    ];
    if (binaryExtensions.includes(ext)) {
      const suggestions: Record<string, string> = {
        ".docx": 'Use "create_document" or "edit_document" tool instead',
        ".xlsx": 'Use "create_spreadsheet" tool instead',
        ".pptx": 'Use "create_presentation" tool instead',
        ".pdf": 'Use "create_document" with format="pdf" instead',
      };
      const suggestion = suggestions[ext] || "Use the appropriate skill tool for binary files";
      throw new Error(
        `Cannot use write_file for binary file type "${ext}". ` +
          `The write_file tool is for text files only. ${suggestion}.`,
      );
    }

    if (content === undefined || content === null) {
      throw new Error("Invalid content: content parameter is required but was not provided");
    }
    if (typeof content !== "string") {
      throw new Error(`Invalid content: expected string but received ${typeof content}`);
    }

    const fingerprint = (workspace: Workspace) =>
      JSON.stringify({
        id: workspace.id,
        path: workspace.path,
        permissions: workspace.permissions,
      });
    const admittedScope = fingerprint(this.workspace);
    let reviewedExecution: ResponsibilityActionReviewExecution | null = null;
    const beforeEffect = async (resolvedPath: string, consumeReviewedAction = false) => {
      const checkScope = () => {
        const effective =
          typeof this.daemon.getEffectiveWorkspaceForTask === "function"
            ? this.daemon.getEffectiveWorkspaceForTask(this.taskId)
            : this.workspace;
        if (
          !effective ||
          fingerprint(effective) !== admittedScope ||
          fingerprint(this.workspace) !== admittedScope
        )
          throw new Error("File authority changed after write admission; request approval again.");
        this.checkPermission("write");
        if (options.signal?.aborted) throw new Error("File write cancelled before effect");
      };
      checkScope();
      if (reviewedExecution) {
        const canonicalPath = getWorkspaceRelativePosixPath(this.workspace.path, resolvedPath);
        if (canonicalPath !== reviewedExecution.canonicalPath)
          throw new Error("Reviewed write target changed; request approval again.");
        if (typeof this.daemon.getDatabase !== "function")
          throw new Error("Responsibility review storage is unavailable");
        const currentRun = await getResponsibilityActionReviewContext(
          this.daemon.getDatabase(),
          this.taskId,
          this.workspace.id,
          this.workspace.path,
          reviewedExecution.canonicalPath,
        );
        if (
          !currentRun ||
          currentRun.id !== reviewedExecution.responsibilityRun.id ||
          currentRun.revision !== reviewedExecution.responsibilityRun.revision ||
          currentRun.controlVersion !== reviewedExecution.responsibilityRun.controlVersion ||
          currentRun.workspaceId !== reviewedExecution.responsibilityRun.workspaceId ||
          currentRun.agentRoleId !== reviewedExecution.responsibilityRun.agentRoleId
        )
          throw new Error("Responsibility review binding changed; request approval again.");
        const valid = await this.daemon.validateResponsibilityActionApproval(
          this.toResponsibilityActionReviewClaim(reviewedExecution),
          consumeReviewedAction,
        );
        if (!valid)
          throw new Error(
            "The reviewed write approval is no longer valid or has already been used.",
          );
      } else {
        await this.assertResponsibilityPolicy("write_file", resolvedPath);
      }
      checkScope();
    };

    const redirected = await this.runWriteFilePhase(
      "resolve managed output path",
      relativePath,
      options,
      () => this.maybeRedirectAutomatedOutputPath(relativePath, true),
    );
    const requestedPath = redirected.requestedPath;
    if (isCoWorkPrivateGeneratedPath(requestedPath)) {
      this.ensurePrivatePathsExcluded();
    }

    this.checkPermission("write");
    const resolvedPath = await this.resolvePathWithExternalApproval(requestedPath, "write", "file");
    const fullPath = resolvedPath.path;
    await this.runWriteFilePhase("enforce project access", requestedPath, options, () =>
      this.enforceProjectAccess(fullPath),
    );
    await this.runWriteFilePhase("enforce symlink safe access", requestedPath, options, () =>
      this.enforceSymlinkSafeAccess(fullPath, "write", resolvedPath.externalApprovalGranted),
    );
    await this.runWriteFilePhase("enforce package manifest safety", requestedPath, options, () =>
      this.enforceRootPackageFileSafety(fullPath, content),
    );
    const mutationPath = await this.runWriteFilePhase(
      "bind mutation target",
      requestedPath,
      options,
      () => this.bindMutationPath(resolvedPath, "write"),
    );

    // Do this before creating a missing target, and again before truncation.
    const recheck = refinementGuard(this.taskId, mutationPath.path);
    if (recheck) await recheck();

    // Check file size against guardrail limits
    const contentSizeBytes = Buffer.byteLength(content, "utf-8");
    const sizeCheck = GuardrailManager.isFileSizeExceeded(contentSizeBytes);
    if (sizeCheck.exceeded) {
      throw new Error(
        `File size limit exceeded: ${sizeCheck.sizeMB.toFixed(2)}MB exceeds limit of ${sizeCheck.limitMB}MB.\n` +
          `You can adjust this limit in Settings > Guardrails.`,
      );
    }

    const canonicalPath = getWorkspaceRelativePosixPath(this.workspace.path, mutationPath.path);
    if (canonicalPath && typeof this.daemon.getDatabase === "function") {
      const responsibilityRun = await getResponsibilityActionReviewContext(
        this.daemon.getDatabase(),
        this.taskId,
        this.workspace.id,
        this.workspace.path,
        canonicalPath,
      );
      if (responsibilityRun) {
        const proposedBytes = Buffer.from(content, "utf8");
        if (proposedBytes.toString("utf8") !== content)
          throw new Error("Reviewed writes require exact UTF-8 content.");
        if (proposedBytes.length > 256_000)
          throw new Error("Reviewed write exceeds the 256,000-byte review limit.");
        // Tell the reviewer whether this file is one the responsibility was granted.
        const targetGrant = await getResponsibilityReviewTargetGrant(
          this.daemon.getDatabase(),
          this.taskId,
          canonicalPath,
        ).catch(() => null);
        const reviewPayload: ResponsibilityActionReviewPayload = {
          version: 1,
          operation: { connectorId: "workspace_files", method: "write_file" },
          canonicalPath,
          content,
          contentSha256: createHash("sha256").update(proposedBytes).digest("hex"),
          contentBytes: proposedBytes.length,
          responsibilityRun,
          ...(targetGrant ? { targetGrant } : {}),
        };
        if (typeof this.daemon.requestResponsibilityActionApproval !== "function")
          throw new Error("Exact reviewed write approval is unavailable.");
        await options.approvalBarrier?.hold();
        const approval = await this.daemon.requestResponsibilityActionApproval(
          this.taskId,
          reviewPayload,
          options.signal,
        );
        if (!approval)
          throw new Error("The proposed write was not approved for this exact operation.");
        // Before the first effect below, so an interruption from here on counts as uncertain.
        await options.approvalBarrier?.release();
        reviewedExecution = {
          approvalId: approval.approvalId,
          requestRevisionHash: approval.requestRevisionHash,
          executionId: randomUUID(),
          canonicalPath,
          baseRevision: approval.baseRevision,
          contentSha256: reviewPayload.contentSha256,
          contentBytes: reviewPayload.contentBytes,
          responsibilityRun,
          runtime: getAutomationRuntime()?.snapshot().runtime ?? "node",
        };
      }
    }

    // A reviewed write was approved by a person who saw exactly what it replaces.
    if (options.protectExisting && !reviewedExecution)
      await this.assertKeepsExistingFile(mutationPath.path, requestedPath, content);

    try {
      await this.daemon.captureTaskMutationBaseline?.(this.taskId, mutationPath.path);
      await this.revalidateMutationPath(mutationPath, "mutation baseline");
      await beforeEffect(mutationPath.path);
      // Ensure directory exists
      await this.runWriteFilePhase("create parent directory", requestedPath, options, () =>
        fs.mkdir(path.dirname(mutationPath.path), { recursive: true }),
      );
      await this.revalidateMutationPath(mutationPath, "parent directory creation", true);

      // Read what is being replaced so the timeline can say "created" vs "edited" and show
      // line counts. Best effort: a missing, oversized or unreadable file just skips the stats.
      let existed = false;
      let previousSize = 0;
      let previousContent: string | null = null;
      try {
        const previousStat = await fs.stat(mutationPath.path);
        existed = previousStat.isFile();
        if (existed) previousSize = previousStat.size;
        if (existed && previousStat.size <= WRITE_FILE_LINE_STATS_MAX_BYTES) {
          previousContent = await fs.readFile(mutationPath.path, "utf-8");
        }
      } catch {
        // No previous file: this write creates it.
      }
      // Compare and undo against the actual bytes present before this write.
      const watchedPath = mutationPath.targetRealPath || mutationPath.path;
      const changeWatch = await watchFileChanges(this.taskId, [watchedPath]);
      await beforeEffect(mutationPath.path);
      // Write file
      try {
        if (reviewedExecution) {
          await this.runWriteFilePhase(
            "write reviewed file contents",
            requestedPath,
            options,
            (signal) =>
              this.writeReviewedBoundFile(
                mutationPath,
                content,
                reviewedExecution!,
                signal,
                () => beforeEffect(mutationPath.path, true),
                () => beforeEffect(mutationPath.path, true),
              ),
          );
          // The approved bytes become a WorkSession revision, so result cards can recheck the
          // current file against what was reviewed. Best effort: the write already committed.
          try {
            this.daemon.getWorkSessionContractService?.().recordReviewedOutput(this.taskId, {
              path: mutationPath.path,
              sha256: reviewedExecution.contentSha256,
              size: Buffer.byteLength(content, "utf8"),
              approvalId: reviewedExecution.approvalId,
            });
          } catch {
            // The committed claim remains the authoritative record of the effect.
          }
        } else {
          await this.runWriteFilePhase("write file contents", requestedPath, options, (signal) =>
            this.writeBoundFile(mutationPath, content, signal, () =>
              beforeEffect(mutationPath.path),
            ),
          );
        }
      } finally {
        await changeWatch.commit();
      }

      // Build content preview (full content up to 20KB cap)
      const MAX_PREVIEW_CHARS = 20_000;
      const lines = content.split("\n");
      let preview =
        content.length > MAX_PREVIEW_CHARS ? content.slice(0, MAX_PREVIEW_CHARS) : content;
      const previewTruncated = content.length > MAX_PREVIEW_CHARS;
      const ext = path.extname(requestedPath).toLowerCase().replace(".", "");
      const reportedPath =
        getWorkspaceRelativePosixPath(this.workspace.path, mutationPath.path) || requestedPath;

      // Log artifact
      const lineStats = existed
        ? previousContent !== null
          ? countLineChanges(previousContent, content)
          : null
        : countLineChanges("", content);
      this.daemon.logEvent(this.taskId, "file_created", {
        path: reportedPath,
        sha256: createHash("sha256").update(content, "utf8").digest("hex"),
        size: content.length,
        lineCount: lines.length,
        contentPreview: preview,
        previewTruncated,
        language: ext,
        existed,
        ...(lineStats ? { linesAdded: lineStats.added, linesRemoved: lineStats.removed } : {}),
      });

      return {
        success: true,
        path: reportedPath,
        // An empty write is allowed, so say when it cleared a file in case that was not meant.
        ...(content === "" && previousSize > 0
          ? {
              note: `The file is now empty; its previous content (${previousSize} bytes) was removed.`,
            }
          : {}),
      };
    } catch (error) {
      throw new Error(`Failed to write file: ${(error as Error).message}`);
    }
  }

  /** Throws when a write would drop most of a file that this task did not create. */
  private async assertKeepsExistingFile(
    fullPath: string,
    requestedPath: string,
    content: string,
  ): Promise<void> {
    const relative = getWorkspaceRelativePosixPath(this.workspace.path, fullPath);
    if (relative?.startsWith(".cowork/")) return;
    let previousSize = 0;
    let previousContent: string | null = null;
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) return;
      previousSize = stat.size;
      if (previousSize <= WRITE_FILE_LINE_STATS_MAX_BYTES)
        previousContent = await fs.readFile(fullPath, "utf-8");
    } catch {
      // Nothing there to lose, or nothing readable: the write itself reports what is wrong.
      return;
    }
    const loss = describeExistingFileLoss({
      path: requestedPath,
      previousContent,
      previousSize,
      content,
    });
    if (loss && !this.wasCreatedByThisTask(relative || requestedPath)) throw new Error(loss);
  }

  /** Whether this task's own record says it created the file, also after a restart. */
  private wasCreatedByThisTask(reportedPath: string): boolean {
    try {
      const events = this.daemon.getTaskEvents?.(this.taskId, { types: ["file_created"] });
      return (Array.isArray(events) ? events : []).some(
        ({ payload }) => payload?.path === reportedPath && payload?.existed !== true,
      );
    } catch {
      return false;
    }
  }

  private async runWriteFilePhase<T>(
    phase: string,
    requestedPath: string,
    options: WriteFileOptions,
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const startedAt = Date.now();
    const parentSignal = options.signal;
    if (parentSignal?.aborted) {
      throw new Error(`write_file aborted before ${phase} for ${requestedPath}`);
    }

    const phaseAbort = new AbortController();
    const timeoutMs = this.getWriteFilePhaseTimeoutMs(options.timeoutMs);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let abortListener: (() => void) | undefined;
    const guards: Array<Promise<never>> = [];

    if (timeoutMs !== undefined) {
      guards.push(
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => {
            const elapsedMs = Date.now() - startedAt;
            phaseAbort.abort();
            reject(
              new Error(
                `write_file timed out during ${phase} for ${requestedPath} after ${elapsedMs}ms`,
              ),
            );
          }, timeoutMs);
        }),
      );
    }

    if (parentSignal) {
      guards.push(
        new Promise<never>((_, reject) => {
          abortListener = () => {
            const elapsedMs = Date.now() - startedAt;
            phaseAbort.abort();
            reject(
              new Error(
                `write_file aborted during ${phase} for ${requestedPath} after ${elapsedMs}ms`,
              ),
            );
          };
          parentSignal.addEventListener("abort", abortListener, { once: true });
        }),
      );
    }

    try {
      const operationPromise = operation(phaseAbort.signal);
      const result =
        guards.length > 0
          ? await Promise.race([operationPromise, ...guards])
          : await operationPromise;
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs >= 5_000) {
        console.warn(
          `[FileTools] write_file phase "${phase}" for "${requestedPath}" took ${elapsedMs}ms`,
        );
      }
      return result;
    } finally {
      if (timeout) clearTimeout(timeout);
      if (parentSignal && abortListener) parentSignal.removeEventListener("abort", abortListener);
    }
  }

  private getWriteFilePhaseTimeoutMs(toolTimeoutMs: number | undefined): number | undefined {
    if (
      typeof toolTimeoutMs !== "number" ||
      !Number.isFinite(toolTimeoutMs) ||
      toolTimeoutMs <= 0
    ) {
      return undefined;
    }
    if (toolTimeoutMs <= 1_000) {
      return Math.max(1, Math.floor(toolTimeoutMs * 0.8));
    }
    return Math.max(1, toolTimeoutMs - 500);
  }

  private async enforceRootPackageFileSafety(fullPath: string, content: string): Promise<void> {
    const workspaceRelativePath = getWorkspaceRelativePosixPath(
      canonicalizeAccessPath(this.workspace.path),
      canonicalizeAccessPath(fullPath),
    );
    if (workspaceRelativePath === "package.json") {
      await this.enforceRootPackageJsonSafety(fullPath, content);
    } else if (workspaceRelativePath === "package-lock.json") {
      await this.enforceRootPackageLockSafety(fullPath, content);
    }
  }

  private async enforceRootPackageJsonSafety(fullPath: string, content: string): Promise<void> {
    const existing = await this.readJsonObjectIfPresent(fullPath);
    if (!existing || !this.hasCriticalPackageScripts(existing)) {
      return;
    }

    let next: Any;
    try {
      next = JSON.parse(content);
    } catch {
      throw new Error(
        "Refusing to overwrite root package.json with invalid JSON while the existing manifest contains npm scripts.",
      );
    }

    const missingFields = [
      this.isNonEmptyString(next?.name) ? null : "name",
      this.isPlainObject(next?.scripts) ? null : "scripts",
      ...(this.isNonEmptyString(existing?.scripts?.dev) &&
      !this.isNonEmptyString(next?.scripts?.dev)
        ? ["scripts.dev"]
        : []),
      ...(this.isNonEmptyString(existing?.scripts?.build) &&
      !this.isNonEmptyString(next?.scripts?.build)
        ? ["scripts.build"]
        : []),
      ...(this.isPlainObject(existing?.dependencies) && !this.isPlainObject(next?.dependencies)
        ? ["dependencies"]
        : []),
      ...(this.isPlainObject(existing?.devDependencies) &&
      !this.isPlainObject(next?.devDependencies)
        ? ["devDependencies"]
        : []),
    ].filter((field): field is string => Boolean(field));

    if (missingFields.length > 0) {
      throw new Error(
        `Refusing to overwrite root package.json because the new content would remove required manifest fields: ${missingFields.join(
          ", ",
        )}. Use a surgical edit that preserves the existing package metadata and npm scripts.`,
      );
    }
  }

  private async enforceRootPackageLockSafety(fullPath: string, content: string): Promise<void> {
    const existing = await this.readJsonObjectIfPresent(fullPath);
    if (!existing || !this.isPlainObject(existing.packages)) {
      return;
    }

    let next: Any;
    try {
      next = JSON.parse(content);
    } catch {
      throw new Error(
        "Refusing to overwrite root package-lock.json with invalid JSON while the existing lockfile is valid.",
      );
    }

    if (!this.isPlainObject(next?.packages) || !this.isPlainObject(next?.packages?.[""])) {
      throw new Error(
        "Refusing to overwrite root package-lock.json because the new content is missing the lockfile packages map. Use npm install or a surgical lockfile edit instead.",
      );
    }
  }

  private async readJsonObjectIfPresent(fullPath: string): Promise<Any | null> {
    let existingContent: string;
    try {
      existingContent = await fs.readFile(fullPath, "utf-8");
    } catch (error) {
      if ((error as { code?: string })?.code === "ENOENT") return null;
      return null;
    }
    const parsed = JSON.parse(existingContent);
    return this.isPlainObject(parsed) ? parsed : null;
  }

  private hasCriticalPackageScripts(value: Any): boolean {
    return (
      this.isNonEmptyString(value?.scripts?.dev) || this.isNonEmptyString(value?.scripts?.build)
    );
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  private isNonEmptyString(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0;
  }

  /**
   * List directory contents (limited to prevent context overflow)
   */
  async listDirectory(relativePath: string = "."): Promise<{
    files: Array<{ name: string; type: "file" | "directory"; size: number }>;
    totalCount: number;
    truncated?: boolean;
  }> {
    // Validate and normalize input (use default if null/undefined)
    const pathToUse = relativePath && typeof relativePath === "string" ? relativePath : ".";
    const normalizedPathInput = this.normalizeWorkspaceBoundaryReadPath(
      pathToUse,
      "list_directory",
    );

    this.checkPermission("read");
    const fullPath = this.resolvePath(normalizedPathInput, "read");
    await this.enforceProjectAccess(fullPath);
    await this.enforceSymlinkSafeAccess(fullPath, "read");

    try {
      await this.assertResponsibilityPolicy("list_directory", await fs.realpath(fullPath));
      const entries = (await fs.readdir(fullPath, { withFileTypes: true })).filter(
        (entry) =>
          evaluateWorkspaceFilesystemAccess(this.workspace, path.join(fullPath, entry.name), "read")
            .decision === "allow",
      );
      const totalCount = entries.length;

      // Limit entries to prevent large responses
      const limitedEntries = entries.slice(0, MAX_DIR_ENTRIES);

      const files = await Promise.all(
        limitedEntries.map(async (entry) => {
          const entryPath = path.join(fullPath, entry.name);
          try {
            const stats = await fs.stat(entryPath);
            return {
              name: entry.name,
              type: entry.isDirectory() ? ("directory" as const) : ("file" as const),
              size: stats.size,
            };
          } catch {
            return {
              name: entry.name,
              type: "file" as const,
              size: 0,
            };
          }
        }),
      );

      return {
        files,
        totalCount,
        truncated: totalCount > MAX_DIR_ENTRIES,
      };
    } catch (error) {
      throw new Error(`Failed to list directory: ${(error as Error).message}`);
    }
  }

  /**
   * List directory contents in a compact, size-aware format
   * Mirrors MCP filesystem output for easier agent consumption.
   */
  async listDirectoryWithSizes(relativePath: string = "."): Promise<{
    output: string;
    files: Array<{ name: string; type: "file" | "directory"; size: number }>;
    totalCount: number;
    truncated?: boolean;
    combinedSize: number;
  }> {
    const pathToUse = relativePath && typeof relativePath === "string" ? relativePath : ".";
    const normalizedPathInput = this.normalizeWorkspaceBoundaryReadPath(
      pathToUse,
      "list_directory_with_sizes",
    );

    this.checkPermission("read");
    const fullPath = this.resolvePath(normalizedPathInput, "read");
    await this.enforceProjectAccess(fullPath);
    await this.enforceSymlinkSafeAccess(fullPath, "read");

    try {
      const entries = (await fs.readdir(fullPath, { withFileTypes: true })).filter(
        (entry) =>
          evaluateWorkspaceFilesystemAccess(this.workspace, path.join(fullPath, entry.name), "read")
            .decision === "allow",
      );
      const totalCount = entries.length;
      const limitedEntries = entries.slice(0, MAX_DIR_ENTRIES);

      const files = await Promise.all(
        limitedEntries.map(async (entry) => {
          const entryPath = path.join(fullPath, entry.name);
          try {
            const stats = await fs.stat(entryPath);
            return {
              name: entry.name,
              type: entry.isDirectory() ? ("directory" as const) : ("file" as const),
              size: stats.size,
            };
          } catch {
            return {
              name: entry.name,
              type: entry.isDirectory() ? ("directory" as const) : ("file" as const),
              size: 0,
            };
          }
        }),
      );

      const combinedSize = files.reduce(
        (sum, entry) => sum + (entry.type === "file" ? entry.size : 0),
        0,
      );
      const output = this.formatDirectoryListing(files, combinedSize);

      return {
        output,
        files,
        totalCount,
        truncated: totalCount > MAX_DIR_ENTRIES,
        combinedSize,
      };
    } catch (error) {
      throw new Error(`Failed to list directory: ${(error as Error).message}`);
    }
  }

  /** Native application drivers must admit every target through the same file authority. */
  async authorizeApplicationPath(inputPath: string, operation: "read" | "write"): Promise<string> {
    this.checkPermission(operation);
    const fullPath = this.resolvePath(inputPath, operation);
    await this.enforceProjectAccess(fullPath);
    await this.enforceSymlinkSafeAccess(fullPath, operation);
    return fullPath;
  }

  /** Get file or directory metadata. */
  async getFileInfo(
    relativePath: string,
    inspectArtifact = false,
  ): Promise<{
    size: number;
    created: string;
    modified: string;
    accessed: string;
    isDirectory: boolean;
    isFile: boolean;
    permissions: string;
    artifact?: Record<string, unknown>;
  }> {
    if (!relativePath || typeof relativePath !== "string") {
      throw new Error("Invalid path: path must be a non-empty string");
    }

    this.checkPermission("read");
    const fullPath = this.resolvePath(relativePath, "read");
    await this.enforceProjectAccess(fullPath);
    await this.enforceSymlinkSafeAccess(fullPath, "read");

    try {
      const stats = await fs.stat(fullPath);
      const permissions = (stats.mode & 0o777).toString(8);
      let artifact: Record<string, unknown> | undefined;
      if (inspectArtifact && stats.isFile()) {
        const extension = path.extname(fullPath).toLowerCase();
        if (extension === ".xlsx" || extension === ".docx") {
          artifact = await inspectOfficeArtifact(fullPath, extension.slice(1) as "xlsx" | "docx");
        } else if (extension === ".pptx") {
          const { inspectOffice } = await import("../artifact-review/office");
          const { scope, units, findings, limit } = await inspectOffice(
            "pptx",
            await openDocumentArchive(fullPath),
          );
          artifact = {
            kind: "pptx",
            slideCount: units,
            scope,
            findings: findings.slice(0, ARTIFACT_FINDING_LIMIT).map(describeArtifactFinding),
            ...(limit ? { limit } : {}),
          };
        } else if (extension === ".pdf") {
          const result = await this.readPdfFile(fullPath, stats.size, {
            startChar: 0,
            maxChars: 1,
          });
          artifact = {
            kind: "pdf",
            pageCount: result.pdf_extraction.page_count,
            extraction: result.pdf_extraction,
          };
        }
      }
      return {
        size: stats.size,
        created: stats.birthtime.toISOString(),
        modified: stats.mtime.toISOString(),
        accessed: stats.atime.toISOString(),
        isDirectory: stats.isDirectory(),
        isFile: stats.isFile(),
        permissions,
        ...(artifact ? { artifact } : {}),
      };
    } catch (error) {
      throw new Error(`Failed to get file info: ${(error as Error).message}`);
    }
  }

  /**
   * Rename or move file
   */
  async renameFile(oldPath: string, newPath: string): Promise<{ success: boolean }> {
    // Validate inputs
    if (!oldPath || typeof oldPath !== "string") {
      throw new Error("Invalid oldPath: must be a non-empty string");
    }
    if (!newPath || typeof newPath !== "string") {
      throw new Error("Invalid newPath: must be a non-empty string");
    }

    // A move has two distinct filesystem effects: it removes the source entry
    // and creates/replaces the destination entry. Requiring only `write` here
    // would let a write-only profile use rename as an implicit delete.
    this.checkPermission("delete");
    this.checkPermission("write");
    const [oldResolvedPath, newResolvedPath] = await this.resolvePathsWithExternalApproval([
      { inputPath: oldPath, operation: "delete", label: "source file" },
      { inputPath: newPath, operation: "write", label: "destination file" },
    ]);
    const oldFullPath = oldResolvedPath.path;
    const newFullPath = newResolvedPath.path;
    await this.enforceProjectAccess(oldFullPath);
    await this.enforceProjectAccess(newFullPath);
    const oldMutationPath = await this.bindMutationPath(oldResolvedPath, "delete");
    const newMutationPath = await this.bindMutationPath(newResolvedPath, "write");

    try {
      await Promise.all([
        this.daemon.captureTaskMutationBaseline?.(this.taskId, oldMutationPath.path),
        this.daemon.captureTaskMutationBaseline?.(this.taskId, newMutationPath.path),
      ]);
      await Promise.all([
        this.revalidateMutationPath(oldMutationPath, "mutation baseline"),
        this.revalidateMutationPath(newMutationPath, "mutation baseline"),
      ]);
      // Ensure target directory exists
      await fs.mkdir(path.dirname(newMutationPath.path), { recursive: true });
      await Promise.all([
        this.revalidateMutationPath(oldMutationPath, "parent directory creation"),
        this.revalidateMutationPath(newMutationPath, "parent directory creation", true),
      ]);

      const changeWatch = await watchFileChanges(this.taskId, [
        oldMutationPath.path,
        newMutationPath.path,
      ]);
      try {
        await fs.rename(oldMutationPath.path, newMutationPath.path);
      } finally {
        await changeWatch.commit();
      }

      this.daemon.logEvent(this.taskId, "file_modified", {
        action: "rename",
        from: oldPath,
        to: newPath,
      });

      return { success: true };
    } catch (error) {
      throw new Error(`Failed to rename file: ${(error as Error).message}`);
    }
  }

  /**
   * Copy file (supports binary files like DOCX, PDF, images, etc.)
   */
  async copyFile(
    sourcePath: string,
    destPath: string,
  ): Promise<{ success: boolean; path: string }> {
    // Validate inputs
    if (!sourcePath || typeof sourcePath !== "string") {
      throw new Error("Invalid sourcePath: must be a non-empty string");
    }
    if (!destPath || typeof destPath !== "string") {
      throw new Error("Invalid destPath: must be a non-empty string");
    }

    const redirected = await this.maybeRedirectAutomatedOutputPath(destPath);
    const requestedDestPath = redirected.requestedPath;
    if (isCoWorkPrivateGeneratedPath(requestedDestPath)) {
      this.ensurePrivatePathsExcluded();
    }

    this.checkPermission("read");
    this.checkPermission("write");
    const [sourceResolvedPath, destResolvedPath] = await this.resolvePathsWithExternalApproval([
      { inputPath: sourcePath, operation: "read", label: "source file" },
      { inputPath: requestedDestPath, operation: "write", label: "destination file" },
    ]);
    const sourceFullPath = sourceResolvedPath.path;
    const destFullPath = destResolvedPath.path;
    await this.enforceProjectAccess(sourceFullPath);
    await this.enforceProjectAccess(destFullPath);
    const sourceMutationPath = await this.bindMutationPath(sourceResolvedPath, "read");
    const destMutationPath = await this.bindMutationPath(destResolvedPath, "write");

    try {
      await this.daemon.captureTaskMutationBaseline?.(this.taskId, destMutationPath.path);
      await Promise.all([
        this.revalidateMutationPath(sourceMutationPath, "mutation baseline"),
        this.revalidateMutationPath(destMutationPath, "mutation baseline"),
      ]);
      // Ensure target directory exists
      await fs.mkdir(path.dirname(destMutationPath.path), { recursive: true });
      await Promise.all([
        this.revalidateMutationPath(sourceMutationPath, "parent directory creation"),
        this.revalidateMutationPath(destMutationPath, "parent directory creation", true),
      ]);

      // Copy file using binary buffer (preserves exact content)
      const changeWatch = await watchFileChanges(this.taskId, [
        destMutationPath.targetRealPath || destMutationPath.path,
      ]);
      try {
        await this.copyBoundFile(sourceMutationPath, destMutationPath);
      } finally {
        await changeWatch.commit();
      }

      this.daemon.logEvent(this.taskId, "file_created", {
        path: requestedDestPath,
        copiedFrom: sourcePath,
      });

      return {
        success: true,
        path: requestedDestPath,
      };
    } catch (error) {
      throw new Error(`Failed to copy file: ${(error as Error).message}`);
    }
  }

  /**
   * Delete file (requires destructive-operation authorization)
   * Uses shell.trashItem() for protected locations like /Applications
   * Note: We don't check workspace.permissions.delete here because
   * destructive-operation policy remains explicit, while ordinary bounded
   * writes/edit operations are authorized silently by the execution broker.
   */
  async deleteFile(relativePath: string): Promise<{ success: boolean; movedToTrash?: boolean }> {
    // Validate input
    if (!relativePath || typeof relativePath !== "string") {
      throw new Error("Invalid path: path must be a non-empty string");
    }

    const resolvedPath = await this.resolvePathWithExternalApproval(relativePath, "delete", "file");
    const fullPath = resolvedPath.path;
    await this.enforceProjectAccess(fullPath);
    const mutationPath = await this.bindMutationPath(resolvedPath, "delete");

    // Destructive consent is still a distinct policy decision, but it goes
    // through the same execution broker as every other tool action.  The
    // broker can allow an already-authorized bounded delete without creating
    // an approval lifecycle event.
    const approved = await authorizeToolActionWithFallback(this.daemon, this.taskId, {
      toolName: "delete_file",
      approvalType: "delete_file",
      description: `Delete file: ${relativePath}`,
      details: { path: fullPath, requestedPath: relativePath, operation: "delete" },
      allowAutoApprove: false,
    });

    if (!approved) {
      throw new Error("User denied file deletion");
    }

    // A deleted file is recorded with its bytes, so the turn's change can be undone.
    let changeWatch: { commit: () => Promise<void> } | undefined;
    try {
      await this.daemon.captureTaskMutationBaseline?.(this.taskId, mutationPath.path);
      await this.revalidateMutationPath(mutationPath, "mutation baseline");
      changeWatch = await watchFileChanges(this.taskId, [mutationPath.path]);
      // For .app bundles on macOS, use shell.trashItem directly (safer and expected behavior)
      if (mutationPath.path.endsWith(".app")) {
        const shell = getElectronShell();
        if (shell?.trashItem) {
          await shell.trashItem(mutationPath.path);
        } else {
          await fs.rm(mutationPath.path, { recursive: true, force: true });
        }

        this.daemon.logEvent(this.taskId, "file_deleted", {
          path: relativePath,
          movedToTrash: true,
        });

        return { success: true, movedToTrash: true };
      }

      // For other files/directories, try direct deletion
      const stats = await fs.stat(mutationPath.path);
      if (stats.isDirectory()) {
        // Use force: true to handle read-only files and special cases
        await fs.rm(mutationPath.path, { recursive: true, force: true });
      } else {
        await fs.unlink(mutationPath.path);
      }

      this.daemon.logEvent(this.taskId, "file_deleted", {
        path: relativePath,
      });

      return { success: true };
    } catch (error) {
      // If deletion fails, try moving to Trash as fallback
      // This handles EPERM, EACCES, ENOTEMPTY and other filesystem errors
      const errorCode = (error as { code?: string })?.code;
      if (
        errorCode === "EPERM" ||
        errorCode === "EACCES" ||
        errorCode === "ENOTEMPTY" ||
        errorCode === "EBUSY"
      ) {
        try {
          const shell = getElectronShell();
          if (!shell?.trashItem) {
            throw new Error("trashItem not available (Electron shell unavailable)");
          }
          await shell.trashItem(mutationPath.path);

          this.daemon.logEvent(this.taskId, "file_deleted", {
            path: relativePath,
            movedToTrash: true,
          });

          return { success: true, movedToTrash: true };
        } catch (trashError) {
          throw new Error(
            `Failed to delete file: ${errorCode}. Could not move to Trash: ${(trashError as Error).message}`,
          );
        }
      }
      throw new Error(`Failed to delete file: ${(error as Error).message}`);
    } finally {
      await changeWatch?.commit();
    }
  }

  /**
   * Create directory
   */
  async createDirectory(relativePath: string): Promise<{ success: boolean }> {
    // Validate input
    if (!relativePath || typeof relativePath !== "string") {
      throw new Error("Invalid path: path must be a non-empty string");
    }

    const redirected = await this.maybeRedirectAutomatedOutputPath(relativePath);
    const requestedPath = redirected.requestedPath;
    if (isCoWorkPrivateGeneratedPath(requestedPath)) {
      this.ensurePrivatePathsExcluded();
    }

    this.checkPermission("write");
    const resolvedPath = await this.resolvePathWithExternalApproval(
      requestedPath,
      "write",
      "directory",
    );
    const fullPath = resolvedPath.path;
    await this.enforceProjectAccess(fullPath);
    await this.enforceSymlinkSafeAccess(fullPath, "write", resolvedPath.externalApprovalGranted);

    try {
      await fs.mkdir(fullPath, { recursive: true });

      this.daemon.logEvent(this.taskId, "file_created", {
        path: requestedPath,
        type: "directory",
      });

      return { success: true };
    } catch (error) {
      throw new Error(`Failed to create directory: ${(error as Error).message}`);
    }
  }

  /**
   * Search files by name or content (limited to prevent context overflow)
   */
  async searchFiles(
    query: string,
    relativePath: string = ".",
  ): Promise<{
    matches: Array<{ path: string; type: "filename" | "content" }>;
    totalFound: number;
    truncated?: boolean;
    truncationReason?: string;
  }> {
    // Validate input
    if (!query || typeof query !== "string") {
      throw new Error("Invalid query: query must be a non-empty string");
    }

    this.checkPermission("read");
    const normalizedPathInput = this.normalizeWorkspaceBoundaryReadPath(
      relativePath,
      "search_files",
    );
    const fullPath = this.resolvePath(normalizedPathInput, "read");
    await this.enforceProjectAccess(fullPath);
    await this.enforceSymlinkSafeAccess(fullPath, "read");
    const matches: Array<{ path: string; type: "filename" | "content" }> = [];
    const lowerQuery = query.toLowerCase();
    let filesSearched = 0;
    const maxFilesToSearch = 500; // Limit files to search for performance
    // Set when the file cap stops the walk with entries left, so an empty or short result is
    // not reported as a complete search.
    let fileCapReached = false;
    const shouldStop = () => {
      if (filesSearched >= maxFilesToSearch) fileCapReached = true;
      return matches.length >= MAX_SEARCH_RESULTS || fileCapReached;
    };

    const searchRecursive = async (dir: string) => {
      if (shouldStop()) {
        return;
      }

      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return; // Skip directories we can't read
      }

      for (const entry of entries) {
        if (shouldStop()) {
          break;
        }

        const entryPath = path.join(dir, entry.name);
        const relPath = path.relative(this.workspace.path, entryPath);

        if (
          evaluateWorkspaceFilesystemAccess(this.workspace, entryPath, "read").decision !== "allow"
        ) {
          continue;
        }

        // Skip hidden files/directories and node_modules
        if (entry.name.startsWith(".") || entry.name === "node_modules") {
          continue;
        }

        // Enforce per-project access (skip denied projects entirely).
        try {
          await this.enforceProjectAccess(entryPath);
        } catch {
          continue;
        }

        // Check filename match
        const nameMatches = entry.name.toLowerCase().includes(lowerQuery);
        if (nameMatches) {
          matches.push({
            path: relPath,
            type: "filename",
          });
        }

        // Search content for small files only
        if (entry.isFile()) {
          filesSearched++;
          // A filename hit already represents this file. It still counts toward the scan cap.
          if (nameMatches) continue;
          try {
            const stats = await fs.stat(entryPath);
            // Only search small text files
            if (stats.size < 50 * 1024) {
              const content = await fs.readFile(entryPath, "utf-8");
              if (content.toLowerCase().includes(lowerQuery)) {
                if (!matches.some((m) => m.path === relPath)) {
                  matches.push({
                    path: relPath,
                    type: "content",
                  });
                }
              }
            }
          } catch {
            // Skip binary files or files that can't be read
          }
        } else if (entry.isDirectory()) {
          await searchRecursive(entryPath);
        }
      }
    };

    try {
      await searchRecursive(fullPath);
      return {
        matches: matches.slice(0, MAX_SEARCH_RESULTS),
        totalFound: matches.length,
        truncated: matches.length >= MAX_SEARCH_RESULTS || fileCapReached,
        ...(fileCapReached
          ? {
              truncationReason:
                `Stopped after searching ${maxFilesToSearch} files; later files were not checked, so a missing match does not mean the text is absent. ` +
                "Use grep (file contents) or glob (file names) with a narrower path to search the rest.",
            }
          : {}),
      };
    } catch (error) {
      throw new Error(`Search failed: ${(error as Error).message}`);
    }
  }

  /**
   * Format directory listing to match MCP-style output
   */
  private formatDirectoryListing(
    entries: Array<{ name: string; type: "file" | "directory"; size: number }>,
    combinedSize: number,
  ): string {
    const maxNameLength = entries.reduce((max, entry) => Math.max(max, entry.name.length), 0);
    const namePad = Math.min(Math.max(maxNameLength + 2, 16), MAX_NAME_PAD);

    const lines = entries.map((entry) => {
      const label = entry.type === "directory" ? "[DIR]" : "[FILE]";
      const name = entry.name.padEnd(namePad, " ");
      const size = entry.type === "file" ? this.formatBytes(entry.size) : "";
      return `${label} ${name}${size}`.trimEnd();
    });

    const fileCount = entries.filter((entry) => entry.type === "file").length;
    const dirCount = entries.filter((entry) => entry.type === "directory").length;
    lines.push("");
    lines.push(`Total: ${fileCount} files, ${dirCount} directories`);
    lines.push(`Combined size: ${this.formatBytes(combinedSize)}`);

    return lines.join("\n");
  }

  /**
   * Human-readable byte formatting
   */
  private formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb < 1024) return `${kb.toFixed(2)} KB`;
    const mb = kb / 1024;
    if (mb < 1024) return `${mb.toFixed(2)} MB`;
    const gb = mb / 1024;
    return `${gb.toFixed(2)} GB`;
  }
}
