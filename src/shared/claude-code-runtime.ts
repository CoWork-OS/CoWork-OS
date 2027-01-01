/**
 * The "Claude Code" runtime: a task run by the person's own installed copy of Claude Code, with
 * its own sign-in (docs/claude-code-runtime.md). Shared types, IPC channels and pure helpers.
 */
import type {
  AgentConfig,
  ClaudeCodeEffort,
  ClaudeCodeModel,
  ExternalRuntimeConfig,
} from "./types";
import type { AccessApprovalPolicy, AccessReviewer, AccessSandboxMode } from "./access-profiles";

export const CLAUDE_CODE_IPC_CHANNELS = {
  GET_STATE: "claudeCode:getState",
  CHECK_STATUS: "claudeCode:checkStatus",
  SET_ENABLED: "claudeCode:setEnabled",
  GET_LIMITS: "claudeCode:getLimits",
  SET_TASK_OPTIONS: "claudeCode:setTaskOptions",
  SET_NEW_SESSION: "claudeCode:setNewSession",
  SET_SHARES_TOOLS: "claudeCode:setSharesTools",
  SEND_QUEUED_NOW: "claudeCode:sendQueuedNow",
  /** Main process to the window: limits changed during a run. */
  LIMITS_UPDATED: "claudeCode:limitsUpdated",
} as const;

/** The oldest version whose permission flags were checked against the real program. */
export const CLAUDE_CODE_MIN_VERSION = "2.1.358";

/** The person's own commands for signing in and out. CoWork only shows them; it never runs them. */
export const CLAUDE_CODE_SIGN_IN_COMMAND = "claude auth login";
export const CLAUDE_CODE_SIGN_OUT_COMMAND = "claude auth logout";

/** Raise this when the disclosure changes in substance: everyone is then asked again. */
export const CLAUDE_CODE_DISCLOSURE_VERSION = 2;

export const CLAUDE_CODE_DISCLOSURE: readonly string[] = [
  "CoWork OS starts the Claude Code you installed yourself. Claude Code keeps its own sign-in; CoWork OS never reads or stores it.",
  "Usage counts against your own account and follows Anthropic's terms. Anthropic may bill it as extra usage, limit it or block it. Anthropic has not approved this integration.",
  "Claude Code runs outside CoWork OS's sandbox. Ask for approval shows you every change, command and web request first. With Approve for me, Claude Code's own auto mode decides. With Full access, it does not ask.",
  "Only tasks and messages you send yourself in this app can use it. For anything unattended or shared, use an API key under AI provider settings instead.",
];

/** How Claude Code says it is signed in, without any account detail. */
export type ClaudeCodeSignInMethod =
  | "claude_account"
  | "api_key"
  | "long_lived_token"
  | "cloud"
  | "other"
  | "none";

export const CLAUDE_CODE_SIGN_IN_LABELS: Record<ClaudeCodeSignInMethod, string> = {
  claude_account: "Your Claude account",
  api_key: "API key",
  long_lived_token: "Long-lived token",
  cloud: "Cloud provider",
  other: "Other method",
  none: "Not signed in",
};

export interface ClaudeCodeStatus {
  installed: boolean;
  version?: string;
  /** The version is new enough for the safety flags CoWork relies on. */
  supported: boolean;
  signedIn: boolean;
  method: ClaudeCodeSignInMethod;
  /** Set when a check itself failed, so the window never shows a guess. */
  problem?: "version_unreadable" | "sign_in_unreadable";
  checkedAt: number;
}

/** "named": a limit of an added agent, which `scope` names in full. */
export type ClaudeCodeLimitKind = "session" | "weekly_all" | "weekly_scoped" | "named";

export interface ClaudeCodeLimitWindow {
  kind: ClaudeCodeLimitKind;
  /** What a scoped weekly limit covers, as Claude Code names it, or the name of a named one. */
  scope?: string;
  /** Used share, 0 to 100. */
  percent: number;
  resetsAt?: number;
  severity: "normal" | "warning" | "critical";
}

/** The latest limit notice Claude Code sent during a turn. */
export interface ClaudeCodeLimitNotice {
  status: "allowed" | "allowed_warning" | "rejected";
  window?: string;
  resetsAt?: number;
  usingExtraUsage: boolean;
  observedAt: number;
}

export interface ClaudeCodeLimits {
  /**
   * available: figures were reported. not_applicable: this sign-in has no plan limits.
   * unavailable: nothing readable came back. unchecked: not asked yet.
   */
  state: "available" | "not_applicable" | "unavailable" | "unchecked";
  windows: ClaudeCodeLimitWindow[];
  /** How many limits were reported in a form CoWork can't read, so `windows` lacks them. */
  unreadable?: number;
  extraUsage?: { enabled: boolean; percent?: number };
  /** When the figures in `windows` were read. A failed refresh keeps the older time. */
  checkedAt?: number;
  /** When the last refresh failed; `windows` may hold older figures. */
  failedAt?: number;
  /** No automatic read before this time, after a failed one. */
  retryAt?: number;
  /** Reading the limits would now cost a model call, so CoWork no longer asks. */
  stopped?: boolean;
  notice?: ClaudeCodeLimitNotice;
}

export interface ClaudeCodeState {
  enabled: boolean;
  /** It was on, and is off until the person accepts the current notice. */
  noticeChanged?: boolean;
  newSession: ClaudeCodeNewSession;
  /** It may use the person's connectors and skills. */
  sharesTools?: boolean;
  /** Null until the first check. */
  status: ClaudeCodeStatus | null;
  limits: ClaudeCodeLimits;
}

