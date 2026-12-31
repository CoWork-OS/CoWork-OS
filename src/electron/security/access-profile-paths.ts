import * as nodeFs from "node:fs";
import * as nodeOs from "node:os";
import * as nodePath from "node:path";
import type { AccessFilesystemRule } from "../../shared/access-profiles";
import type { Workspace } from "../../shared/types";
import {
  getMemoryRepoBotFile,
  getMemoryRepoRoot,
  getMemoryRepoSwarmReadPrefix,
  getTeamMemoryRepoRoots,
  isMemoryRepoReadAllowed,
} from "./memory-repo-access";
import { HOME_CREDENTIAL_STORE_PATHS } from "./credential-store-paths";
import { isSkillPackReadAllowed } from "./skill-pack-read-access";
import { isFilesystemPathInside, relativePathEscapes } from "../utils/path-containment";

export type AccessFilesystemOperation = "read" | "write" | "delete";
export type AccessFilesystemDecision = "allow" | "deny" | "unmatched";

/**
 * Whether `candidatePath` is `parentPath` or inside it, after canonicalizing both
 * (symlinks, the macOS /var alias) and folding the spellings the platform's
 * filesystem treats as equal: letter case on macOS and Windows, Unicode
 * normalization on macOS. Without the folding, a deny rule on a folder that
 * does not exist yet missed `Future/x` for `future/`, and `café` typed with a
 * combining accent for `café`.
 */
export function isAccessPathWithin(parentPath: string, candidatePath: string): boolean {
  return isFilesystemPathInside(
    canonicalizeAccessPath(parentPath),
    canonicalizeAccessPath(candidatePath),
  );
}

/**
 * Compare filesystem policy paths in the same namespace used by the OS.
 * macOS exposes locations such as /var through symlinks, and write rules may
 * target paths that do not exist yet. Canonicalize the existing prefix while
 * preserving the non-existent suffix for both cases.
 */
export function canonicalizeAccessPath(inputPath: string): string {
  const resolved = nodePath.resolve(inputPath);
  let current = resolved;
  const suffix: string[] = [];

  while (!nodeFs.existsSync(current)) {
    const parent = nodePath.dirname(current);
    if (parent === current) return resolved;
    suffix.unshift(nodePath.basename(current));
    current = parent;
  }

  try {
    return nodePath.join(nodeFs.realpathSync.native(current), ...suffix);
  } catch {
    return resolved;
  }
}

function expandHomeShortcutPath(rawPath: string): string {
  const value = String(rawPath || "").trim();
  if (value === "~") return nodeOs.homedir();
  if (value.startsWith(`~${nodePath.sep}`) || value.startsWith("~/") || value.startsWith("~\\")) {
    return nodePath.join(nodeOs.homedir(), value.slice(2));
  }
  return value;
}

/**
 * Resolve a user/tool supplied path while preserving the existing-prefix
 * canonicalization used by the access evaluator. This catches symlink escapes
 * and `..` traversal even when the final file does not exist yet.
 */
export function resolveAccessControlledPath(workspacePath: string, rawPath: string): string {
  const value = expandHomeShortcutPath(rawPath);
  if (!value) throw new Error("Path is required");
  return canonicalizeAccessPath(
    nodePath.isAbsolute(value) ? value : nodePath.resolve(workspacePath, value),
  );
}

function ruleAllowsOperation(
  rule: AccessFilesystemRule,
  operation: AccessFilesystemOperation,
): boolean {
  // A write grant must never become a delete grant. Delete is a separate,
  // destructive capability and is controlled by the workspace delete bit.
  if (rule.access === "write") return operation === "read" || operation === "write";
  return rule.access === "read" && operation === "read";
}

/**
 * Evaluate the most specific policy dimension available for a path.
 * Deny rules always win, including when the workspace has unrestricted access.
 */
export function evaluateAccessFilesystemRules(
  rules: readonly AccessFilesystemRule[] | undefined,
  absolutePath: string,
  operation: AccessFilesystemOperation,
): AccessFilesystemDecision {
  if (!Array.isArray(rules) || rules.length === 0) return "unmatched";

  const matchingRules = rules.filter(
    (rule) =>
      !!rule &&
      typeof rule.path === "string" &&
      rule.path.trim().length > 0 &&
      isAccessPathWithin(rule.path, absolutePath),
  );
  if (matchingRules.some((rule) => rule.access === "deny")) return "deny";
  if (matchingRules.some((rule) => ruleAllowsOperation(rule, operation))) return "allow";
  // A matching positive rule is still a boundary. For example, `read:/x`
  // must not fall through to a broader workspace root and accidentally grant
  // writes (and `write:/x` must not grant deletes).
  if (matchingRules.some((rule) => rule.access !== "deny")) return "deny";
  return "unmatched";
}

export function isAccessFilesystemPathDenied(
  rules: readonly AccessFilesystemRule[] | undefined,
  absolutePath: string,
): boolean {
  return evaluateAccessFilesystemRules(rules, absolutePath, "read") === "deny";
}

export interface WorkspaceFilesystemAccessResult {
  decision: "allow" | "deny";
  path: string;
  reason: string;
}

export interface WorkspaceFilesystemAccessOptions {
  /** A one-shot approval granted for this exact operation by the daemon. */
  externalApprovalGranted?: boolean;
  /**
   * Set only by CoWork's own runtime storage writers (the daemon's transcript
   * span and checkpoint capture). It lifts the protected-path denial for
   * `RUNTIME_OWNED_WORKSPACE_SEGMENTS` so those writers still honor the
   * workspace's write capability and profile rules. Never set this from a
   * tool, IPC handler or any other path the model can influence.
   */
  internalRuntimeStorageWrite?: boolean;
}

export interface ExternalFileApprovalRequest {
  path: string;
  operation: AccessFilesystemOperation;
  label: string;
  /** All external targets when one filesystem operation crosses more than one path. */
  paths?: string[];
  pathOperations?: Array<{
    path: string;
    operation: AccessFilesystemOperation;
  }>;
}

export type ExternalFileApprovalRequester = (
  request: ExternalFileApprovalRequest,
) => Promise<boolean>;

