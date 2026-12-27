import { useFullAccessConfirmation } from "./FullAccessConfirmationDialog";
import { RecurringApprovalsSettings } from "./RecurringApprovalsSettings";
import {
  hasUnsavedPermissionChanges,
  permissionSaveErrorMessage,
  saveUnsavedPermissionDraftOnLeave,
  takeFailedPermissionDraft,
} from "./permission-settings-draft";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  PermissionMode,
  PermissionRule,
  PermissionRuleScope,
  PermissionSettingsData,
  PersistedPermissionRule,
} from "../../shared/types";
import {
  BUILTIN_ACCESS_PROFILE_IDS,
  BUILTIN_ACCESS_PROFILES,
  resolveAccessProfileDefinition,
  type AccessProfileDefinition,
  type AccessFilesystemRule,
  type AccessProfileId,
} from "../../shared/access-profiles";
import type { BuiltinToolsSettings as BuiltinToolsSettingsData } from "../../electron/agent/tools/builtin-settings";
import { settingsCommonCopy } from "../i18n/settings/common";
import { settingsPermissionCopy, type SettingsPermissionCopy } from "../i18n/settings/permission";
import { settingsSystemSecurityCopy } from "../i18n/settings/system-security";
import { useLanguage } from "../i18n/useLanguage";

type RuleDraft = {
  effect: "allow" | "deny" | "ask";
  scopeKind: PermissionRuleScope["kind"];
  toolName: string;
  domain: string;
  path: string;
  prefix: string;
  serverName: string;
};

type ApprovalExperiencePreset = "standard" | "fewer_prompts" | "custom";

type WorkspaceRuleListing = { workspaceId: string } & (
  | { state: "loading" }
  | { state: "ready"; rules: PersistedPermissionRule[] }
  | { state: "error"; message: string }
);

type WorkspaceRuleRemoval =
  | { state: "removing"; ruleId: string }
  | { state: "finished"; message: string; error: boolean };

const DEFAULT_SETTINGS: PermissionSettingsData = {
  version: 1,
  defaultMode: "dangerous_only",
  defaultShellEnabled: false,
  defaultPermissionAccess: "default",
  defaultAccessProfileId: BUILTIN_ACCESS_PROFILE_IDS.askForApproval,
  accessProfiles: [],
  rules: [],
};

const DEFAULT_RULE_DRAFT: RuleDraft = {
  effect: "allow",
  scopeKind: "tool",
  toolName: "run_command",
  domain: "",
  path: "",
  prefix: "",
  serverName: "",
};

function defaultCustomProfile(copy: SettingsPermissionCopy): AccessProfileDefinition {
  return {
    id: "custom_workspace",
    label: copy.customWorkspace,
    description: copy.customProfileDescription,
    sandbox: "workspace-write",
    approval: "on-request",
    reviewer: "user",
    network: "on-request",
  };
}

function updateProfileList(
  profiles: AccessProfileDefinition[],
  profileId: AccessProfileId,
  patch: Partial<AccessProfileDefinition>,
): AccessProfileDefinition[] {
  return profiles.map((profile) =>
    profile.id === profileId ? { ...profile, ...patch, id: profile.id } : profile,
  );
}

function normalizeProfileList(value: string): string[] {
  return value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeFilesystemRules(value: string): AccessFilesystemRule[] {
  const rules = value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const separator = item.indexOf(":");
      const access = separator >= 0 ? item.slice(0, separator).trim() : "";
      const rulePath = separator >= 0 ? item.slice(separator + 1).trim() : "";
      if (!rulePath || !["read", "write", "deny"].includes(access)) return null;
      return { access: access as AccessFilesystemRule["access"], path: rulePath };
    })
    .filter((rule): rule is AccessFilesystemRule => rule !== null);
  return rules;
}

function normalizeDomainRules(value: string): NonNullable<AccessProfileDefinition["domainRules"]> {
  const rules = value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const separator = item.indexOf(":");
      const access = separator >= 0 ? item.slice(0, separator).trim() : "";
      const pattern = separator >= 0 ? item.slice(separator + 1).trim() : "";
      if (!pattern || !["allow", "deny"].includes(access)) return null;
      return { access: access as "allow" | "deny", pattern };
    })
    .filter((rule): rule is { access: "allow" | "deny"; pattern: string } => rule !== null);
  return rules;
}

interface PermissionSettingsPanelProps {
  workspaceId?: string;
}

/** Store settings through main, which validates them (inheritance included) and may throw. */
async function persistPermissionSettings(next: PermissionSettingsData): Promise<void> {
  await window.electronAPI.savePermissionSettings(next);
  window.dispatchEvent(new CustomEvent("cowork:permission-settings-updated", { detail: next }));
}

/**
 * Shown while the panel holds edits main has not stored. It sticks to the bottom of the
 * settings scroll area: the panel is long, and a Save button below the workspace rules was
 * easy to miss, so edits were lost on leaving.
 */
