import * as os from "node:os";
import * as path from "node:path";
import type {
  PermissionPromptActionOption,
  PermissionRule,
  PermissionRuleScope,
  Workspace,
} from "../../../shared/types";
import { VISUAL_ANALYSIS_TOOLS, isVisualAnalysisTool } from "../../../shared/visual-consent";
import {
  evaluateWorkspaceFilesystemAccess,
  isAccessPathWithin,
  resolveAccessControlledPath,
} from "../../security/access-profile-paths";
import { isVisualAnalysisConsentRequest } from "../visual-consent-policy";

/**
 * Standing consent to look at pictures and PDF pages: an allow rule for a whole visual tool,
 * saved by "Always allow" for one workspace or made from the setting for every workspace.
 *
 * It answers one question only, "may this file go to the model provider?". Whether the task may
 * read the file stays with the filesystem boundary, so the rule steps aside wherever this
 * question is the only thing between the task and a file outside the workspace.
 */
export function visualConsentScopes(): PermissionRuleScope[] {
  return VISUAL_ANALYSIS_TOOLS.map((toolName) => ({
    kind: "tool",
    toolName,
    // The effect class is what lets a rule cover an export; one without it never does.
    effectClass: "data_export",
  }));
}

export function isStandingVisualConsent(rule: PermissionRule | undefined): boolean {
  return (
    rule?.effect === "allow" &&
    rule.scope.kind === "tool" &&
    isVisualAnalysisTool(rule.scope.toolName)
  );
}

interface VisualConsentRequest {
  workspace: Workspace;
  toolName: string;
  toolInput?: unknown;
  path?: string | null;
  approvalType?: string;
  rules: PermissionRule[];
}

/** The file as the tool will be given it, and as the request names it when that differs. */
function requestedPaths(request: Pick<VisualConsentRequest, "path" | "toolInput">): string[] {
  const input = request.toolInput as Record<string, unknown> | null | undefined;
  return [request.path, input?.path].filter(
    (value): value is string => typeof value === "string" && Boolean(value.trim()),
  );
}

const NAMED_READ_GRANTS = new Set([
  "workspace_path",
  // Folders the person named in the workspace or the access profile.
  "explicit_file_root",
  "profile_filesystem_allow",
  // Full access: the person let the task read any file. Credential stores stay refused.
  "unrestricted_file_access",
]);

/**
 * Whether something other than this consent decides about the file: the person's own choice
 * (the workspace, a folder they named, Full access), or the tool, which refuses the file or asks
 * for file access itself. Reads the app allows for its own reasons, such as those of an old
 * temporary workspace or a skill pack, are not such a choice.
 */
function fileHasItsOwnBoundary(workspace: Workspace, rawPath: string): boolean {
  try {
    const access = evaluateWorkspaceFilesystemAccess(workspace, rawPath, "read");
    return access.decision === "deny" || NAMED_READ_GRANTS.has(access.reason);
  } catch {
    return false;
  }
}

function coversRequestedFile(
  request: Pick<VisualConsentRequest, "workspace" | "path" | "toolInput">,
): boolean {
  return requestedPaths(request).every((rawPath) =>
    fileHasItsOwnBoundary(request.workspace, rawPath),
  );
}

/**
 * A rule's path compared with the real file, so a deny or ask saved for one spelling (a link,
 * other letter case, `~`) also holds the standing consent back for another.
 */
function pathRuleReaches(
  rulePath: string,
  request: Pick<VisualConsentRequest, "workspace" | "path" | "toolInput">,
): boolean {
  // Rule paths saved from `~/a.png` were stored under the workspace folder.
  const homePrefix = path.join(path.resolve(request.workspace.path), "~") + path.sep;
  const locations = rulePath.startsWith(homePrefix)
    ? [rulePath, path.join(os.homedir(), rulePath.slice(homePrefix.length))]
    : [rulePath];
  return requestedPaths(request).some((rawPath) => {
    try {
      const file = resolveAccessControlledPath(request.workspace.path, rawPath);
      return locations.some((location) => isAccessPathWithin(location, file));
    } catch {
      return true;
    }
  });
}

/** A rule that keeps the standing consent from answering: any deny, or an ask for this file. */
function holdsConsentBack(rule: PermissionRule, request: VisualConsentRequest): boolean {
  const { effect, scope } = rule;
  if (effect === "allow") return false;
  if (scope.kind === "tool") return effect === "deny" && scope.toolName === request.toolName;
  return (
    scope.kind === "path" &&
    (!scope.toolName || scope.toolName === request.toolName) &&
    pathRuleReaches(scope.path, request)
  );
}

/** Whether standing consent may answer this request at all; other rules are not affected. */
export function standingVisualConsentApplies(request: VisualConsentRequest): boolean {
  return (
    // Reading a file outside the workspace is asked by the same tools, as another question.
    isVisualAnalysisConsentRequest(request.toolName, request.approvalType) &&
    !request.rules.some((rule) => holdsConsentBack(rule, request)) &&
    coversRequestedFile(request)
  );
}

const MAX_WORKSPACE_NAME_LENGTH = 60;

function workspaceLabel(workspace: Workspace): string {
  const name = String(workspace.name || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name || workspace.isTemp) return "this workspace";
  return name.length > MAX_WORKSPACE_NAME_LENGTH
    ? `${name.slice(0, MAX_WORKSPACE_NAME_LENGTH - 1)}…`
    : name;
}

/**
 * "Always allow" on a picture or PDF covers both tools for the whole workspace. The option says
 * so in words, and carries the rules it saves: the request's own scope stays the exact file.
 */
export function withVisualConsentCoverage(
  request: Pick<
    VisualConsentRequest,
    "workspace" | "toolName" | "toolInput" | "path" | "approvalType"
  >,
  options: PermissionPromptActionOption[],
): PermissionPromptActionOption[] {
  if (!isVisualAnalysisConsentRequest(request.toolName, request.approvalType)) return options;
  if (!options.some((option) => option.action === "allow_workspace")) return options;
  const label = workspaceLabel(request.workspace);
  const wide = coversRequestedFile(request);
  // For the wording only; evaluateWorkspaceFilesystemAccess decides about each file.
  const opensAnyFile = request.workspace.permissions?.unrestrictedFileAccess === true;
  return options.map((option) =>
    option.action !== "allow_workspace"
      ? option
      : wide
        ? {
            ...option,
            scopes: visualConsentScopes(),
            coverage: opensAnyFile
              ? `all pictures and PDF pages that tasks in ${label} look at, also outside the workspace.`
              : `all pictures and PDF pages that tasks in ${label} look at. ` +
                "Files outside the workspace can still ask first.",
          }
        : { ...option, coverage: `only this file, because it is outside ${label}.` },
  );
}