export type ExternalFileApprovalConsumer = (
  path: string,
  operation: AccessFilesystemOperation,
) => boolean;

export interface WorkspaceFilesystemApprovalHandlers {
  request?: ExternalFileApprovalRequester;
  consume?: ExternalFileApprovalConsumer;
}

/**
 * The execution-boundary authorization request used by AgentDaemon.  Tools
 * intentionally depend on this small structural contract instead of importing
 * the daemon implementation so that native/test runners can provide the same
 * policy boundary without pulling in Electron state.
 */
export interface ToolAuthorizationRequest {
  toolName: string;
  approvalType?: string;
  details?: Record<string, unknown>;
  description?: string;
  allowAutoApprove?: boolean;
  requireExplicitApproval?: boolean;
  noStandingApproval?: boolean;
  signal?: AbortSignal;
}

interface ToolAuthorizationDaemon {
  authorizeToolAction?: (taskId: string, request: ToolAuthorizationRequest) => Promise<unknown>;
  evaluateToolPermission?: (
    taskId: string,
    options: {
      approvalType?: string;
      toolName: string;
      details?: Record<string, unknown>;
      allowPersistence?: boolean;
    },
  ) => { decision?: unknown };
  requestApproval?: (
    taskId: string,
    type: string,
    description: string,
    details: Record<string, unknown>,
    options?: {
      allowAutoApprove?: boolean;
      requireExplicitApproval?: boolean;
      noStandingApproval?: boolean;
      signal?: AbortSignal;
    },
  ) => Promise<unknown>;
}

/**
 * Authorize one operation through the daemon's typed execution broker.
 *
 * The fallback exists for older test doubles and legacy embedders only.  It
 * evaluates the current policy before calling the old approval API and never
 * treats a missing authority method as an allow.  A production AgentDaemon
 * always takes the first branch, where allowed workspace work is silent and
 * only a real exception can reach the user reviewer.
 */
export async function authorizeToolActionWithFallback(
  daemon: unknown,
  taskId: string,
  request: ToolAuthorizationRequest,
): Promise<boolean> {
  const candidate = daemon as ToolAuthorizationDaemon | null;
  if (!candidate || !taskId) return false;

  if (typeof candidate.authorizeToolAction === "function") {
    return (await candidate.authorizeToolAction.call(daemon, taskId, request)) === true;
  }

  const details = request.details || {};
  if (typeof candidate.evaluateToolPermission === "function") {
    const evaluation = candidate.evaluateToolPermission.call(daemon, taskId, {
      approvalType: request.approvalType,
      toolName: request.toolName,
      details,
      allowPersistence: false,
    });
    if (
      evaluation?.decision === "allow" &&
      !request.requireExplicitApproval &&
      request.allowAutoApprove !== false
    ) {
      return true;
    }
    if (evaluation?.decision === "deny") return false;
  }

  if (typeof candidate.requestApproval !== "function") return false;
  return (
    (await candidate.requestApproval.call(
      daemon,
      taskId,
      request.approvalType || request.toolName,
      request.description || `Review ${request.toolName} before continuing.`,
      details,
      {
        allowAutoApprove: request.allowAutoApprove,
        signal: request.signal,
        requireExplicitApproval: request.requireExplicitApproval,
        ...(request.noStandingApproval ? { noStandingApproval: true } : {}),
      },
    )) === true
  );
}

/**
 * Adapt the daemon's approval lifecycle to the filesystem policy helpers.
 * Keeping this adapter here makes high-level tools use the same exact-path,
 * one-shot grant semantics as the low-level file tools instead of inventing
 * connector-specific permission checks.
 */
export function createWorkspaceFilesystemApprovalHandlers(
  daemon: unknown,
  taskId: string,
  toolName: string,
): WorkspaceFilesystemApprovalHandlers {
  const candidate = daemon as {
    authorizeToolAction?: (taskId: string, request: ToolAuthorizationRequest) => Promise<unknown>;
    evaluateToolPermission?: ToolAuthorizationDaemon["evaluateToolPermission"];
    requestApproval?: ToolAuthorizationDaemon["requestApproval"];
    consumeExternalFileApproval?: (
      taskId: string,
      path: string,
      operation: AccessFilesystemOperation,
    ) => boolean;
  } | null;

  if (!candidate || !taskId) return {};

  return {
    ...(typeof candidate.authorizeToolAction === "function" ||
    typeof candidate.evaluateToolPermission === "function" ||
    typeof candidate.requestApproval === "function"
      ? {
          request: async ({ path: approvedPath, operation, label, paths, pathOperations }) => {
            // A single approval grants every path in the batch, so the prompt
            // has to name every path and its operation. Describing only the
            // first one let `move_file("/tmp/scratch", "~/Library/...")` grant
            // the write to the second target from a prompt that said it was
            // deleting a scratch file.
            const batched =
              pathOperations && pathOperations.length > 1 ? pathOperations : undefined;
            const description = batched
              ? `Allow external ${label} access to ${batched.length} paths:\n${batched
                  .map((entry) => `  - ${entry.operation}: ${entry.path}`)
                  .join("\n")}`
              : `Allow ${operation} access to external ${label}: ${approvedPath}`;
            return authorizeToolActionWithFallback(daemon, taskId, {
              toolName,
              approvalType: "external_file_access",
              description,
              details: {
                path: approvedPath,
                operation,
                tool: toolName,
                ...(paths && paths.length > 1 ? { paths } : {}),
                ...(pathOperations && pathOperations.length > 1 ? { pathOperations } : {}),
              },
              allowAutoApprove: true,
            });
          },
        }
      : {}),
    ...(typeof candidate.consumeExternalFileApproval === "function"
      ? {
          consume: (approvedPath: string, operation: AccessFilesystemOperation) =>
            candidate.consumeExternalFileApproval!.call(daemon, taskId, approvedPath, operation) ===
            true,
        }
      : {}),
  };
}

export interface WorkspaceFilesystemAccessWithApprovalResult extends WorkspaceFilesystemAccessResult {
  externalApprovalGranted: boolean;
}

