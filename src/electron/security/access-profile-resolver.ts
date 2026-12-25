import * as nodePath from "node:path";
import type {
  AccessProfileDefinition,
  AccessProfileId,
  AccessSandboxMode,
} from "../../shared/access-profiles";
import {
  BUILTIN_ACCESS_PROFILE_IDS,
  INVALID_ACCESS_LIMIT_ID,
  getLegacyPermissionModeForAccessProfile,
  accessCeilingsOf,
  narrowAccessProfileToCeiling,
  hasAccessProfileFilesystemScope,
  hasAccessProfileScope,
  isFullAccessProfile,
  isRestrictedAccessProfile,
  resolveAccessProfileDefinition,
  resolveAccessProfileDefinitionWithStatus,
} from "../../shared/access-profiles";
import type {
  AgentConfig,
  PermissionMode,
  PermissionSettingsData,
  Task,
  Workspace,
  WorkspacePermissions,
} from "../../shared/types";
import { taskAgentConfigForCreation } from "../../shared/security/task-entrypoint";
import type { AdminPolicies } from "../admin/policies";
import { isReadOnlyWorkerRole, resolveWorkerRoleKind } from "../agent/runtime/worker-role-registry";

export interface EffectiveAccessProfile {
  id: AccessProfileId;
  /** Undefined when a legacy task has not selected a named profile. */
  requestedId?: AccessProfileId;
  definition: AccessProfileDefinition;
  permissionMode: PermissionMode;
  sandboxMode: AccessSandboxMode;
  requiresSandbox: boolean;
  shellEnabled: boolean;
  networkEnabled: boolean;
  adminConstrained: boolean;
  /** True when the requested named profile could not be resolved safely. */
  profileUnavailable: boolean;
  /**
   * True when an agent's access limit applies. Its definition is then authoritative even
   * for an older task without a named profile, so the limit's own rules reach the workspace.
   */
  accessLimited?: boolean;
  /** True when the task can't run because an access limit is missing or can't be combined. */
  accessLimitUnavailable?: boolean;
  /** True when a named profile has a finite filesystem or domain boundary. */
  profileScoped: boolean;
  /** True when a named profile has a finite filesystem boundary. */
  filesystemScoped: boolean;
  /** A verifier whose picture tools may reach the model provider; all other network is off. */
  visualAnalysisAllowed?: boolean;
  constraintReason?: string;
}

/**
 * Attach the configured named profile to a newly-created task unless the
 * caller explicitly selected a profile or supplied a legacy permission
 * override. This keeps the default profile authoritative for modern task
 * creation while preserving the behavior of older callers and persisted
 * tasks that still use permissionMode/shellAccess.
 */
export function applyDefaultAccessProfile(
  agentConfig: AgentConfig | undefined,
  settings: PermissionSettingsData,
): AgentConfig | undefined {
  return taskAgentConfigForCreation(agentConfig, settings);
}

interface ResolveAccessProfileInput {
  task?: Pick<Task, "agentConfig"> & Partial<Pick<Task, "workerRole" | "source">>;
  workspace?: Pick<Workspace, "permissions" | "path">;
  settings?: PermissionSettingsData;
  adminPolicies?: AdminPolicies;
}

const LEGACY_PERMISSION_MODES = new Set<PermissionMode>([
  "default",
  "plan",
  "dangerous_only",
  "accept_edits",
  "dont_ask",
  "bypass_permissions",
]);

function getRequestedProfileId(
  task: ResolveAccessProfileInput["task"],
  settings: PermissionSettingsData,
): AccessProfileId {
  const taskProfileId = task?.agentConfig?.accessProfileId;
  if (typeof taskProfileId === "string" && taskProfileId.trim()) {
    return taskProfileId.trim();
  }

  if (
    typeof settings.defaultAccessProfileId === "string" &&
    settings.defaultAccessProfileId.trim()
  ) {
    return settings.defaultAccessProfileId.trim();
  }

  return settings.defaultPermissionAccess === "full"
    ? BUILTIN_ACCESS_PROFILE_IDS.fullAccess
    : BUILTIN_ACCESS_PROFILE_IDS.askForApproval;
}