export const CLAUDE_CODE_LIMITS_UNCHECKED: ClaudeCodeLimits = { state: "unchecked", windows: [] };

/** The runtime configuration of a Claude Code task, before the person's own options. */
export const CLAUDE_CODE_RUNTIME_CONFIG: ExternalRuntimeConfig = {
  kind: "acpx",
  agent: "claude",
  sessionMode: "persistent",
  outputMode: "json",
  permissionMode: "deny-all",
};

/** What the person chose for a session. A missing field leaves it to Claude Code's settings. */
export interface ClaudeCodeOptions {
  model?: ClaudeCodeModel;
  effort?: ClaudeCodeEffort;
}

/** The last choice for a new session. It is kept, so the next one starts with it. */
export interface ClaudeCodeNewSession extends ClaudeCodeOptions {
  /** Claude Code was picked last, not one of the models. */
  chosen: boolean;
}

export const CLAUDE_CODE_MODEL_LABELS: Record<ClaudeCodeModel, string> = {
  fable: "Fable 5.2",
  opus: "Opus 5.6",
  sonnet: "Sonnet 5.6",
  haiku: "Haiku 5.5",
};

/** Sent instead of the family name, so an update of Claude Code can't make a label wrong. */
export const CLAUDE_CODE_MODEL_IDS: Record<ClaudeCodeModel, string> = {
  fable: "claude-fable-5-2",
  opus: "claude-opus-5-6",
  sonnet: "claude-sonnet-5-6",
  haiku: "claude-haiku-5-5",
};

export const CLAUDE_CODE_EFFORT_LABELS: Record<ClaudeCodeEffort, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/** The runtime configuration with these options in place of any earlier ones. */
export function withClaudeCodeOptions(
  config: ExternalRuntimeConfig,
  options: ClaudeCodeOptions,
): ExternalRuntimeConfig {
  const { model: _model, effort: _effort, ...rest } = config;
  return {
    ...rest,
    ...(options.model ? { model: options.model } : {}),
    ...(options.effort ? { effort: options.effort } : {}),
  };
}

export function isClaudeCodeRuntime(config: AgentConfig | null | undefined): boolean {
  const runtime = config?.externalRuntime;
  return runtime?.kind !== "agent" && runtime?.agent === "claude";
}

export function compareClaudeCodeVersions(left: string, right: string): number {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  return 0;
}

/** Whether Claude Code can take a new task now. */
export function isClaudeCodeReady(state: ClaudeCodeState | null | undefined): boolean {
  return Boolean(
    state?.enabled && state.status?.installed && state.status.supported && state.status.signedIn,
  );
}

/**
 * Who answers when Claude Code wants to act: the person, for every action ("ask"); Claude Code's
 * own auto mode ("auto"); or nobody, because the person chose Full access ("full").
 */
export type ClaudeCodeAccess = "ask" | "auto" | "full";

/**
 * What an access profile means for Claude Code. Null when the profile promises something that
 * can't be kept for a program outside the sandbox, such as read-only work.
 */
export function claudeCodeAccessFor(profile: {
  sandbox?: AccessSandboxMode;
  approval?: AccessApprovalPolicy;
  reviewer?: AccessReviewer;
}): ClaudeCodeAccess | null {
  if (!profile.sandbox || profile.sandbox === "read-only") return null;
  if (profile.approval === "never") {
    return profile.sandbox === "danger-full-access" ? "full" : null;
  }
  return profile.approval === "on-request" && profile.reviewer === "auto-review" ? "auto" : "ask";
}

/** What the access menu says about a choice while Claude Code is selected. */
export const CLAUDE_CODE_ACCESS_DESCRIPTIONS: Record<ClaudeCodeAccess, string> = {
  ask: "Claude Code asks you before every change, command and web request. Reading in the workspace doesn't ask.",
  auto: "Claude Code's own auto mode checks each action and decides, without asking you. CoWork OS's protected locations and blocked commands stay off limits.",
  full: "Claude Code changes files, runs commands and uses the network without asking. CoWork OS's protected locations and blocked commands stay off limits.",
};

export const CLAUDE_CODE_NOTICE_CHANGED_MESSAGE =
  "The Claude Code notice changed. Read and accept it in Settings to turn Claude Code on again.";

export const CLAUDE_CODE_ACCESS_MESSAGE =
  "Claude Code runs outside CoWork OS's sandbox, so it can't keep to this access profile's limits. Choose Ask for approval, Approve for me or Full access, or pick another model.";

export const CLAUDE_CODE_REVIEW_ACCESS_MESSAGE =
  "This session's access has folder or site rules, or your administrator limits it, and Claude Code can't be held to that. Ask another model.";

const LIMIT_LABELS: Record<ClaudeCodeLimitKind, string> = {
  named: "Plan limit",
  session: "5-hour limit",
  weekly_all: "Weekly limit",
  weekly_scoped: "Weekly limit",
};

export function claudeCodeLimitLabel(window: ClaudeCodeLimitWindow): string {
  if (window.kind === "named" && window.scope) return window.scope;
  return window.scope
    ? `${LIMIT_LABELS[window.kind]} (${window.scope})`
    : LIMIT_LABELS[window.kind];
}

/** True when the person should notice: a limit is close or reached, or extra usage is billed. */
export function claudeCodeLimitsNeedAttention(limits: ClaudeCodeLimits): boolean {
  return Boolean(
    limits.notice?.usingExtraUsage ||
    (limits.notice && limits.notice.status !== "allowed") ||
    limits.windows.some((window) => window.severity !== "normal"),
  );
}