export interface WorkspaceFilesystemAccessRequest {
  rawPath: string;
  operation: AccessFilesystemOperation;
  label?: string;
}

function hasSameBoundCanonicalAccessPath(boundIdentity: string, currentPath: string): boolean {
  try {
    // Compare identities, not spellings.  macOS can expose the same temporary
    // directory as /var/... and /private/var/..., and a policy check must not
    // reject a stable target merely because the alias changed.
    return boundIdentity === canonicalizeAccessPath(currentPath);
  } catch {
    return false;
  }
}

function pathChangedAfterApproval(item: {
  candidate: string;
  access: WorkspaceFilesystemAccessResult;
}): WorkspaceFilesystemAccessResult {
  return {
    decision: "deny",
    path: item.access.path || item.candidate,
    reason: "path_changed_after_approval",
  };
}

const PROTECTED_FILESYSTEM_ROOTS = [
  "/System",
  "/Library",
  "/usr",
  "/bin",
  "/sbin",
  "/etc",
  "/private/etc",
  "/var/db",
  "/var/root",
  "/var/run",
  "/private/var/db",
  "/private/var/root",
  "/private/var/run",
  "C:\\Windows",
  "C:\\Program Files",
  "C:\\Program Files (x86)",
];

/**
 * Return true for operating-system locations that CoWork never mutates.
 * Keep the list specific enough that ordinary runtime scratch locations such
 * as /tmp and /private/var/folders remain usable for approved artifacts.
 */
export function isProtectedFilesystemPath(absolutePath: string): boolean {
  const normalizedPath = nodePath.normalize(absolutePath).toLowerCase();
  return PROTECTED_FILESYSTEM_ROOTS.some((root) => {
    const normalizedRoot = nodePath.normalize(root).toLowerCase();
    if (isAccessPathWithin(normalizedRoot, absolutePath)) return true;
    const slashPath = normalizedPath.replaceAll("\\", "/");
    const slashRoot = normalizedRoot.replaceAll("\\", "/");
    return slashPath === slashRoot || slashPath.startsWith(`${slashRoot.replace(/\/$/, "")}/`);
  });
}

/**
 * Workspace-relative locations that tools may read but never mutate.
 *
 * `.cowork/policy` holds the permission mirror (`permissions.json`) and the
 * tool-policy script (`tools.monty`) — the rules that decide whether a tool
 * call is allowed. `.git` holds hooks, which git executes on the next commit.
 * A tool able to write either could rewrite the rules that govern it, or plant
 * code that runs outside the tool sandbox entirely.
 *
 * Matched per path segment rather than as a prefix of the workspace root, so a
 * nested repository's `.git` (submodules, vendored checkouts) is covered too.
 *
 * `.cowork/memory/transcripts` holds the task resume checkpoints. A resumed
 * task rebuilds its runtime state from them, so a tool able to forge one could
 * plant conversation state for the next resume. Only the daemon's own capture
 * writes there (see `RUNTIME_OWNED_WORKSPACE_SEGMENTS`).
 */
const PROTECTED_WORKSPACE_SEGMENTS: string[][] = [
  [".cowork", "policy"],
  [".git"],
  [".cowork", "memory", "transcripts"],
];

/**
 * Protected locations that CoWork's own runtime storage writers may still
 * mutate when they pass `internalRuntimeStorageWrite`. `.cowork/policy` and
 * `.git` are deliberately absent: nothing writes those through the evaluator.
 */
const RUNTIME_OWNED_WORKSPACE_SEGMENTS: string[][] = [[".cowork", "memory", "transcripts"]];

/**
 * Exact paths carved out of the segments above.
 *
 * `.git/info/exclude` is a list of ignore patterns with no execution or
 * credential semantics, and CoWork writes it to keep its own scratch
 * directories out of `git status`. Anything that git can turn into code — a
 * hook, `core.hooksPath`, `credential.helper`, `core.fsmonitor` — stays denied.
 */
const PROTECTED_WORKSPACE_EXCEPTIONS: string[][] = [[".git", "info", "exclude"]];

/**
 * Return true when `absolutePath` falls inside a protected location within
 * `workspacePath`. Paths outside the workspace return false — those are
 * governed by the access profile and the external-approval flow instead.
 */
export function isProtectedWorkspacePath(
  workspacePath: string,
  absolutePath: string,
  options: { allowRuntimeOwned?: boolean } = {},
): boolean {
  const protectedList = options.allowRuntimeOwned
    ? PROTECTED_WORKSPACE_SEGMENTS.filter(
        (segments) =>
          !RUNTIME_OWNED_WORKSPACE_SEGMENTS.some(
            (owned) =>
              owned.length === segments.length &&
              owned.every((expected, index) => segments[index] === expected),
          ),
      )
    : PROTECTED_WORKSPACE_SEGMENTS;
  // Compare against both the lexical and the canonical workspace root. A
  // canonicalized target resolves the macOS /var -> /private/var alias (and any
  // symlinked workspace root), which would otherwise appear to escape a
  // lexical root and skip this check entirely.
  const roots = new Set<string>([nodePath.resolve(workspacePath)]);
  try {
    roots.add(canonicalizeAccessPath(workspacePath));
  } catch {
    // Workspace root may not exist yet; the lexical root still applies.
  }

  const target = nodePath.resolve(absolutePath);
  for (const root of roots) {
    const relative = nodePath.relative(root, target);
    if (!relative || relativePathEscapes(relative)) continue;
    const segments = relative.split(/[\\/]/).map((segment) => segment.toLowerCase());

    const isException = PROTECTED_WORKSPACE_EXCEPTIONS.some(
      (allowed) =>
        allowed.length === segments.length &&
        allowed.every((expected, index) => segments[index] === expected),
    );
    if (isException) continue;

    const matched = protectedList.some((protectedSegments) =>
      segments.some((_, index) =>
        protectedSegments.every((expected, offset) => segments[index + offset] === expected),
      ),
    );
    if (matched) return true;
  }
  return false;
}