function getLegacyMode(task: ResolveAccessProfileInput["task"]): PermissionMode | undefined {
  const value = task?.agentConfig?.permissionMode;
  return typeof value === "string" && LEGACY_PERMISSION_MODES.has(value) ? value : undefined;
}

function chooseAdminFallbackMode(
  requested: PermissionMode,
  policies: AdminPolicies | undefined,
): PermissionMode {
  const allowed = policies?.runtime.allowedPermissionModes || [];
  if (allowed.length === 0 || allowed.includes(requested)) return requested;
  return (
    allowed.find((mode) => mode === "default") ||
    allowed.find((mode) => mode === "dangerous_only") ||
    allowed[0] ||
    "default"
  );
}

function profileForMode(mode: PermissionMode): AccessProfileDefinition {
  if (mode === "bypass_permissions") {
    return resolveAccessProfileDefinition(BUILTIN_ACCESS_PROFILE_IDS.fullAccess);
  }
  if (mode === "plan") {
    return {
      ...resolveAccessProfileDefinition(BUILTIN_ACCESS_PROFILE_IDS.askForApproval),
      id: "legacy_plan",
      label: "Legacy plan mode",
      description: "Read-only compatibility mode.",
      sandbox: "read-only",
      network: "disabled",
    };
  }
  return resolveAccessProfileDefinition(BUILTIN_ACCESS_PROFILE_IDS.askForApproval);
}

function unavailableProfileForId(
  profileId: AccessProfileId,
  status: "missing" | "invalid",
): AccessProfileDefinition {
  return {
    id: profileId,
    label: "Unavailable access profile",
    description:
      status === "missing"
        ? "The selected access profile no longer exists. Execution is limited until a valid profile is selected."
        : "The selected access profile is invalid. Execution is limited until the profile is repaired or replaced.",
    sandbox: "read-only",
    approval: "on-request",
    reviewer: "user",
    network: "disabled",
    shellAccess: false,
    workspaceRoots: ["."],
  };
}

