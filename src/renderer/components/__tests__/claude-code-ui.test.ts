import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_CODE_FULL_ACCESS_MESSAGE,
  type ClaudeCodeLimits,
  type ClaudeCodeState,
  type ClaudeCodeStatus,
} from "../../../shared/claude-code-runtime";
import {
  describeClaudeCodeDraftProblem,
  describeClaudeCodeOffer,
} from "../../claude-code/composer";
import { formatLimitTime, summarizeClaudeCodeLimits } from "../../claude-code/limits-text";
import { ClaudeCodeOption, ClaudeCodeRuntimeChip } from "../ClaudeCodeComposer";
import { QuickModelPicker } from "../MainContent/ModelDropdown";
import {
  ClaudeCodeLimitsView,
  ClaudeCodeSettings,
  describeClaudeCodeStatus,
} from "../ClaudeCodeSettings";

const NOW = new Date(2026, 11, 25, 12, 0).getTime();
const HOUR = 60 * 60 * 1000;
const status = (more: Partial<ClaudeCodeStatus> = {}): ClaudeCodeStatus => ({
  installed: true,
  version: "2.1.358",
  supported: true,
  signedIn: true,
  method: "claude_account",
  checkedAt: NOW,
  ...more,
});
const available: ClaudeCodeLimits = {
  state: "available",
  windows: [
    { kind: "session", percent: 42, resetsAt: NOW + 2 * HOUR, severity: "normal" },
    { kind: "weekly_scoped", scope: "Opus", percent: 12, severity: "normal" },
  ],
  checkedAt: NOW,
};
const state = (more: Partial<ClaudeCodeState> = {}): ClaudeCodeState => ({
  enabled: true,
  status: status(),
  limits: available,
  ...more,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Claude Code settings", () => {
  it("is off at first, with the notice, and can't be turned on before it is accepted", () => {
    vi.stubGlobal("window", { electronAPI: {} });
    const markup = renderToStaticMarkup(createElement(ClaudeCodeSettings));
    expect(markup).toContain("Anthropic has not approved this integration");
    expect(markup).toContain("not made or");
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Turn on<\/button>/);
    expect(markup).not.toContain("Plan limits");
  });

  it("points browser users to the desktop app", () => {
    vi.stubGlobal("window", { coworkBrowserHost: true });
    expect(renderToStaticMarkup(createElement(ClaudeCodeSettings))).toContain("desktop app");
  });

  it.each([
    [{ installed: false }, "not found"],
    [{ supported: false, version: "2.0.0" }, "Version 2.0.0 is installed. CoWork needs"],
    [{ signedIn: false, method: "none" as const }, "CoWork doesn't sign in for you"],
    [{ problem: "sign_in_unreadable" as const, signedIn: false }, "did not say"],
    [{ problem: "version_unreadable" as const, supported: false }, "did not report its version"],
    [{}, "Signed in with: Your Claude account"],
    [{ method: "api_key" as const }, "Signed in with: API key"],
  ])("explains %j", (more, text) => {
    expect(describeClaudeCodeStatus(status(more)).text).toContain(text);
  });
});

describe("Claude Code plan limits", () => {
  const view = (limits: ClaudeCodeLimits) =>
    renderToStaticMarkup(
      createElement(ClaudeCodeLimitsView, { limits, busy: false, onRefresh: () => {} }),
    );

  it("shows every reported window, where the figures come from and that they may lag", () => {
    const markup = view({ ...available, extraUsage: { enabled: true, percent: 25 } });
    expect(markup).toContain("5-hour limit");
    expect(markup).toContain("42% used");
    expect(markup).toContain("Weekly limit (Opus)");
    expect(markup).toContain("Extra usage is on");
    expect(markup).toContain("25% of this month");
    expect(markup).toContain("also outside CoWork, and may lag");
  });

  it.each<[string, ClaudeCodeLimits, string]>([
    ["an API key", { state: "not_applicable", windows: [] }, "no plan limits to show"],
    ["an unreadable report", { state: "unavailable", windows: [] }, "did not report readable"],
    ["no check yet", { state: "unchecked", windows: [] }, "Not checked yet"],
  ])("never shows a percentage for %s", (_name, limits, text) => {
    const markup = view(limits);
    expect(markup).toContain(text);
    expect(markup).not.toContain("%");
  });

  it("keeps older figures after a failed refresh and says so", () => {
    const markup = view({ ...available, refreshFailed: true });
    expect(markup).toContain("42% used");
    expect(markup).toContain("the last refresh failed");
  });

  it("warns when a limit is reached or extra usage is billed", () => {
    const notice = { observedAt: NOW, resetsAt: NOW + HOUR, window: "Weekly limit" };
    const rejected = { ...notice, status: "rejected" as const, usingExtraUsage: false };
    expect(view({ ...available, notice: rejected })).toContain("Weekly limit was reached");
    expect(summarizeClaudeCodeLimits({ ...available, notice: rejected }, NOW)).toMatchObject({
      text: expect.stringContaining("Weekly limit reached, resets"),
      tone: "warning",
    });
    const billed = { ...notice, status: "allowed" as const, usingExtraUsage: true };
    expect(view({ ...available, notice: billed })).toContain("bills it separately");
    expect(summarizeClaudeCodeLimits({ ...available, notice: billed }, NOW)?.tone).toBe("warning");
    // The notice is about a window that has reset by now.
    const old = { ...available, notice: { ...rejected, resetsAt: NOW - 1 } };
    expect(summarizeClaudeCodeLimits(old, NOW)).toEqual({
      text: "5-hour limit 42% used",
      tone: "normal",
    });
  });

  it("shows nothing in a task when nothing current is known", () => {
    expect(summarizeClaudeCodeLimits({ state: "not_applicable", windows: [] }, NOW)).toBeNull();
    const reset = { ...available, windows: [{ ...available.windows[0], resetsAt: NOW - 1 }] };
    expect(summarizeClaudeCodeLimits(reset, NOW)).toBeNull();
  });

  it("writes reset times in local time, with the day when it isn't today", () => {
    expect(formatLimitTime(NOW + HOUR, NOW, "en-US")).toMatch(/^1:00\sPM$/);
    expect(formatLimitTime(NOW + 48 * HOUR, NOW, "en-US")).toMatch(/^Sun/);
    expect(formatLimitTime(NOW + 240 * HOUR, NOW, "en-US")).toMatch(/^Jan 4/);
  });
});