/**
 * Workspace locations whose contents decide what the agent does in later tasks. A write or
 * delete there needs the user's explicit approval (PermissionEngine asks, even in modes that
 * allow ordinary edits, and an allow rule cannot answer for the user).
 *
 * They are deliberately not `PROTECTED_WORKSPACE_SEGMENTS`: the user may ask the agent to
 * edit, fix or clean up skills, and a hard `protected_path` would refuse that outright,
 * while an approval lets the user say yes to the edit they asked for.
 *
 * - `.cowork/skills`, at any depth: the skill proposals (`proposals/`) and eval reports
 *   (`evals/`) the user reviews before a proposal becomes a skill. Writing them directly
 *   could change the draft or forge the evidence behind it. The skill_proposal tool and
 *   SkillDraftService write these records through SkillProposalService, without a file path.
 * - `skills/` at the workspace root and the `.json` files in it: the workspace skill folder
 *   CustomSkillLoader reads (setWorkspaceSkillsDir), where approved proposals are saved.
 *   Other files in that folder are not loaded as skills and stay ordinary workspace files.
 */
const APPROVAL_REQUIRED_WORKSPACE_SEGMENTS: string[][] = [[".cowork", "skills"]];
const WORKSPACE_SKILLS_FOLDER = "skills";

/**
 * The workspace game brief, `.cowork/GAME.md`, matched only at the workspace root and
 * case-insensitively. It steers every later game task and is often shared through git, so
 * a write or delete needs the user's approval each time (laundering untrusted text into a
 * trusted brief, or quietly editing its limits). This only adds an ask; it loosens nothing.
 */
const GAME_BRIEF_WORKSPACE_SEGMENTS = [".cowork", "game.md"];

export type ApprovalRequiredWorkspacePathKind = "skills" | "game_brief";

/**
 * Which approval-required workspace location `absolutePath` is, or null: `skills` for the
 * skill folders above, `game_brief` for `.cowork/GAME.md`. Both the path as written and its
 * canonical form are checked against the workspace root as written and canonical, so a
 * symlink or the macOS /var alias cannot move a write out of the location. Paths outside
 * the workspace return null.
 */
export function approvalRequiredWorkspacePathKind(
  workspacePath: string,
  absolutePath: string,
  options: {
    /**
     * Also treat the workspace-root `.cowork` folder itself as the game brief. A rename,
     * move, copy or delete of that folder swaps or removes GAME.md without naming it
     * (rename_file moves whole directories), so callers checking such a mutation pass true.
     * Creating the folder is harmless and callers leave this off for it.
     */
    includeBriefFolder?: boolean;
  } = {},
): ApprovalRequiredWorkspacePathKind | null {
  const roots = new Set<string>([nodePath.resolve(workspacePath)]);
  try {
    roots.add(canonicalizeAccessPath(workspacePath));
  } catch {
    // Workspace root may not exist yet; the lexical root still applies.
  }
  const targets = new Set<string>([nodePath.resolve(absolutePath)]);
  try {
    targets.add(canonicalizeAccessPath(absolutePath));
  } catch {
    // An unreadable prefix leaves the lexical target, which is still checked.
  }

  let gameBrief = false;
  for (const root of roots) {
    for (const target of targets) {
      const relative = nodePath.relative(root, target);
      if (!relative || relativePathEscapes(relative)) continue;
      const segments = relative.split(/[\\/]/).map((segment) => segment.toLowerCase());
      const inSkillRecords = APPROVAL_REQUIRED_WORKSPACE_SEGMENTS.some((required) =>
        segments.some((_, index) =>
          required.every((expected, offset) => segments[index + offset] === expected),
        ),
      );
      if (inSkillRecords) return "skills";
      if (
        segments.length === GAME_BRIEF_WORKSPACE_SEGMENTS.length &&
        GAME_BRIEF_WORKSPACE_SEGMENTS.every((expected, index) => segments[index] === expected)
      ) {
        gameBrief = true;
        continue;
      }
      if (
        options.includeBriefFolder === true &&
        segments.length === 1 &&
        segments[0] === GAME_BRIEF_WORKSPACE_SEGMENTS[0]
      ) {
        gameBrief = true;
        continue;
      }
      if (segments[0] !== WORKSPACE_SKILLS_FOLDER) continue;
      // The folder itself (create, rename, delete) or a skill file directly inside it.
      if (segments.length === 1) return "skills";
      if (segments.length === 2 && segments[1].endsWith(".json")) return "skills";
    }
  }
  return gameBrief ? "game_brief" : null;
}

/**
 * Return true when `absolutePath` is a workspace location whose writes need the user's
 * approval: the skill folders and skill proposals (see `APPROVAL_REQUIRED_WORKSPACE_SEGMENTS`)
 * or the game brief `.cowork/GAME.md` (see `approvalRequiredWorkspacePathKind`).
 */
export function isApprovalRequiredWorkspacePath(
  workspacePath: string,
  absolutePath: string,
): boolean {
  return approvalRequiredWorkspacePathKind(workspacePath, absolutePath) !== null;
}

/**
 * Where a path sits relative to the memory repo roots (design §6.4): the personal memory
 * folder and every team memory repo (docs/memory-repo-phase4-design.md §2, read-only under
 * the same rule). Outside, inside, or inside a root's `.git`. Both the lexical and the
 * canonical path are compared against both the lexical and the canonical root, so neither a
 * symlink into a repo nor `..` segments nor the macOS /var alias can hide a path that is in it.
 */
function classifyMemoryRepoPath(
  lexicalPath: string,
  canonicalPath: string,
): "outside" | "repo" | "repo_git" {
  const configured = [getMemoryRepoRoot(), ...getTeamMemoryRepoRoots()].filter(
    (root): root is string => Boolean(root),
  );
  if (configured.length === 0) return "outside";
  const roots = new Set<string>();
  for (const root of configured) {
    roots.add(nodePath.resolve(root));
    try {
      roots.add(canonicalizeAccessPath(root));
    } catch {
      // The root may be missing; the lexical root still applies.
    }
  }
  let inside = false;
  for (const base of roots) {
    for (const target of [nodePath.resolve(lexicalPath), canonicalPath]) {
      const relative = nodePath.relative(base, target);
      if (relativePathEscapes(relative)) continue;
      const first = relative.split(/[\\/]/)[0]?.toLowerCase();
      if (first === ".git") return "repo_git";
      inside = true;
    }
  }
  return inside ? "repo" : "outside";
}