export function resolveEffectiveAccessProfile(
  input: ResolveAccessProfileInput = {},
): EffectiveAccessProfile {
  const settings: PermissionSettingsData = input.settings || {
    version: 1,
    defaultMode: "dangerous_only",
    defaultShellEnabled: false,
    defaultPermissionAccess: "default",
    defaultAccessProfileId: BUILTIN_ACCESS_PROFILE_IDS.askForApproval,
    accessProfiles: [],
    rules: [],
  };
  const explicitProfile =
    typeof input.task?.agentConfig?.accessProfileId === "string" &&
    input.task.agentConfig.accessProfileId.trim().length > 0;
  // A task object without a named profile may be an older persisted task. Do
  // not let a newly configured default profile rewrite its legacy permission
  // mode or silently turn on command tools for that task.
  const legacyTaskWithoutProfile = Boolean(input.task) && !explicitProfile;
  const requestedId = legacyTaskWithoutProfile
    ? undefined
    : getRequestedProfileId(input.task, settings);
  const hasConfiguredDefaultProfile =
    !legacyTaskWithoutProfile &&
    typeof settings.defaultAccessProfileId === "string" &&
    settings.defaultAccessProfileId.trim();
  const profileResolution = resolveAccessProfileDefinitionWithStatus(
    requestedId,
    settings.accessProfiles || [],
  );
  let profileUnavailable =
    !legacyTaskWithoutProfile &&
    (explicitProfile || Boolean(hasConfiguredDefaultProfile)) &&
    profileResolution.status !== "resolved";
  let definition =
    profileUnavailable && profileResolution.status !== "resolved"
      ? unavailableProfileForId(profileResolution.profileId, profileResolution.status)
      : profileResolution.definition || resolveAccessProfileDefinition(requestedId);
  const legacyMode = getLegacyMode(input.task);
  const inheritedLegacyMode =
    !explicitProfile && !hasConfiguredDefaultProfile && !legacyMode
      ? settings.defaultMode
      : undefined;
  let permissionMode: PermissionMode = explicitProfile
    ? getLegacyPermissionModeForAccessProfile(definition)
    : (legacyMode ?? inheritedLegacyMode ?? getLegacyPermissionModeForAccessProfile(definition));
  if (!explicitProfile && legacyMode === "bypass_permissions") {
    definition = profileForMode("bypass_permissions");
  } else if (!explicitProfile && legacyMode === "plan") {
    definition = profileForMode("plan");
  } else if (!explicitProfile && inheritedLegacyMode) {
    definition = profileForMode(inheritedLegacyMode);
  }
  let adminConstrained = false;
  let constraintReason: string | undefined;

  // A custom profile that declares a scoped boundary cannot safely use the
  // unsandboxed danger-full-access path: persistent shell commands and some
  // native helpers would otherwise bypass its path/domain rules. Preserve its
  // approval choice, but force the execution boundary to workspace-write so
  // the selected scope remains authoritative.
  if (definition.sandbox === "danger-full-access" && hasAccessProfileScope(definition)) {
    definition = { ...definition, sandbox: "workspace-write" };
    adminConstrained = true;
    constraintReason = "Scoped access rules require a sandboxed execution boundary.";
  }

  if (
    input.adminPolicies?.runtime.requireSandboxForShell === true &&
    isFullAccessProfile(definition) &&
    (input.task?.agentConfig?.shellAccess === true || definition.shellAccess !== false)
  ) {
    definition = profileForMode("default");
    permissionMode = "default";
    adminConstrained = true;
    constraintReason = "Administrator requires OS sandboxing for shell execution.";
  }

  const adminMode = chooseAdminFallbackMode(permissionMode, input.adminPolicies);
  if (adminMode !== permissionMode) {
    permissionMode = adminMode;
    definition = profileForMode(adminMode);
    adminConstrained = true;
    constraintReason = "Requested permission mode is blocked by administrator policy.";
  }

  // An agent's "May do alone" limit, stamped on its tasks by the daemon, and the limits a
  // task inherits from the sessions that started it are ceilings: the task keeps its own
  // profile when it is within all of them and is narrowed otherwise, never widened. A limit
  // that does not resolve, is malformed, or can't be combined with the task's folder or site
  // rules fails closed, like a missing task profile.
  const ceilings = accessCeilingsOf(input.task?.agentConfig);
  let accessLimited = false;
  let accessLimitUnavailable = false;
  let limitDisablesNetwork = false;
  for (const rawCeiling of ceilings) {
    accessLimited = true;
    const rawId = typeof rawCeiling === "string" ? rawCeiling.trim() : "";
    // The placeholder for a malformed limit never resolves, even if a profile shares its name.
    const ceilingId = rawId === INVALID_ACCESS_LIMIT_ID ? "" : rawId;
    const ceiling = ceilingId
      ? resolveAccessProfileDefinitionWithStatus(ceilingId, settings.accessProfiles || [])
      : undefined;
    const narrowed =
      ceiling?.status === "resolved" && ceiling.definition
        ? narrowAccessProfileToCeiling(definition, ceiling.definition)
        : null;
    if (!narrowed) {
      definition = unavailableProfileForId(
        ceilingId || INVALID_ACCESS_LIMIT_ID,
        ceiling?.status === "invalid" ? "invalid" : "missing",
      );
      profileUnavailable = true;
      accessLimitUnavailable = true;
      adminConstrained = true;
      constraintReason = [
        constraintReason,
        ceiling?.status === "resolved"
          ? "This agent's access limit and the session's access have different folder or site rules, so they can't be combined safely."
          : "This agent's access limit is no longer available.",
      ]
        .filter(Boolean)
        .join(" ");
      break;
    }
    if (ceiling?.definition?.network === "disabled") limitDisablesNetwork = true;
    if (narrowed !== definition) {
      definition = narrowed;
      adminConstrained = true;
      constraintReason = [
        constraintReason,
        "This agent's access limit allows less than the session asked for.",
      ]
        .filter(Boolean)
        .join(" ");
    }
  }
  if (accessLimited) {
    // A limited session is governed by its narrowed definition, as a named profile (so the
    // limit's own rules reach the workspace). An older session without a named profile kept
    // asking before writes and commands in its legacy mode; it keeps asking under the limit.
    if (
      !explicitProfile &&
      !hasConfiguredDefaultProfile &&
      permissionMode !== "bypass_permissions" &&
      !accessLimitUnavailable &&
      !(definition.approval === "never" && definition.sandbox !== "danger-full-access")
    ) {
      definition = { ...definition, approval: "untrusted" };
    }
    permissionMode = getLegacyPermissionModeForAccessProfile(definition);
    // "never" only means "allow without asking" with full access. Under a sandbox it denies
    // every ask, which must not read as an explicit no-ask authority elsewhere.
    if (permissionMode === "bypass_permissions" && !isFullAccessProfile(definition)) {
      permissionMode = "default";
    }
  }

  // Researcher/verifier roles and internal read-only helpers are a separate
  // trust boundary from the task that requested them. Check the persisted role
  // directly because older saved researcher tasks do not have readOnlyExecution.
  // Apply the read-only profile after ordinary profile/admin resolution so an
  // inherited full-access or custom approval profile cannot re-enable writes,
  // shell, network, or dynamically-discovered MCP tools. Preserve only the
  // caller's explicit filesystem/domain scope; widening that scope would make
  // the role boundary unsafe for custom profiles.
  let visualAnalysisAllowed = false;
  if (
    // Team work item lanes reuse the researcher label but are not delegated
    // helpers; isReadOnlyWorkerRole exempts them so they keep their pre-existing
    // profile (network/shell/approvals) with the researcher tool denylist.
    isReadOnlyWorkerRole(input.task?.workerRole, input.task?.agentConfig) ||
    input.task?.agentConfig?.readOnlyExecution === true
  ) {
    // The one exception to "no network": a verifier may send a picture or PDF page to the model
    // provider, which already receives the text it reads. Without it a check of anything
    // visual cannot be done. The network must be open to the session that started the verifier
    // (stamped by the daemon) and in the verifier's own profile and access limits. This opens
    // two read-only tools and answers no consent question; domain rules still apply.
    visualAnalysisAllowed =
      resolveWorkerRoleKind(input.task?.workerRole) === "verifier" &&
      input.task?.agentConfig?.visualAnalysisAllowed === true &&
      !profileUnavailable &&
      !limitDisablesNetwork &&
      // Without a named profile the definition is the role's own plan mode, which says
      // nothing about the session.
      (!explicitProfile || definition.network !== "disabled");
    const readOnlyProfile: AccessProfileDefinition = {
      ...profileForMode("plan"),
      // Worker roles cannot approve their way into browser, computer-use, or
      // other non-workspace effects. This remains true for saved tasks whose
      // older toolRestrictions omit the role-level system denylist.
      approval: "never",
      reviewer: "none",
    };
    definition = {
      ...readOnlyProfile,
      ...(definition.workspaceRoots ? { workspaceRoots: definition.workspaceRoots } : {}),
      ...(definition.filesystemRules ? { filesystemRules: definition.filesystemRules } : {}),
      ...(definition.domainRules ? { domainRules: definition.domainRules } : {}),
      shellAccess: false,
    };
    permissionMode = "plan";
    adminConstrained = true;
    constraintReason = [
      constraintReason,
      "Read-only worker execution enforces a read-only access boundary.",
    ]
      .filter(Boolean)
      .join(" ");
  }

  const workspacePermissions = input.workspace?.permissions;
  const fullAccess = isFullAccessProfile(definition) && permissionMode === "bypass_permissions";
  const restricted = isRestrictedAccessProfile(definition);
  const profileAllowsNetwork = definition.network !== "disabled";
  const profileSelectionIsAuthoritative = explicitProfile || Boolean(hasConfiguredDefaultProfile);
  const legacyShellAccess =
    !explicitProfile && typeof input.task?.agentConfig?.shellAccess === "boolean"
      ? input.task.agentConfig.shellAccess
      : undefined;

  return {
    id: definition.id,
    requestedId,
    definition,
    permissionMode,
    sandboxMode: definition.sandbox,
    requiresSandbox: restricted,
    // Named access profiles are the primary command-tool control. A legacy
    // workspace shell flag is only consulted when no profile was selected, so
    // existing shell-disabled workspaces keep their old behavior until the
    // user explicitly chooses a profile. `shellAccess: false` remains a
    // read-only compatibility deny for profiles saved by older versions; new
    // profiles do not expose a separate shell toggle.
    shellEnabled:
      definition.shellAccess !== false &&
      legacyShellAccess !== false &&
      (legacyShellAccess === true ||
        fullAccess ||
        profileSelectionIsAuthoritative ||
        workspacePermissions?.shell === true),
    networkEnabled:
      profileAllowsNetwork &&
      (fullAccess ||
        profileSelectionIsAuthoritative ||
        workspacePermissions === undefined ||
        workspacePermissions.network === true),
    adminConstrained,
    profileUnavailable,
    ...(accessLimited ? { accessLimited: true } : {}),
    ...(accessLimitUnavailable ? { accessLimitUnavailable: true } : {}),
    profileScoped: hasAccessProfileScope(definition),
    filesystemScoped: hasAccessProfileFilesystemScope(definition),
    ...(visualAnalysisAllowed ? { visualAnalysisAllowed: true } : {}),
    ...(constraintReason ? { constraintReason } : {}),
  };
}