describe("Claude Code in the composer", () => {
  it("is offered only when turned on, and says what is missing", () => {
    expect(describeClaudeCodeOffer(null)).toBeUndefined();
    expect(describeClaudeCodeOffer(state({ enabled: false }))).toBeUndefined();
    expect(describeClaudeCodeOffer(state())).toBeNull();
    expect(describeClaudeCodeOffer(state({ status: status({ signedIn: false }) }))).toContain(
      "claude auth login",
    );
    expect(describeClaudeCodeOffer(state({ status: status({ installed: false }) }))).toContain(
      "isn't installed",
    );
  });

  it("explains every draft it can't run, starting with the access profile", () => {
    const smart = { mode: "smart" } as const;
    expect(describeClaudeCodeDraftProblem({ fullAccess: true, mode: smart })).toBeNull();
    expect(describeClaudeCodeDraftProblem({ fullAccess: false, mode: smart })).toBe(
      CLAUDE_CODE_FULL_ACCESS_MESSAGE,
    );
    for (const [draft, text] of [
      [{ mode: { mode: "chat" } }, "chat-only"],
      [{ mode: { mode: "smart", executionOverride: "plan" } }, "planning"],
      [{ collaborative: true }, "team"],
      [{ autonomous: true }, "autonomous"],
      [{ temporary: true }, "temporary"],
      [{ mentions: true }, "@mention"],
      [{ command: true }, "commands"],
    ] as const) {
      expect(describeClaudeCodeDraftProblem({ fullAccess: true, ...draft })).toContain(text);
    }
  });

  it("can't be picked while something is missing, but can always be unpicked", () => {
    const option = (chosen: boolean, problem: string | null) =>
      renderToStaticMarkup(
        createElement(ClaudeCodeOption, {
          choice: { chosen, problem, onChoose: () => {} },
          onPicked: () => {},
        }),
      );
    expect(option(false, null)).not.toContain("disabled");
    expect(option(false, "Not signed in")).toContain("disabled");
    expect(option(true, "Not signed in")).not.toContain("disabled");
  });

  it("offers the model again, without its effort slider, while Claude Code is picked", () => {
    const menu = (chosen: boolean) =>
      renderToStaticMarkup(
        createElement(QuickModelPicker, {
          providerType: "openai",
          providerLabel: "OpenAI",
          accessLabel: "API key",
          selectedModelLabel: "Model A",
          selectedReasoningEffort: "low",
          reasoningEffortOptions: [
            { value: "low", label: "Low" },
            { value: "high", label: "High" },
          ],
          onReasoningEffortChange: () => {},
          onOpenAdvanced: () => {},
          claudeCode: { chosen, problem: null, onChoose: () => {} },
          onPicked: () => {},
        }),
      );
    expect(menu(false)).toContain('type="range"');
    expect(menu(false)).not.toContain("instead of Claude Code");
    expect(menu(true)).not.toContain('type="range"');
    expect(menu(true)).toContain("Use Model A instead of Claude Code");
  });

  it("names the runtime in a running task and the fullest limit, when one is known", () => {
    const chip = (value: ClaudeCodeState | null) =>
      renderToStaticMarkup(createElement(ClaudeCodeRuntimeChip, { state: value }));
    expect(chip(state())).toContain("5-hour limit 42% used");
    expect(chip(state({ limits: { state: "not_applicable", windows: [] } }))).not.toContain("%");
    expect(chip(null)).toContain("Claude Code");
  });
});