/**
 * Whether both the lexical and the canonical path are inside the personal memory repo's
 * `swarms/<slug>/` folder the current tool call may read (docs/memory-repo-phase5-design.md
 * §2). Both must be inside, so a symlink cannot reach the rest of the repo.
 */
function isWithinReadableSwarmFolder(lexicalPath: string, canonicalPath: string): boolean {
  const prefix = getMemoryRepoSwarmReadPrefix();
  const root = getMemoryRepoRoot();
  if (!prefix || !root) return false;
  const folder = nodePath.resolve(root, prefix);
  const bases = new Set<string>([folder]);
  try {
    bases.add(canonicalizeAccessPath(folder));
  } catch {
    // The folder may not exist yet; the lexical path still applies.
  }
  const inside = (target: string) =>
    [...bases].some((base) => {
      const relative = nodePath.relative(base, target);
      return !relativePathEscapes(relative);
    });
  return inside(nodePath.resolve(lexicalPath)) && inside(canonicalPath);
}

/**
 * Whether a path is a file in the memory folder's `bots/` (a bot's own memory) other than the
 * current tool call's own bot file. The folder itself stays listable so search tools can
 * walk into it; every other bot's file is refused.
 */
function isOtherBotMemoryPath(lexicalPath: string, canonicalPath: string): boolean {
  const root = getMemoryRepoRoot();
  if (!root) return false;
  const bases = new Set<string>([nodePath.resolve(root)]);
  try {
    bases.add(canonicalizeAccessPath(root));
  } catch {
    // The root may be missing; the lexical root still applies.
  }
  const own = getMemoryRepoBotFile();
  for (const base of bases) {
    for (const target of [nodePath.resolve(lexicalPath), canonicalPath]) {
      const relative = nodePath.relative(base, target);
      if (!relative || relativePathEscapes(relative)) continue;
      const normalized = relative.split(nodePath.sep).join("/");
      const segments = normalized.split("/");
      if (segments[0]?.toLowerCase() !== "bots" || segments.length === 1) continue;
      if (normalized !== own) return true;
    }
  }
  return false;
}

function resolveWorkspacePolicyPath(workspacePath: string, value: string): string {
  value = expandHomeShortcutPath(value);
  return canonicalizeAccessPath(
    nodePath.isAbsolute(value) ? value : nodePath.resolve(workspacePath, value),
  );
}

interface CredentialStoreLocation {
  lexical: string;
  canonical: string;
}

const CREDENTIAL_STORE_CACHE_MS = 5_000;
let credentialStoreCache:
  | { home: string; at: number; stores: readonly CredentialStoreLocation[] }
  | undefined;

/**
 * The home folder's credential stores, both as spelled and canonicalized (a
 * dotfiles manager may make ~/.ssh a link). Cached briefly because the
 * evaluator runs for every path a search tool visits.
 */
function credentialStoreLocations(): readonly CredentialStoreLocation[] {
  const home = nodePath.resolve(nodeOs.homedir());
  const now = Date.now();
  if (
    credentialStoreCache &&
    credentialStoreCache.home === home &&
    now - credentialStoreCache.at < CREDENTIAL_STORE_CACHE_MS
  ) {
    return credentialStoreCache.stores;
  }
  const stores = HOME_CREDENTIAL_STORE_PATHS.map((relative) => {
    const lexical = nodePath.join(home, relative);
    return { lexical, canonical: canonicalizeAccessPath(lexical) };
  });
  credentialStoreCache = { home, at: now, stores };
  return stores;
}

/** Plain containment on already-resolved paths, folded the way the platform's filesystem compares names. */
function isResolvedPathWithin(parentPath: string, candidatePath: string): boolean {
  return isFilesystemPathInside(parentPath, candidatePath);
}

/**
 * The credential store (~/.ssh, ~/.aws, Keychains, browser profiles, ...)
 * holding a path, checked on both its spelling and its canonical target.
 */
export function findCredentialStore(
  requestedPath: string,
  resolvedPath: string,
): string | undefined {
  for (const store of credentialStoreLocations()) {
    if (
      isResolvedPathWithin(store.canonical, resolvedPath) ||
      isResolvedPathWithin(store.lexical, requestedPath)
    ) {
      return store.canonical;
    }
  }
  return undefined;
}

/**
 * A credential store opens only to a grant made on the store itself or on a
 * folder inside it, and only for paths under that grant. A grant that merely
 * contains the store, such as a workspace at the home folder, does not count.
 */
function isCredentialPathExplicitlyGranted(
  store: string,
  resolvedPath: string,
  grants: readonly string[],
): boolean {
  return grants.some(
    (grant) => isAccessPathWithin(store, grant) && isAccessPathWithin(grant, resolvedPath),
  );
}

function normalizeMacPathAlias(value: string): string {
  return value
    .replace(/^\/private\/var(?=\/|$)/, "/var")
    .replace(/^\/private\/tmp(?=\/|$)/, "/tmp");
}

export function preserveLexicalMacAlias(requestedPath: string, canonicalPath: string): string {
  return normalizeMacPathAlias(requestedPath) === normalizeMacPathAlias(canonicalPath)
    ? requestedPath
    : canonicalPath;
}

function operationRequiresWorkspacePermission(
  operation: AccessFilesystemOperation,
): "read" | "write" | "delete" {
  return operation;
}

function hasWorkspacePermission(
  permissions: Workspace["permissions"],
  operation: AccessFilesystemOperation,
): boolean {
  const current = permissions[operation];
  if (typeof current === "boolean") return current;

  // A few older callers and persisted test fixtures still use the pre-profile
  // names. Keep them as a compatibility read without weakening the typed
  // WorkspacePermissions contract used by new code.
  const legacyKey =
    `${operation === "read" ? "fileRead" : operation === "write" ? "fileWrite" : "fileDelete"}` as
      | "fileRead"
      | "fileWrite"
      | "fileDelete";
  return (permissions as Workspace["permissions"] & Record<string, unknown>)[legacyKey] === true;
}