/**
 * Whether a session's own access lets a verifier it starts reach the vision model. A verifier
 * without a named profile does not carry the session's site rules, so a session that has some
 * passes nothing on to it.
 */
export function sessionCanReachVisionModel(
  input: ResolveAccessProfileInput &
    Required<Pick<ResolveAccessProfileInput, "task" | "workspace">>,
  verifierProfileId: string | undefined,
): boolean {
  const config = input.task.agentConfig;
  // Without a named profile, plan and analyze mode refuse every export (PermissionEngine).
  if (
    !config?.accessProfileId &&
    (config?.executionMode === "plan" || config?.executionMode === "analyze")
  )
    return false;
  const profile = resolveEffectiveAccessProfile(input);
  if (!verifierProfileId && profile.definition.domainRules?.length) return false;
  return profile.networkEnabled && !profile.profileUnavailable;
}

function resolveProfilePath(workspacePath: string, value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return nodePath.isAbsolute(trimmed)
    ? nodePath.normalize(trimmed)
    : nodePath.resolve(workspacePath, trimmed);
}

export function applyAccessProfileToWorkspace(
  workspace: Workspace,
  profile: EffectiveAccessProfile,
): Workspace {
  const current = workspace.permissions;
  const definition = profile.definition;
  // The resolved definition is the authority for a named profile. Do not
  // derive this from PermissionMode: mode mapping is retained only for legacy
  // callers and would make a custom `never` profile depend on a retired mode.
  const namedProfile = Boolean(
    profile.requestedId || profile.profileUnavailable || profile.accessLimited,
  );
  // Both dimensions must line up before the filesystem boundary and the
  // process sandbox come off: a `danger-full-access` profile that still asks
  // for approval on request has chosen to keep the external-file prompt, and
  // deriving this from the sandbox mode alone silently converts that
  // "on-request" into "never ask".
  const fullAccess = isFullAccessProfile(definition);
  const readOnly = definition.sandbox === "read-only";
  const extraRoots = (definition.workspaceRoots || [])
    .map((root) => resolveProfilePath(workspace.path, root))
    .filter(Boolean);
  const filesystemRules = (definition.filesystemRules || [])
    .map((rule) => ({ ...rule, path: resolveProfilePath(workspace.path, rule.path) }))
    .filter((rule) => rule.path);

  const profileMetadata: Partial<WorkspacePermissions> = namedProfile
    ? {
        accessProfileId: profile.id,
        accessSandboxMode: definition.sandbox,
        accessApprovalPolicy: definition.approval,
        accessReviewer: definition.reviewer,
        accessNetworkMode: definition.network,
        accessWorkspaceRoots: extraRoots,
        accessFilesystemRules: filesystemRules,
        accessDomainRules: definition.domainRules || [],
        accessProfileScoped: profile.profileScoped,
        accessFilesystemScoped: profile.filesystemScoped,
        accessProfileUnavailable: profile.profileUnavailable,
      }
    : {
        // Clear stale named-profile metadata when an old task is resumed in a
        // legacy compatibility mode. Otherwise the runtime engine would see
        // the old fields and silently apply the modern boundary policy.
        accessProfileId: undefined,
        accessSandboxMode: undefined,
        accessApprovalPolicy: undefined,
        accessReviewer: undefined,
        accessNetworkMode: undefined,
        accessWorkspaceRoots: undefined,
        accessFilesystemRules: undefined,
        accessDomainRules: undefined,
        accessProfileScoped: undefined,
        accessFilesystemScoped: undefined,
        accessProfileUnavailable: undefined,
      };

  const nextPermissions: WorkspacePermissions = {
    ...current,
    ...profileMetadata,
    // Always written, so a copied or stored view can never carry it over.
    accessVisualAnalysis: profile.visualAnalysisAllowed === true ? true : undefined,
    read: fullAccess ? true : current.read,
    write: fullAccess ? true : current.write && !readOnly,
    delete: fullAccess ? true : current.delete && !readOnly,
    // A selected profile owns the network capability. This matters for
    // workspaces created with the legacy `network: false` default: Ask for
    // approval and Approve for me must still be able to reach the approval
    // boundary, while a disabled-network profile must turn it off.
    network: profile.networkEnabled,
    shell: profile.shellEnabled,
    unrestrictedFileAccess: fullAccess && !profile.filesystemScoped,
    // A restricted profile must not inherit a legacy `none` setting. The
    // sandbox factory will fail closed if no restricted backend is available.
    sandboxType:
      current.sandboxType === "space"
        ? "space"
        : fullAccess
          ? "none"
          : current.sandboxType === "none"
            ? "auto"
            : current.sandboxType,
    // Named profiles own their filesystem boundary. Legacy allowedPaths are
    // retained only for unprofiled tasks; otherwise they would silently widen
    // a newly selected profile.
    allowedPaths: namedProfile ? undefined : current.allowedPaths,
  };

  return {
    ...workspace,
    permissions: nextPermissions,
  };
}

export function legacyAccessProfileIdForSettings(
  settings: Pick<PermissionSettingsData, "defaultAccessProfileId" | "defaultPermissionAccess">,
): AccessProfileId {
  return (
    settings.defaultAccessProfileId ||
    (settings.defaultPermissionAccess === "full"
      ? BUILTIN_ACCESS_PROFILE_IDS.fullAccess
      : BUILTIN_ACCESS_PROFILE_IDS.askForApproval)
  );
}

export function profileSummary(profile: EffectiveAccessProfile): string {
  const sandbox = profile.sandboxMode;
  const approval = profile.definition.approval;
  const reviewer = profile.definition.reviewer;
  return `${sandbox}; approval=${approval}; reviewer=${reviewer}`;
}

export function getProfileForAgentConfig(
  agentConfig: AgentConfig | undefined,
  settings: PermissionSettingsData,
  workspace: Workspace,
  adminPolicies?: AdminPolicies,
): EffectiveAccessProfile {
  return resolveEffectiveAccessProfile({
    task: { agentConfig },
    settings,
    workspace,
    adminPolicies,
  });
}
