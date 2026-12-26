import { BUILTIN_ACCESS_PROFILES } from "../../../shared/access-profiles";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_CODE_ACCESS_MESSAGE,
  type ClaudeCodeLimits,
  type ClaudeCodeOptions,
  type ClaudeCodeState,
  type ClaudeCodeStatus,
} from "../../../shared/claude-code-runtime";
import {
  describeClaudeCodeAccess,
  describeClaudeCodeDraftProblem,
  describeClaudeCodeOffer,
} from "../../claude-code/composer";
import { formatLimitTime, summarizeClaudeCodeLimits } from "../../claude-code/limits-text";
import { saveClaudeCodeNewSession } from "../../claude-code/use-claude-code";
import { ClaudeCodeOption, ClaudeCodeOptionsPicker } from "../ClaudeCodeComposer";
import { ClaudeCodeSessionDropdown } from "../ClaudeCodeSessionDropdown";
import { ClaudeCodeLimitRing, ClaudeCodeLimitsView, keepLimitsCurrent } from "../ClaudeCodeLimits";
import { ClaudeCodeSource } from "../MainContent/ClaudeCodeSource";
import { ClaudeCodeQuickPanel } from "../MainContent/ModelDropdown";
import {
  ClaudeCodeAccountHelp,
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
  newSession: { chosen: false },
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

describe("Claude Code account help", () => {
  it("gives the commands in order and says CoWork can't do it", () => {
    const markup = renderToStaticMarkup(createElement(ClaudeCodeAccountHelp));
    const [signOut, signIn] = ["auth logout</code>", "auth login</code>"].map((text) =>
      markup.indexOf(text),
    );
    expect(signOut).toBeGreaterThan(0);
    expect(signIn).toBeGreaterThan(signOut);
    expect(markup).toContain("sign you in or out");
    expect(markup).toContain("everywhere on this computer");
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
      percent: 42,
    });
  });

  it("shows nothing in a task when nothing current is known", () => {
    expect(summarizeClaudeCodeLimits({ state: "not_applicable", windows: [] }, NOW)).toBeNull();
    const reset = { ...available, windows: [{ ...available.windows[0], resetsAt: NOW - 1 }] };
    expect(summarizeClaudeCodeLimits(reset, NOW)).toBeNull();
  });

  it("asks for the figures when a session opens and now and then, but not in a hidden window", () => {
    const getClaudeCodeLimits = vi.fn().mockRejectedValue(new Error("busy"));
    const page = { visibilityState: "visible" };
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", { electronAPI: { getClaudeCodeLimits }, setInterval, clearInterval });

    const stop = keepLimitsCurrent();
    expect(getClaudeCodeLimits).toHaveBeenCalledExactlyOnceWith({ refresh: false });
    vi.advanceTimersByTime(HOUR / 6);
    expect(getClaudeCodeLimits).toHaveBeenCalledTimes(2);
    page.visibilityState = "hidden";
    vi.advanceTimersByTime(HOUR / 6);
    expect(getClaudeCodeLimits).toHaveBeenCalledTimes(2);
    page.visibilityState = "visible";
    stop();
    vi.advanceTimersByTime(HOUR);
    expect(getClaudeCodeLimits).toHaveBeenCalledTimes(2);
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
    // It doesn't vanish when a changed notice turned it off.
    expect(describeClaudeCodeOffer(state({ enabled: false, noticeChanged: true }))).toContain(
      "notice changed",
    );
    expect(describeClaudeCodeOffer(state())).toBeNull();
    expect(describeClaudeCodeOffer(state({ status: status({ signedIn: false }) }))).toContain(
      "claude auth login",
    );
    expect(describeClaudeCodeOffer(state({ status: status({ installed: false }) }))).toContain(
      "isn't installed",
    );
  });

  const profile = (id: string) => BUILTIN_ACCESS_PROFILES.find((item) => item.id === id)!;
  const readOnly = { ...profile("ask_for_approval"), sandbox: "read-only" as const };

  it("runs in every built-in access profile, and the menu says what each one means", () => {
    for (const [id, text] of [
      ["ask_for_approval", "asks you before every change"],
      ["approve_for_me", "own auto mode"],
      ["full_access", "without asking"],
    ]) {
      expect(describeClaudeCodeDraftProblem({ access: profile(id) })).toBeNull();
      expect(describeClaudeCodeAccess(profile(id))).toContain(text);
    }
    const siteRules = [{ pattern: "x.com", access: "deny" as const }];
    for (const access of [
      readOnly,
      { ...profile("ask_for_approval"), domainRules: siteRules },
      { ...profile("ask_for_approval"), network: "disabled" as const },
    ]) {
      expect(describeClaudeCodeAccess(access)).toBe(CLAUDE_CODE_ACCESS_MESSAGE);
    }
  });

  it("explains every draft it can't run, starting with the access profile", () => {
    const smart = { mode: "smart" } as const;
    expect(
      describeClaudeCodeDraftProblem({ access: profile("full_access"), mode: smart }),
    ).toBeNull();
    expect(describeClaudeCodeDraftProblem({ access: readOnly, mode: smart })).toBe(
      CLAUDE_CODE_ACCESS_MESSAGE,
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
      expect(
        describeClaudeCodeDraftProblem({ access: profile("full_access"), ...draft }),
      ).toContain(text);
    }
  });

  it("can't be picked while something is missing, but can always be unpicked", () => {
    const option = (chosen: boolean, problem: string | null) =>
      renderToStaticMarkup(
        createElement(ClaudeCodeOption, {
          choice: { chosen, problem, onChoose: () => {}, options: {}, onOptionsChange: () => {} },
        }),
      );
    expect(option(false, null)).not.toContain("disabled");
    expect(option(false, "Not signed in")).toContain("disabled");
    expect(option(true, "Not signed in")).not.toContain("disabled");
  });

  it("shows a running session's own choice and leaves the limits to the ring", () => {
    const chip = (options: ClaudeCodeOptions) =>
      renderToStaticMarkup(
        createElement(ClaudeCodeSessionDropdown, {
          options,
          onOptionsChange: async () => {},
          models: [],
          selectedModel: "gpt-test",
          selectedProvider: "openai",
          onModelChange: () => {},
        }),
      );
    expect(chip({ model: "opus", effort: "xhigh" })).toContain("Opus 5.6 · Extra high");
    expect(chip({})).toContain("Claude Code");
    expect(chip({})).not.toMatch(/%|Default|gpt-test/);
  });

  it("offers every model and reasoning level, with the default first", () => {
    const markup = renderToStaticMarkup(
      createElement(ClaudeCodeOptionsPicker, {
        options: { model: "sonnet" },
        onChange: () => {},
      }),
    );
    const checked = [...markup.matchAll(/checked=""[^>]*\/>([^<]+)/g)].map((match) => match[1]);
    expect(checked).toEqual(["Sonnet 5.6", "Default"]);
    for (const label of [
      "Fable 5.2",
      "Opus 5.6",
      "Haiku 5.5",
      "Low",
      "Medium",
      "High",
      "Extra high",
      "Max",
    ]) {
      expect(markup).toContain(label);
    }
  });

  it("saves the choice for new sessions, and a second change keeps the first", () => {
    const save = vi.fn(async () => undefined);
    vi.stubGlobal("window", {
      dispatchEvent: vi.fn(),
      electronAPI: { setClaudeCodeNewSession: save },
    });
    const picked = saveClaudeCodeNewSession(state(), { chosen: true });
    const next = saveClaudeCodeNewSession(picked, { model: "opus", effort: "high" });
    expect(next.newSession).toEqual({ chosen: true, model: "opus", effort: "high" });
    expect(save).toHaveBeenLastCalledWith(next.newSession);
    expect(window.dispatchEvent).toHaveBeenCalledTimes(2);
  });

  it("offers the settings page where a problem can be solved", () => {
    const onOpenSettings = () => {};
    const choice = {
      chosen: false,
      problem: "The notice changed.",
      onChoose: () => {},
      onOpenSettings,
      options: {},
      onOptionsChange: () => {},
    };
    const row = renderToStaticMarkup(createElement(ClaudeCodeOption, { choice }));
    expect(row).toContain("The notice changed.");
    expect(row).not.toContain("disabled");
    const list = renderToStaticMarkup(
      createElement(ClaudeCodeSource, { choice, onPicked: () => {} }),
    );
    expect(list).toContain("Open Claude Code settings");
  });

  it("fills the ring to the fullest limit and is absent when none is known", () => {
    const ring = (value: ClaudeCodeState | null) =>
      renderToStaticMarkup(createElement(ClaudeCodeLimitRing, { state: value }));
    const fill = (markup: string) => Number(/stroke-dasharray="([\d.]+) /.exec(markup)?.[1] ?? 0);
    const circle = 2 * Math.PI * 6;
    expect(ring(state())).toContain('aria-label="Plan limits: 5-hour limit 42% used"');
    expect(fill(ring(state()))).toBeCloseTo(0.42 * circle, 3);
    const unused = [{ kind: "session" as const, percent: 0, severity: "normal" as const }];
    const empty = ring(state({ limits: { ...available, windows: unused } }));
    expect(empty).toContain("0% used");
    expect(fill(empty)).toBe(0);
    const notice = { status: "rejected" as const, usingExtraUsage: false, observedAt: NOW };
    const reached = ring(state({ limits: { ...available, notice } }));
    expect(reached).toContain("claude-code-ring warning");
    expect(fill(reached)).toBeCloseTo(circle, 3);
    expect(ring(state({ limits: { state: "not_applicable", windows: [] } }))).toBe("");
    expect(ring(null)).toBe("");
  });

  it("offers the model again while Claude Code is picked for a new session only", () => {
    const panel = (session?: { error: string }) =>
      renderToStaticMarkup(
        createElement(ClaudeCodeQuickPanel, {
          claudeCode: {
            chosen: true,
            problem: null,
            onChoose: () => {},
            options: {},
            onOptionsChange: () => {},
            session,
          },
          modelLabel: "Model A",
          onUseModel: () => {},
          onOpenAdvanced: () => {},
        }),
      );
    expect(panel()).toContain("Use Model A instead of Claude Code");
    expect(panel({ error: "" })).not.toContain("Model A");
  });

  it("shows Claude Code beside the other providers, and why it can't be used", () => {
    const list = (more: { problem?: string | null; chosen?: boolean } = {}) =>
      renderToStaticMarkup(
        createElement(ClaudeCodeSource, {
          choice: {
            chosen: false,
            problem: null,
            onChoose: () => {},
            options: { model: "opus" },
            onOptionsChange: () => {},
            session: { error: "" },
            ...more,
          },
          onPicked: () => {},
        }),
      );
    expect(list()).toContain("Your next message sends this conversation");
    expect(list()).not.toContain('aria-selected="true"');
    expect(list({ chosen: true })).toMatch(/aria-selected="true"[^]*?Opus 5\.6/);
    expect(list({ problem: "Sign in first." })).toContain("Sign in first.");
    expect(list({ problem: "Sign in first." })).not.toContain("Opus");
  });
});