/**
 * Read the filesystem-scope marker with a compatibility fallback for
 * workspaces persisted before `accessFilesystemScoped` was introduced. A
 * domain-only profile may set `accessProfileScoped` without owning a finite
 * filesystem boundary, so the legacy flag alone is intentionally not enough.
 */
export function hasEffectiveFilesystemScope(
  workspacePath: string,
  permissions: Workspace["permissions"],
): boolean {
  if (permissions.accessFilesystemScoped === true) return true;
  if ((permissions.accessFilesystemRules || []).length > 0) return true;
  if (permissions.accessProfileScoped !== true) return false;

  const workspaceRoot = canonicalizeAccessPath(workspacePath);
  return (permissions.accessWorkspaceRoots || []).some(
    (root) => resolveWorkspacePolicyPath(workspacePath, root) !== workspaceRoot,
  );
}

/**
 * Evaluate the complete workspace/profile filesystem boundary for a path.
 * Tool implementations should use this instead of checking only
 * `unrestrictedFileAccess` or `allowedPaths`; those legacy flags do not carry
 * profile deny rules or symlink semantics by themselves.
 */
export function evaluateWorkspaceFilesystemAccess(
  workspace: Pick<Workspace, "path" | "permissions"> & Partial<Pick<Workspace, "isTemp">>,
  rawPath: string,
  operation: AccessFilesystemOperation,
  options: WorkspaceFilesystemAccessOptions = {},
): WorkspaceFilesystemAccessResult {
  const normalizedRawPath = expandHomeShortcutPath(rawPath);
  const requestedPath = nodePath.isAbsolute(normalizedRawPath)
    ? nodePath.resolve(normalizedRawPath)
    : nodePath.resolve(workspace.path, normalizedRawPath);
  const resolvedPath = resolveAccessControlledPath(workspace.path, rawPath);
  const operationPath = preserveLexicalMacAlias(requestedPath, resolvedPath);
  const permissions = workspace.permissions || ({} as Workspace["permissions"]);
  const filesystemScoped = hasEffectiveFilesystemScope(workspace.path, permissions);
  if (permissions.accessProfileUnavailable === true) {
    return { decision: "deny", path: operationPath, reason: "access_profile_unavailable" };
  }
  const rules = (permissions.accessFilesystemRules || []).map((rule) => ({
    ...rule,
    path: resolveWorkspacePolicyPath(workspace.path, rule.path),
  }));
  const ruleDecision = evaluateAccessFilesystemRules(rules, resolvedPath, operation);

  // The memory repo is app-owned and independent of the workspace and the profile (design
  // §6.4). Only MemoryRepoService writes it, so every mutation is a hard `protected_path`
  // boundary, even when the workspace (say, the home folder) contains it or a profile rule
  // grants writes. Its `.git` keeps forgotten lines in history and is never read either.
  // A read needs the task's memory repo layer; a profile deny rule still wins.
  const memoryRepoPlace = classifyMemoryRepoPath(requestedPath, resolvedPath);
  if (memoryRepoPlace !== "outside") {
    if (operation !== "read" || memoryRepoPlace === "repo_git") {
      return { decision: "deny", path: operationPath, reason: "protected_path" };
    }
    if (ruleDecision === "deny") {
      return { decision: "deny", path: operationPath, reason: "profile_filesystem_denied" };
    }
    // A bot's own memory (`bots/<name>.md`) is read by that bot's tasks only.
    if (isOtherBotMemoryPath(requestedPath, resolvedPath)) {
      return { decision: "deny", path: operationPath, reason: "memory_repo_unavailable" };
    }
    // A swarm member without the memoryRepo layer reads its own swarm folder only.
    return isMemoryRepoReadAllowed() || isWithinReadableSwarmFolder(requestedPath, resolvedPath)
      ? { decision: "allow", path: operationPath, reason: "memory_repo_read" }
      : { decision: "deny", path: operationPath, reason: "memory_repo_unavailable" };
  }

  if (ruleDecision === "deny") {
    return { decision: "deny", path: operationPath, reason: "profile_filesystem_denied" };
  }

  // System locations are a hard mutation boundary. Check this before legacy
  // unrestricted access or one-shot external approval so a protected target
  // is never presented as an approvable file operation.
  if (operation !== "read" && isProtectedFilesystemPath(resolvedPath)) {
    return { decision: "deny", path: operationPath, reason: "protected_path" };
  }

  // In-workspace policy and git-hook locations are the same kind of hard
  // boundary: they govern tool permissions or execute on commit. Both the
  // canonical and the lexical path are checked so a symlink pointing into
  // `.git/` cannot launder the write.
  if (
    operation !== "read" &&
    (isProtectedWorkspacePath(workspace.path, resolvedPath, {
      allowRuntimeOwned: options.internalRuntimeStorageWrite === true,
    }) ||
      isProtectedWorkspacePath(workspace.path, operationPath, {
        allowRuntimeOwned: options.internalRuntimeStorageWrite === true,
      }))
  ) {
    return { decision: "deny", path: operationPath, reason: "protected_path" };
  }

  const requiredPermission = operationRequiresWorkspacePermission(operation);
  if (!hasWorkspacePermission(permissions, requiredPermission)) {
    return {
      decision: "deny",
      path: operationPath,
      reason: `workspace_${requiredPermission}_disabled`,
    };
  }

  // Credential stores are a hard boundary too: a workspace at the home folder,
  // Full access, a broad profile rule or a one-shot external approval does not
  // open ~/.ssh or a keychain. Only a grant on the store itself does.
  const credentialStore = findCredentialStore(requestedPath, resolvedPath);
  if (credentialStore) {
    const grants = [
      workspace.path,
      ...(permissions.accessWorkspaceRoots || []),
      ...(filesystemScoped ? [] : permissions.allowedPaths || []),
      // A read rule on the store opens it for reads only.
      ...rules
        .filter(
          (rule) => rule.access === "write" || (rule.access === "read" && operation === "read"),
        )
        .map((rule) => rule.path),
    ].map((grant) => resolveWorkspacePolicyPath(workspace.path, grant));
    if (!isCredentialPathExplicitlyGranted(credentialStore, resolvedPath, grants)) {
      return { decision: "deny", path: operationPath, reason: "credential_store" };
    }
  }

  if (ruleDecision === "allow") {
    return { decision: "allow", path: operationPath, reason: "profile_filesystem_allow" };
  }

  const workspaceRoot = canonicalizeAccessPath(workspace.path);
  if (isAccessPathWithin(workspaceRoot, resolvedPath)) {
    return { decision: "allow", path: operationPath, reason: "workspace_path" };
  }

  if (permissions.unrestrictedFileAccess === true) {
    return { decision: "allow", path: operationPath, reason: "unrestricted_file_access" };
  }

  // Temporary workspaces historically allow scratch files outside their
  // generated directory. Keep that compatibility only when no explicit
  // profile scope is present; a profile deny/root rule must still constrain a
  // temporary workspace.
  if (
    (workspace as Pick<Workspace, "isTemp">).isTemp === true &&
    rules.length === 0 &&
    (permissions.accessWorkspaceRoots || []).length === 0 &&
    !permissions.accessProfileId &&
    !filesystemScoped
  ) {
    return { decision: "allow", path: operationPath, reason: "temporary_workspace" };
  }

  const explicitlyAllowedRoots = [
    ...(filesystemScoped ? [] : permissions.allowedPaths || []),
    ...(permissions.accessWorkspaceRoots || []),
  ].map((root) => resolveWorkspacePolicyPath(workspace.path, root));
  if (explicitlyAllowedRoots.some((root) => isAccessPathWithin(root, resolvedPath))) {
    return { decision: "allow", path: operationPath, reason: "explicit_file_root" };
  }

  // A directory-backed skill the task applied may read its own plugin pack (references,
  // scripts, assets next to its SKILL.md). Read-only and app-loaded packs only; profile deny
  // rules and a disabled read capability were checked above and still win.
  if (operation === "read" && isSkillPackReadAllowed(requestedPath, resolvedPath)) {
    return { decision: "allow", path: operationPath, reason: "applied_skill_pack_read" };
  }

  // A named profile with a finite filesystem boundary must not fall through
  // to legacy unrestricted access or a fresh external-file approval. The
  // approval UI can authorize a plain workspace boundary crossing, but it is
  // never allowed to widen an explicit profile scope.
  if (filesystemScoped) {
    return { decision: "deny", path: operationPath, reason: "profile_filesystem_outside" };
  }

  if (options.externalApprovalGranted) {
    return { decision: "allow", path: operationPath, reason: "external_approval" };
  }

  return { decision: "deny", path: operationPath, reason: "outside_workspace" };
}