export function PermissionUnsavedChangesBar({
  saving,
  error,
  onSave,
  onDiscard,
}: {
  saving: boolean;
  error: string | null;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const language = useLanguage();
  const copy = settingsPermissionCopy[language];
  return (
    <div
      className={`permission-unsaved-bar${error ? " permission-unsaved-bar--error" : ""}`}
      role={error ? "alert" : "status"}
      lang={language}
    >
      <div className="permission-unsaved-bar-copy">
        <span className="permission-unsaved-bar-title">{copy.unsavedChanges}</span>
        <span className="permission-unsaved-bar-detail">
          {error ? copy.couldNotSave(error) : copy.unsavedChangesDetail}
        </span>
      </div>
      <div className="permission-unsaved-bar-actions">
        <button
          type="button"
          className="button-small button-secondary"
          onClick={onDiscard}
          disabled={saving}
        >
          {copy.discard}
        </button>
        <button
          type="button"
          className="button-small button-primary"
          onClick={onSave}
          disabled={saving}
        >
          {saving ? copy.saving : copy.saveChanges}
        </button>
      </div>
    </div>
  );
}

export function scopeToLabel(
  scope: PermissionRuleScope,
  copy: SettingsPermissionCopy = settingsPermissionCopy.en,
): string {
  switch (scope.kind) {
    case "tool":
      return copy.scopeTool(scope.toolName);
    case "domain":
      if (scope.toolName) {
        return copy.scopeDomainTool(scope.domain, scope.toolName);
      }
      if (scope.toolPrefix) {
        return copy.scopeDomainPrefix(scope.domain, scope.toolPrefix);
      }
      return copy.scopeDomain(scope.domain);
    case "path":
      return scope.toolName
        ? copy.scopePathTool(scope.path, scope.toolName)
        : copy.scopePath(scope.path);
    case "command_prefix":
      return copy.scopeCommandPrefix(scope.prefix);
    case "mcp_server":
      return copy.scopeMcpServer(scope.serverName);
  }
  const exhaustiveCheck: never = scope;
  return exhaustiveCheck;
}

export function buildScope(draft: RuleDraft): PermissionRuleScope {
  switch (draft.scopeKind) {
    case "domain":
      return {
        kind: "domain",
        domain: draft.domain.trim(),
        ...(draft.toolName.trim() ? { toolName: draft.toolName.trim() } : {}),
      };
    case "path":
      return {
        kind: "path",
        path: draft.path.trim(),
        ...(draft.toolName.trim() ? { toolName: draft.toolName.trim() } : {}),
      };
    case "command_prefix":
      return { kind: "command_prefix", prefix: draft.prefix.trim() };
    case "mcp_server":
      return { kind: "mcp_server", serverName: draft.serverName.trim() };
    case "tool":
    default:
      return { kind: "tool", toolName: draft.toolName.trim() };
  }
}

export function applyFewerApprovalPromptsPreset<T extends BuiltinToolsSettingsData>(
  permissionSettings: PermissionSettingsData,
  builtinSettings: T,
): {
  permissionSettings: PermissionSettingsData;
  builtinSettings: T;
} {
  return {
    permissionSettings: {
      ...DEFAULT_SETTINGS,
      ...permissionSettings,
      defaultMode: "dangerous_only",
      defaultAccessProfileId: BUILTIN_ACCESS_PROFILE_IDS.approveForMe,
      defaultPermissionAccess: "default",
    },
    builtinSettings: {
      ...builtinSettings,
      runCommandApprovalMode: "single_bundle",
    },
  };
}

export function applyStandardApprovalPromptsPreset<T extends BuiltinToolsSettingsData>(
  permissionSettings: PermissionSettingsData,
  builtinSettings: T,
): {
  permissionSettings: PermissionSettingsData;
  builtinSettings: T;
} {
  return {
    permissionSettings: {
      ...DEFAULT_SETTINGS,
      ...permissionSettings,
      defaultMode: "default",
      defaultAccessProfileId: BUILTIN_ACCESS_PROFILE_IDS.askForApproval,
      defaultPermissionAccess: "default",
    },
    builtinSettings: {
      ...builtinSettings,
      runCommandApprovalMode: "per_command",
    },
  };
}

export function detectApprovalExperiencePreset(
  permissionSettings: PermissionSettingsData,
  builtinSettings: Pick<BuiltinToolsSettingsData, "runCommandApprovalMode">,
): ApprovalExperiencePreset {
  if (
    (permissionSettings.defaultAccessProfileId === BUILTIN_ACCESS_PROFILE_IDS.approveForMe ||
      permissionSettings.defaultMode === "dangerous_only") &&
    builtinSettings.runCommandApprovalMode === "single_bundle"
  ) {
    return "fewer_prompts";
  }
  if (
    (permissionSettings.defaultAccessProfileId === BUILTIN_ACCESS_PROFILE_IDS.askForApproval ||
      permissionSettings.defaultMode === "default") &&
    builtinSettings.runCommandApprovalMode === "per_command"
  ) {
    return "standard";
  }
  return "custom";
}

export function PermissionSettingsPanel({ workspaceId }: PermissionSettingsPanelProps) {
  const language = useLanguage();
  const copy = settingsPermissionCopy[language];
  const common = settingsCommonCopy[language];
  const systemSecurity = settingsSystemSecurityCopy[language];
  const fullAccessConfirmation = useFullAccessConfirmation();
  const [settings, setSettings] = useState<PermissionSettingsData>(DEFAULT_SETTINGS);
  // What main last stored or returned; `settings` differing from it means unsaved edits.
  const [savedSettings, setSavedSettings] = useState<PermissionSettingsData>(DEFAULT_SETTINGS);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [builtinSettings, setBuiltinSettings] = useState<BuiltinToolsSettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ruleDraft, setRuleDraft] = useState<RuleDraft>(DEFAULT_RULE_DRAFT);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [workspaceRuleListing, setWorkspaceRuleListing] = useState<WorkspaceRuleListing | null>(
    null,
  );
  const [workspaceRuleRetry, setWorkspaceRuleRetry] = useState(0);
  const [workspaceRuleRemovals, setWorkspaceRuleRemovals] = useState<
    Partial<Record<string, WorkspaceRuleRemoval>>
  >({});
  const workspaceRemoval = workspaceId ? workspaceRuleRemovals[workspaceId] : undefined;
  const deletingRuleId = workspaceRemoval?.state === "removing" ? workspaceRemoval.ruleId : null;
  const workspaceListing =
    workspaceRuleListing?.workspaceId === workspaceId ? workspaceRuleListing : null;
  const [newProfile, setNewProfile] = useState<AccessProfileDefinition>(() =>
    defaultCustomProfile(copy),
  );
  // Secondary "add" forms stay collapsed until the user asks for them.
  const [profileFormOpen, setProfileFormOpen] = useState(false);
  const [ruleFormOpen, setRuleFormOpen] = useState(false);

  useEffect(() => {
    void loadSettings();
  }, []);

  useEffect(() => {
    void loadBuiltinSettings();
  }, []);

  useEffect(() => {
    if (!workspaceId || deletingRuleId) return;
    let current = true;
    setWorkspaceRuleListing((previous) =>
      previous?.workspaceId === workspaceId && previous.state === "ready"
        ? previous
        : { workspaceId, state: "loading" },
    );
    void (async () => {
      try {
        const rules = await window.electronAPI.getWorkspacePermissionRules(workspaceId);
        if (current) setWorkspaceRuleListing({ workspaceId, state: "ready", rules });
      } catch (error) {
        if (current) {
          setWorkspaceRuleListing({
            workspaceId,
            state: "error",
            message: permissionSaveErrorMessage(error, copy.loadWorkspaceRulesFailed),
          });
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [workspaceId, deletingRuleId, workspaceRuleRetry]);

  const isDirty = !loading && hasUnsavedPermissionChanges(savedSettings, settings);

  // Leaving the panel (another Settings tab, closing Settings, closing the window) saves
  // unsaved edits instead of dropping them; a save main refuses comes back on the next open.
  const latestStateRef = useRef({ loading, settings, savedSettings });
  useEffect(() => {
    latestStateRef.current = { loading, settings, savedSettings };
  });
  useEffect(() => {
    const saveOnLeave = () => {
      const current = latestStateRef.current;
      if (
        current.loading ||
        !hasUnsavedPermissionChanges(current.savedSettings, current.settings)
      ) {
        return;
      }
      void saveUnsavedPermissionDraftOnLeave(current.settings, persistPermissionSettings);
    };
    window.addEventListener("pagehide", saveOnLeave);
    return () => {
      window.removeEventListener("pagehide", saveOnLeave);
      saveOnLeave();
    };
  }, []);

  const loadSettings = async () => {
    try {
      setLoading(true);
      const failed = await takeFailedPermissionDraft();
      const loaded = await window.electronAPI.getPermissionSettings();
      setSavedSettings(loaded);
      setSettings(failed?.draft ?? loaded);
      setSaveError(failed?.error ?? null);
      setStatusMessage(null);
    } catch (error) {
      console.error("Failed to load permission settings:", error);
      setSavedSettings(DEFAULT_SETTINGS);
      setSettings(DEFAULT_SETTINGS);
    } finally {
      setLoading(false);
    }
  };

  /** A local edit: it makes any earlier "saved" message stale. */
  const updateSettings = (next: PermissionSettingsData) => {
    setSettings(next);
    setStatusMessage(null);
  };

  const discardChanges = () => {
    setSettings(savedSettings);
    setSaveError(null);
    setStatusMessage(null);
  };

  const loadBuiltinSettings = async () => {
    try {
      const loaded = await window.electronAPI.getBuiltinToolsSettings();
      setBuiltinSettings(loaded);
    } catch (error) {
      console.error("Failed to load built-in tools settings:", error);
      setBuiltinSettings(null);
    }
  };

  const saveSettings = async (next: PermissionSettingsData) => {
    try {
      setSaving(true);
      setSaveError(null);
      await persistPermissionSettings(next);
      // Edits made while the save ran stay unsaved; only what was sent is stored.
      setSavedSettings(next);
      if (!hasUnsavedPermissionChanges(next, latestStateRef.current.settings)) {
        setStatusMessage(copy.permissionSettingsSaved);
      }
    } catch (error) {
      console.error("Failed to save permission settings:", error);
      setSaveError(permissionSaveErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const approvalPreset = useMemo(() => {
    if (!builtinSettings) return "custom";
    return detectApprovalExperiencePreset(settings, builtinSettings);
  }, [builtinSettings, settings]);

  const applyApprovalPreset = async (preset: Exclude<ApprovalExperiencePreset, "custom">) => {
    if (!builtinSettings) {
      setStatusMessage(copy.builtinSettingsUnavailable);
      return;
    }

    const next =
      preset === "fewer_prompts"
        ? applyFewerApprovalPromptsPreset(settings, builtinSettings)
        : applyStandardApprovalPromptsPreset(settings, builtinSettings);

    try {
      setSaving(true);
      await Promise.all([
        window.electronAPI.savePermissionSettings(next.permissionSettings),
        window.electronAPI.saveBuiltinToolsSettings(next.builtinSettings),
      ]);
      // The preset was applied to the panel's settings, so this also stores pending edits.
      setSettings(next.permissionSettings);
      setSavedSettings(next.permissionSettings);
      setSaveError(null);
      setBuiltinSettings(next.builtinSettings);
      window.dispatchEvent(
        new CustomEvent("cowork:permission-settings-updated", {
          detail: next.permissionSettings,
        }),
      );
      setStatusMessage(
        preset === "fewer_prompts" ? copy.fewerPromptsEnabled : copy.standardPromptsRestored,
      );
    } catch (error) {
      console.error("Failed to apply approval preset:", error);
      setStatusMessage(copy.updateApprovalFailed(permissionSaveErrorMessage(error)));
    } finally {
      setSaving(false);
    }
  };

  const addRule = () => {
    const scope = buildScope(ruleDraft);
    const nextRule: PermissionRule = {
      source: "profile",
      effect: ruleDraft.effect,
      scope,
    };
    const nextSettings: PermissionSettingsData = {
      ...settings,
      rules: [...settings.rules, nextRule],
    };
    updateSettings(nextSettings);
    setRuleDraft(DEFAULT_RULE_DRAFT);
    setRuleFormOpen(false);
  };

  const removeRule = (index: number) => {
    const nextSettings: PermissionSettingsData = {
      ...settings,
      rules: settings.rules.filter((_, ruleIndex) => ruleIndex !== index),
    };
    updateSettings(nextSettings);
  };

  const removeWorkspaceRule = async (ruleId: string) => {
    if (!workspaceId || deletingRuleId) return;
    const setRemoval = (removal: WorkspaceRuleRemoval) =>
      setWorkspaceRuleRemovals((previous) => ({ ...previous, [workspaceId]: removal }));
    setRemoval({ state: "removing", ruleId });
    try {
      const result = await window.electronAPI.deleteWorkspacePermissionRule({
        workspaceId,
        ruleId,
      });
      if (!result.success || !result.removed) throw new Error(copy.removeWorkspaceRuleFailed);
      setWorkspaceRuleListing((previous) =>
        previous?.workspaceId === workspaceId && previous.state === "ready"
          ? { ...previous, rules: previous.rules.filter((rule) => rule.id !== ruleId) }
          : previous,
      );
      setRemoval({
        state: "finished",
        message: result.manifestRemoved
          ? copy.workspaceRuleRemovedManifest
          : result.manifestError
            ? copy.workspaceRuleManifestFailed(result.manifestError)
            : copy.workspaceRuleRemoved,
        error: Boolean(result.manifestError),
      });
    } catch (error) {
      setRemoval({
        state: "finished",
        message: permissionSaveErrorMessage(error, copy.removeWorkspaceRuleFailed),
        error: true,
      });
    }
  };

  const canAddRule = useMemo(() => {
    switch (ruleDraft.scopeKind) {
      case "tool":
        return !!ruleDraft.toolName.trim();
      case "domain":
        return !!ruleDraft.domain.trim();
      case "path":
        return !!ruleDraft.path.trim();
      case "command_prefix":
        return !!ruleDraft.prefix.trim();
      case "mcp_server":
        return !!ruleDraft.serverName.trim();
      default:
        return false;
    }
  }, [ruleDraft]);

  const addCustomProfile = () => {
    const id = newProfile.id.trim();
    const label = newProfile.label.trim();
    if (!id || !label || BUILTIN_ACCESS_PROFILES.some((profile) => profile.id === id)) {
      setStatusMessage(copy.chooseUniqueProfileId);
      return;
    }
    if (settings.accessProfiles?.some((profile) => profile.id === id)) {
      setStatusMessage(copy.profileIdInUse);
      return;
    }
    updateSettings({
      ...settings,
      accessProfiles: [...(settings.accessProfiles || []), { ...newProfile, id, label }],
    });
    setNewProfile({
      ...defaultCustomProfile(copy),
      id: `custom_${(settings.accessProfiles?.length || 0) + 2}`,
      label: copy.customProfile,
    });
    setProfileFormOpen(false);
  };

  const removeCustomProfile = (profileId: AccessProfileId) => {
    const nextProfiles = (settings.accessProfiles || []).filter(
      (profile) => profile.id !== profileId,
    );
    updateSettings({
      ...settings,
      accessProfiles: nextProfiles,
      ...(settings.defaultAccessProfileId === profileId
        ? { defaultAccessProfileId: BUILTIN_ACCESS_PROFILE_IDS.askForApproval }
        : {}),
    });
  };

  const inheritanceOptions = [...BUILTIN_ACCESS_PROFILES, ...(settings.accessProfiles || [])];

  if (loading) {
    return <div className="settings-loading">{copy.loading}</div>;
  }

  return (
    <div className="settings-section">
      {fullAccessConfirmation.dialog}
      <div className="settings-section-header">
        <h3>{systemSecurity.permissions}</h3>
      </div>
      <p className="settings-description">
        Configure task access profiles, the legacy permission fallback, global profile rules,
        workspace-local rules for the current workspace, and recurring approvals.
      </p>

      <div className="settings-subsection">
        <h4 style={{ margin: "0 0 8px" }}>{copy.approvalExperience}</h4>
        <p className="settings-hint">{copy.approvalExperienceHint}</p>
        <p className="settings-hint" style={{ marginTop: "6px" }}>
          {copy.current}
          {approvalPreset === "fewer_prompts"
            ? copy.fewerPrompts
            : approvalPreset === "standard"
              ? copy.standardPrompts
              : copy.custom}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "10px" }}>
          <button
            className="button-small button-secondary"
            onClick={() => void applyApprovalPreset("fewer_prompts")}
            disabled={saving || !builtinSettings}
          >
            {copy.useFewerPrompts}
          </button>
          <button
            className="button-small button-secondary"
            onClick={() => void applyApprovalPreset("standard")}
            disabled={saving || !builtinSettings}
          >
            {copy.restoreStandardPrompts}
          </button>
        </div>
      </div>

      <div className="settings-subsection">
        <label className="settings-label">{copy.legacyFallbackMode}</label>
        <select
          className="settings-select"
          value={settings.defaultMode}
          onChange={(e) => {
            const mode = e.target.value as PermissionMode;
            fullAccessConfirmation.request(mode === "bypass_permissions", () =>
              updateSettings({ ...settings, defaultMode: mode }),
            );
          }}
        >
          <option value="default">{copy.modeDefault}</option>
          <option value="plan">{copy.modePlan}</option>
          <option value="dangerous_only">{copy.modeDangerousOnly}</option>
          <option value="accept_edits">{copy.modeAcceptEdits}</option>
          <option value="dont_ask">{copy.modeDontAsk}</option>
          <option value="bypass_permissions">{copy.modeBypassPermissions}</option>
        </select>
        <p className="settings-hint">{copy.legacyFallbackHint}</p>
      </div>

      <div className="settings-subsection">
        <h4 style={{ margin: "0 0 8px" }}>{copy.defaultAccess}</h4>
        <label className="settings-label" style={{ marginTop: "12px" }}>
          {copy.newTaskAccess}
        </label>
        <select
          className="settings-select"
          value={
            settings.defaultAccessProfileId ||
            (settings.defaultPermissionAccess === "full"
              ? BUILTIN_ACCESS_PROFILE_IDS.fullAccess
              : BUILTIN_ACCESS_PROFILE_IDS.askForApproval)
          }
          onChange={(e) => {
            const profileId = e.target.value;
            const profile = resolveAccessProfileDefinition(
              profileId,
              settings.accessProfiles || [],
            );
            fullAccessConfirmation.request(
              profile?.sandbox === "danger-full-access" && profile?.approval === "never",
              () =>
                updateSettings({
                  ...settings,
                  defaultAccessProfileId: profileId,
                  defaultPermissionAccess:
                    profileId === BUILTIN_ACCESS_PROFILE_IDS.fullAccess ? "full" : "default",
                }),
            );
          }}
        >
          {BUILTIN_ACCESS_PROFILES.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.label}
            </option>
          ))}
          {(settings.accessProfiles || []).map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.label}
            </option>
          ))}
        </select>
        <p className="settings-hint">{copy.defaultAccessHint}</p>
      </div>

      <div className="settings-subsection">
        <h4 style={{ margin: "0 0 8px" }}>{copy.customAccessProfiles}</h4>
        <p className="settings-hint">{copy.customAccessProfilesHint}</p>
        {(settings.accessProfiles || []).length === 0 ? (
          <p className="settings-hint">{copy.noCustomProfiles}</p>
        ) : (
          <div className="access-profile-list">
            {(settings.accessProfiles || []).map((profile) => (
              <div
                key={profile.id}
                className="settings-card settings-item-card access-profile-card"
              >
                <div className="access-profile-card-title">{profile.id}</div>
                <div className="settings-inline-input">
                  <label htmlFor={`${profile.id}-label`}>{copy.profileLabel}</label>
                  <input
                    id={`${profile.id}-label`}
                    className="settings-input"
                    value={profile.label}
                    aria-label={copy.profileLabelAria(profile.id)}
                    onChange={(e) =>
                      updateSettings({
                        ...settings,
                        accessProfiles: updateProfileList(
                          settings.accessProfiles || [],
                          profile.id,
                          {
                            label: e.target.value,
                          },
                        ),
                      })
                    }
                  />
                </div>
                <div className="settings-inline-input">
                  <label htmlFor={`${profile.id}-description`}>{copy.profileDescription}</label>
                  <input
                    id={`${profile.id}-description`}
                    className="settings-input"
                    value={profile.description}
                    aria-label={copy.profileDescriptionAria(profile.id)}
                    onChange={(e) =>
                      updateSettings({
                        ...settings,
                        accessProfiles: updateProfileList(
                          settings.accessProfiles || [],
                          profile.id,
                          {
                            description: e.target.value,
                          },
                        ),
                      })
                    }
                  />
                </div>
                <div className="settings-inline-input">
                  <label htmlFor={`${profile.id}-extends`}>{copy.inheritFrom}</label>
                  <select
                    id={`${profile.id}-extends`}
                    className="settings-select"
                    value={profile.extends || ""}
                    onChange={(e) =>
                      updateSettings({
                        ...settings,
                        accessProfiles: updateProfileList(
                          settings.accessProfiles || [],
                          profile.id,
                          {
                            extends: e.target.value
                              ? (e.target.value as AccessProfileId)
                              : undefined,
                          },
                        ),
                      })
                    }
                  >
                    <option value="">{common.none}</option>
                    {inheritanceOptions
                      .filter((candidate) => candidate.id !== profile.id)
                      .map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.label}
                        </option>
                      ))}
                  </select>
                  <span className="settings-hint">{copy.inheritanceHint}</span>
                </div>
                <div className="settings-inline-input">
                  <label>{copy.sandbox}</label>
                  <select
                    className="settings-select"
                    value={profile.sandbox}
                    onChange={(e) =>
                      updateSettings({
                        ...settings,
                        accessProfiles: updateProfileList(
                          settings.accessProfiles || [],
                          profile.id,
                          {
                            sandbox: e.target.value as AccessProfileDefinition["sandbox"],
                          },
                        ),
                      })
                    }
                  >
                    <option value="read-only">{copy.sandboxReadOnly}</option>
                    <option value="workspace-write">{copy.sandboxWorkspaceWrite}</option>
                    <option value="danger-full-access">{copy.sandboxDangerFullAccess}</option>
                  </select>
                </div>
                <div className="settings-inline-input">
                  <label>{copy.approval}</label>
                  <select
                    className="settings-select"
                    value={profile.approval}
                    onChange={(e) =>
                      updateSettings({
                        ...settings,
                        accessProfiles: updateProfileList(
                          settings.accessProfiles || [],
                          profile.id,
                          {
                            approval: e.target.value as AccessProfileDefinition["approval"],
                          },
                        ),
                      })
                    }
                  >
                    <option value="untrusted">{copy.approvalUntrusted}</option>
                    <option value="on-request">{copy.approvalOnRequest}</option>
                    <option value="never">{copy.approvalNever}</option>
                  </select>
                </div>
                <div className="settings-inline-input">
                  <label>{copy.reviewer}</label>
                  <select
                    className="settings-select"
                    value={profile.reviewer}
                    onChange={(e) =>
                      updateSettings({
                        ...settings,
                        accessProfiles: updateProfileList(
                          settings.accessProfiles || [],
                          profile.id,
                          {
                            reviewer: e.target.value as AccessProfileDefinition["reviewer"],
                          },
                        ),
                      })
                    }
                  >
                    <option value="user">{copy.reviewerUser}</option>
                    <option value="auto-review">{copy.reviewerAutoReview}</option>
                    <option value="none">{common.none}</option>
                  </select>
                </div>
                <div className="settings-inline-input">
                  <label>{copy.network}</label>
                  <select
                    className="settings-select"
                    value={profile.network}
                    onChange={(e) =>
                      updateSettings({
                        ...settings,
                        accessProfiles: updateProfileList(
                          settings.accessProfiles || [],
                          profile.id,
                          {
                            network: e.target.value as AccessProfileDefinition["network"],
                          },
                        ),
                      })
                    }
                  >
                    <option value="disabled">{copy.networkDisabled}</option>
                    <option value="on-request">{copy.networkOnRequest}</option>
                    <option value="enabled">{copy.networkEnabled}</option>
                  </select>
                </div>
                <p className="settings-help">{copy.commandToolsHint}</p>
                <input
                  className="settings-input"
                  value={(profile.workspaceRoots || []).join(", ")}
                  aria-label={copy.profileRootsAria(profile.id)}
                  placeholder={copy.workspaceRootsPlaceholder}
                  onChange={(e) =>
                    updateSettings({
                      ...settings,
                      accessProfiles: updateProfileList(settings.accessProfiles || [], profile.id, {
                        workspaceRoots: normalizeProfileList(e.target.value),
                      }),
                    })
                  }
                />
                <input
                  className="settings-input"
                  value={(profile.filesystemRules || [])
                    .map((rule) => `${rule.access}:${rule.path}`)
                    .join(", ")}
                  aria-label={copy.profileFilesystemRulesAria(profile.id)}
                  placeholder={copy.filesystemRulesPlaceholder}
                  onChange={(e) =>
                    updateSettings({
                      ...settings,
                      accessProfiles: updateProfileList(settings.accessProfiles || [], profile.id, {
                        filesystemRules: normalizeFilesystemRules(e.target.value),
                      }),
                    })
                  }
                />
                <input
                  className="settings-input"
                  value={(profile.domainRules || [])
                    .map((rule) => `${rule.access}:${rule.pattern}`)
                    .join(", ")}
                  aria-label={copy.profileDomainRulesAria(profile.id)}
                  placeholder={copy.domainRulesPlaceholder}
                  onChange={(e) =>
                    updateSettings({
                      ...settings,
                      accessProfiles: updateProfileList(settings.accessProfiles || [], profile.id, {
                        domainRules: normalizeDomainRules(e.target.value),
                      }),
                    })
                  }
                />
                <button
                  className="button-small button-secondary"
                  onClick={() => removeCustomProfile(profile.id)}
                >
                  {copy.removeProfile}
                </button>
              </div>
            ))}
          </div>
        )}
        {profileFormOpen ? (
          <div className="access-profile-form">
            <label>{copy.newProfileId}</label>
            <input
              className="settings-input"
              value={newProfile.id}
              onChange={(e) => setNewProfile((profile) => ({ ...profile, id: e.target.value }))}
              placeholder="custom_workspace"
            />
            <label>{copy.displayLabel}</label>
            <input
              className="settings-input"
              value={newProfile.label}
              onChange={(e) => setNewProfile((profile) => ({ ...profile, label: e.target.value }))}
              placeholder={copy.customWorkspace}
            />
            <label htmlFor="new-access-profile-extends">{copy.inheritFrom}</label>
            <select
              id="new-access-profile-extends"
              className="settings-select"
              value={newProfile.extends || ""}
              onChange={(e) =>
                setNewProfile((profile) => ({
                  ...profile,
                  extends: e.target.value ? (e.target.value as AccessProfileId) : undefined,
                }))
              }
            >
              <option value="">{common.none}</option>
              {inheritanceOptions
                .filter((candidate) => candidate.id !== newProfile.id)
                .map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.label}
                  </option>
                ))}
            </select>
            <button
              className="button-secondary access-profile-form-submit"
              onClick={addCustomProfile}
              disabled={saving}
            >
              {copy.addCustomProfile}
            </button>
            <button
              className="button-secondary access-profile-form-submit"
              onClick={() => setProfileFormOpen(false)}
            >
              {copy.cancel}
            </button>
          </div>
        ) : (
          <button
            className="button-secondary button-small settings-collapsed-trigger"
            onClick={() => setProfileFormOpen(true)}
            aria-expanded={false}
          >
            {copy.newProfile}
          </button>
        )}
      </div>

      <div className="settings-subsection">
        <h4 style={{ margin: "0 0 8px" }}>{copy.profileRules}</h4>
        {settings.rules.length === 0 ? (
          <p className="settings-hint">{copy.noProfileRules}</p>
        ) : (
          <div style={{ display: "grid", gap: "8px" }}>
            {settings.rules.map((rule, index) => (
              <div
                key={`${rule.source}:${index}:${scopeToLabel(rule.scope, copy)}`}
                className="settings-list-row"
              >
                <div style={{ minWidth: 0 }}>
                  <div className="settings-label settings-list-row-title">
                    {copy.ruleViaSource(rule.effect.toUpperCase(), rule.source)}
                  </div>
                  <div className="settings-hint">{scopeToLabel(rule.scope, copy)}</div>
                </div>
                <button className="button-small button-secondary" onClick={() => removeRule(index)}>
                  {copy.remove}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="settings-subsection">
        {ruleFormOpen ? (
          <>
            <h4 style={{ margin: "0 0 8px" }}>{copy.addRule}</h4>
            <div className="settings-inline-input">
              <label>{copy.effect}</label>
              <select
                className="settings-select"
                value={ruleDraft.effect}
                onChange={(e) =>
                  setRuleDraft((prev) => ({
                    ...prev,
                    effect: e.target.value as RuleDraft["effect"],
                  }))
                }
              >
                <option value="allow">{copy.effectAllow}</option>
                <option value="deny">{copy.effectDeny}</option>
                <option value="ask">{copy.effectAsk}</option>
              </select>
            </div>

            <div className="settings-inline-input">
              <label>{copy.scope}</label>
              <select
                className="settings-select"
                value={ruleDraft.scopeKind}
                onChange={(e) =>
                  setRuleDraft((prev) => ({
                    ...prev,
                    scopeKind: e.target.value as RuleDraft["scopeKind"],
                  }))
                }
              >
                <option value="tool">{copy.scopeToolOption}</option>
                <option value="domain">{copy.scopeDomainOption}</option>
                <option value="path">{copy.scopePathOption}</option>
                <option value="command_prefix">{copy.scopeCommandPrefixOption}</option>
                <option value="mcp_server">{copy.scopeMcpServerOption}</option>
              </select>
            </div>

            {ruleDraft.scopeKind === "tool" && (
              <div className="settings-inline-input">
                <label>{copy.toolName}</label>
                <input
                  className="settings-input"
                  value={ruleDraft.toolName}
                  onChange={(e) => setRuleDraft((prev) => ({ ...prev, toolName: e.target.value }))}
                  placeholder="run_command"
                />
              </div>
            )}

            {ruleDraft.scopeKind === "path" && (
              <>
                <div className="settings-inline-input">
                  <label>{copy.toolName}</label>
                  <input
                    className="settings-input"
                    value={ruleDraft.toolName}
                    onChange={(e) =>
                      setRuleDraft((prev) => ({ ...prev, toolName: e.target.value }))
                    }
                    placeholder="edit_file"
                  />
                </div>
                <div className="settings-inline-input">
                  <label>{copy.pathPrefix}</label>
                  <input
                    className="settings-input"
                    value={ruleDraft.path}
                    onChange={(e) => setRuleDraft((prev) => ({ ...prev, path: e.target.value }))}
                    placeholder="/Users/you/project/src"
                  />
                </div>
              </>
            )}

            {ruleDraft.scopeKind === "domain" && (
              <>
                <div className="settings-inline-input">
                  <label>{copy.toolName}</label>
                  <input
                    className="settings-input"
                    value={ruleDraft.toolName}
                    onChange={(e) =>
                      setRuleDraft((prev) => ({ ...prev, toolName: e.target.value }))
                    }
                    placeholder="http_request"
                  />
                </div>
                <div className="settings-inline-input">
                  <label>{copy.domain}</label>
                  <input
                    className="settings-input"
                    value={ruleDraft.domain}
                    onChange={(e) => setRuleDraft((prev) => ({ ...prev, domain: e.target.value }))}
                    placeholder="api.example.com"
                  />
                </div>
              </>
            )}

            {ruleDraft.scopeKind === "command_prefix" && (
              <div className="settings-inline-input">
                <label>{copy.commandPrefix}</label>
                <input
                  className="settings-input"
                  value={ruleDraft.prefix}
                  onChange={(e) => setRuleDraft((prev) => ({ ...prev, prefix: e.target.value }))}
                  placeholder="git status"
                />
              </div>
            )}

            {ruleDraft.scopeKind === "mcp_server" && (
              <div className="settings-inline-input">
                <label>{copy.mcpServerName}</label>
                <input
                  className="settings-input"
                  value={ruleDraft.serverName}
                  onChange={(e) =>
                    setRuleDraft((prev) => ({ ...prev, serverName: e.target.value }))
                  }
                  placeholder="github"
                />
              </div>
            )}

            <div className="settings-actions">
              <button
                className="button-secondary"
                onClick={() => {
                  setRuleDraft(DEFAULT_RULE_DRAFT);
                  setRuleFormOpen(false);
                }}
              >
                {copy.cancel}
              </button>
              <button className="button-secondary" onClick={loadSettings}>
                {copy.reload}
              </button>
              <button className="button-primary" onClick={addRule} disabled={!canAddRule}>
                {copy.addRuleButton}
              </button>
            </div>
          </>
        ) : (
          <button
            className="button-secondary button-small settings-collapsed-trigger"
            onClick={() => setRuleFormOpen(true)}
            aria-expanded={false}
          >
            {copy.addRule}
          </button>
        )}
      </div>

      {statusMessage && <div className="settings-hint">{statusMessage}</div>}

      <div className="settings-subsection">
        <h4 style={{ margin: "0 0 8px" }}>{copy.workspaceLocalRules}</h4>
        <p className="settings-hint">{copy.workspaceLocalRulesHint}</p>
        {workspaceRemoval?.state === "finished" && (
          <p className="settings-hint" role={workspaceRemoval.error ? "alert" : "status"}>
            {workspaceRemoval.message}
          </p>
        )}
        {!workspaceId ? (
          <p className="settings-hint">{copy.openWorkspaceToManageRules}</p>
        ) : !workspaceListing || workspaceListing.state === "loading" ? (
          <p className="settings-hint" role="status">
            {deletingRuleId ? copy.removingWorkspaceRule : copy.loadingWorkspaceRules}
          </p>
        ) : workspaceListing.state === "error" ? (
          <>
            <p className="settings-hint" role="alert">
              {workspaceListing.message}
            </p>
            <button
              type="button"
              className="button-small button-secondary"
              onClick={() => setWorkspaceRuleRetry((retry) => retry + 1)}
            >
              {copy.retryWorkspaceRules}
            </button>
          </>
        ) : workspaceListing.rules.length === 0 ? (
          <p className="settings-hint">{copy.noWorkspaceRules}</p>
        ) : (
          <div style={{ display: "grid", gap: "8px" }}>
            {workspaceListing.rules.map((rule) => (
              <div
                key={rule.id || `${rule.source}:${scopeToLabel(rule.scope, copy)}`}
                className="settings-list-row"
              >
                <div style={{ minWidth: 0 }}>
                  <div className="settings-label settings-list-row-title">
                    {copy.ruleViaWorkspace(rule.effect.toUpperCase())}
                  </div>
                  <div className="settings-hint">{scopeToLabel(rule.scope, copy)}</div>
                </div>
                <button
                  type="button"
                  className="button-small button-secondary"
                  onClick={() => void removeWorkspaceRule(rule.id || "")}
                  disabled={!rule.id || Boolean(deletingRuleId)}
                >
                  {deletingRuleId === rule.id ? copy.removing : copy.remove}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <RecurringApprovalsSettings />

      {isDirty && (
        <PermissionUnsavedChangesBar
          saving={saving}
          error={saveError}
          onSave={() => void saveSettings(settings)}
          onDiscard={discardChanges}
        />
      )}
    </div>
  );
}