/**
 * Resolve a filesystem operation and, only for a plain workspace boundary
 * crossing, offer a one-shot external-file approval. Profile denies,
 * unavailable profiles, disabled capabilities, and protected mutation paths
 * remain hard denials and never become prompts.
 */
export async function resolveWorkspaceFilesystemAccessWithApproval(
  workspace: Pick<Workspace, "path" | "permissions"> & Partial<Pick<Workspace, "isTemp">>,
  rawPath: string,
  operation: AccessFilesystemOperation,
  label = "path",
  handlers: WorkspaceFilesystemApprovalHandlers = {},
): Promise<WorkspaceFilesystemAccessWithApprovalResult> {
  const [result] = await resolveWorkspaceFilesystemAccessesWithApproval(
    workspace,
    [{ rawPath, operation, label }],
    handlers,
  );
  return result;
}

/**
 * Resolve a filesystem operation that may touch multiple paths.  A rename or
 * copy can cross the workspace boundary at both ends, but the user should see
 * one scoped request describing the complete operation.  Each target is still
 * canonicalized and checked independently before and after that request.
 */
export async function resolveWorkspaceFilesystemAccessesWithApproval(
  workspace: Pick<Workspace, "path" | "permissions"> & Partial<Pick<Workspace, "isTemp">>,
  requests: readonly WorkspaceFilesystemAccessRequest[],
  handlers: WorkspaceFilesystemApprovalHandlers = {},
): Promise<WorkspaceFilesystemAccessWithApprovalResult[]> {
  if (requests.length === 0) return [];

  const initial = requests.map((request) => {
    const candidate = resolveAccessControlledPath(workspace.path, request.rawPath);
    const access = evaluateWorkspaceFilesystemAccess(workspace, candidate, request.operation);
    return {
      request,
      candidate,
      // Capture this before yielding to the approval handler.  Re-canonicalizing
      // `candidate` after the await would follow a newly installed symlink and
      // make the replacement look like the originally approved target.
      canonicalCandidate: canonicalizeAccessPath(candidate),
      access,
      external: access.reason === "outside_workspace",
      approved: false,
    };
  });
  // A hard denial anywhere in the operation (profile, protected path,
  // disabled capability, unavailable profile) must not be diluted by an
  // approval for another path.
  if (initial.some((item) => item.access.decision !== "allow" && !item.external)) {
    return initial.map(({ access }) => ({ ...access, externalApprovalGranted: false }));
  }
  const external = initial.filter((item) => item.external);
  if (external.length === 0) {
    return initial.map(({ access }) => ({ ...access, externalApprovalGranted: false }));
  }

  const missing: typeof external = [];
  for (const item of external) {
    item.approved = handlers.consume?.(item.candidate, item.request.operation) === true;
    if (!item.approved) missing.push(item);
  }

  if (missing.length > 0 && handlers.request) {
    const first = missing[0];
    const pathOperations = missing.map((item) => ({
      path: item.candidate,
      operation: item.request.operation,
    }));
    const approved = await handlers.request({
      path: first.candidate,
      operation: first.request.operation,
      label: first.request.label || "path",
      paths: pathOperations.map(({ path }) => path),
      pathOperations,
    });
    if (approved) {
      for (const item of missing) {
        // Consume the exact canonical one-shot grant when the daemon exposes
        // it.  The broker decision remains the authority for this operation;
        // consuming here prevents replay by another filesystem call.
        handlers.consume?.(item.candidate, item.request.operation);
        item.approved = true;
      }
    }
  }

  return initial.map((item) => {
    let currentCandidate: string;
    try {
      currentCandidate = resolveAccessControlledPath(workspace.path, item.request.rawPath);
    } catch {
      return {
        ...pathChangedAfterApproval(item),
        externalApprovalGranted: false,
      };
    }

    // The approval callback yields to another actor.  Re-resolve every path,
    // including paths that were initially inside the workspace, before any
    // grant is returned.  Otherwise a workspace file can be rebound through a
    // symlink while approval for a different external path is pending.
    if (!hasSameBoundCanonicalAccessPath(item.canonicalCandidate, currentCandidate)) {
      return {
        ...pathChangedAfterApproval(item),
        externalApprovalGranted: false,
      };
    }

    const currentAccess = evaluateWorkspaceFilesystemAccess(
      workspace,
      currentCandidate,
      item.request.operation,
    );
    if (!item.external) {
      if (currentAccess.decision !== "allow") {
        return { ...currentAccess, externalApprovalGranted: false };
      }
      return { ...currentAccess, externalApprovalGranted: false };
    }

    if (!item.approved) {
      return { ...currentAccess, externalApprovalGranted: false };
    }
    const granted = evaluateWorkspaceFilesystemAccess(
      workspace,
      currentCandidate,
      item.request.operation,
      { externalApprovalGranted: true },
    );
    return {
      ...granted,
      externalApprovalGranted: granted.decision === "allow",
    };
  });
}

export function assertWorkspaceFilesystemAccess(
  workspace: Pick<Workspace, "path" | "permissions">,
  rawPath: string,
  operation: AccessFilesystemOperation,
  label = "path",
  options: WorkspaceFilesystemAccessOptions = {},
): string {
  const result = evaluateWorkspaceFilesystemAccess(workspace, rawPath, operation, options);
  if (result.decision !== "allow") {
    throw new Error(`Access denied for ${label} "${rawPath}": ${result.reason}`);
  }
  return result.path;
}

export async function assertWorkspaceFilesystemAccessWithApproval(
  workspace: Pick<Workspace, "path" | "permissions"> & Partial<Pick<Workspace, "isTemp">>,
  rawPath: string,
  operation: AccessFilesystemOperation,
  label = "path",
  handlers: WorkspaceFilesystemApprovalHandlers = {},
): Promise<string> {
  const result = await resolveWorkspaceFilesystemAccessWithApproval(
    workspace,
    rawPath,
    operation,
    label,
    handlers,
  );
  if (result.decision !== "allow") {
    throw new Error(`Access denied for ${label} "${rawPath}": ${result.reason}`);
  }
  return result.path;
}

/** Validate a filesystem input that must already exist and be a regular file. */
export function assertWorkspaceReadableFileAccess(
  workspace: Pick<Workspace, "path" | "permissions" | "isTemp">,
  rawPath: string,
  label = "file input",
): string {
  const checkedPath = assertWorkspaceFilesystemAccess(workspace, rawPath, "read", label);
  let resolvedPath: string;
  try {
    resolvedPath = nodeFs.realpathSync.native
      ? nodeFs.realpathSync.native(checkedPath)
      : nodeFs.realpathSync(checkedPath);
  } catch {
    throw new Error(`${label} does not exist: ${rawPath}`);
  }
  const resolved = assertWorkspaceFilesystemAccess(workspace, resolvedPath, "read", label);
  let stats: nodeFs.Stats;
  try {
    stats = nodeFs.statSync(resolved);
  } catch {
    throw new Error(`${label} does not exist: ${rawPath}`);
  }
  if (!stats.isFile()) throw new Error(`${label} is not a file: ${rawPath}`);
  return resolved;
}

/** The access profile allows the path, but there is no regular file to read at it. */
export class FileInputError extends Error {
  constructor(
    readonly problem: "missing" | "not_a_file",
    message: string,
  ) {
    super(message);
    this.name = "FileInputError";
  }
}

/** Validate an existing regular file after applying the external approval path. */
export async function assertWorkspaceReadableFileAccessWithApproval(
  workspace: Pick<Workspace, "path" | "permissions" | "isTemp">,
  rawPath: string,
  label = "file input",
  handlers: WorkspaceFilesystemApprovalHandlers = {},
): Promise<string> {
  const access = await resolveWorkspaceFilesystemAccessWithApproval(
    workspace,
    rawPath,
    "read",
    label,
    handlers,
  );
  if (access.decision !== "allow") {
    throw new Error(`Access denied for ${label} "${rawPath}": ${access.reason}`);
  }

  // `access.path` is the canonical identity captured by the approval helper;
  // keep this value immutable while checking the file below.
  const approvedCanonicalPath = access.path;
  let resolvedPath: string;
  try {
    resolvedPath = nodeFs.realpathSync.native
      ? nodeFs.realpathSync.native(access.path)
      : nodeFs.realpathSync(access.path);
  } catch {
    throw new FileInputError("missing", `${label} does not exist: ${rawPath}`);
  }
  if (!hasSameBoundCanonicalAccessPath(approvedCanonicalPath, resolvedPath)) {
    throw new Error(`${label} changed while awaiting approval: ${rawPath}`);
  }

  const resolved = evaluateWorkspaceFilesystemAccess(workspace, resolvedPath, "read", {
    externalApprovalGranted: access.externalApprovalGranted,
  });
  if (resolved.decision !== "allow") {
    throw new Error(`Access denied for ${label} "${rawPath}": ${resolved.reason}`);
  }

  let stats: nodeFs.Stats;
  try {
    stats = nodeFs.statSync(resolved.path);
  } catch {
    throw new FileInputError("missing", `${label} does not exist: ${rawPath}`);
  }
  if (!stats.isFile()) {
    throw new FileInputError("not_a_file", `${label} is not a file: ${rawPath}`);
  }
  return resolved.path;
}
