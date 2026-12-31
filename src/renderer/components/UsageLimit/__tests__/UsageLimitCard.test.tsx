import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsageLimitWait } from "../../../../shared/usage-limit-wait";
import { laterChoices, UsageLimitCard } from "../UsageLimitCard";

const NOW = new Date(2027, 0, 14, 12, 0, 0).getTime();
const HOUR = 60 * 60_000;
const wait: UsageLimitWait = {
  taskId: "task-1",
  provider: "chatgpt",
  modelKey: "gpt-5",
  hitAt: NOW,
  resetsAt: NOW + 2 * HOUR,
  continued: 0,
};
const card = (
  changes: Partial<UsageLimitWait>,
  props: Partial<Parameters<typeof UsageLimitCard>[0]> = {},
) =>
  renderToStaticMarkup(
    <UsageLimitCard
      wait={{ ...wait, ...changes }}
      askable
      onChooseModel={() => undefined}
      {...props}
    />,
  ).replace(/\s/g, " ");

describe("UsageLimitCard", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vi.stubGlobal("window", { electronAPI: {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("offers to continue after a stated reset, or another model", () => {
    const html = card({});
    expect(html).toContain("ChatGPT usage limit reached");
    expect(html).toContain("in 2 h.");
    expect(html).toContain("Continue when it resets");
    expect(html).toContain("Choose another model");
    expect(html).not.toContain("Manage usage");
  });

  it("lets the person pick a time when the provider gave none", () => {
    const html = card({ resetsAt: undefined });
    expect(html).toContain("The provider didn&#x27;t say when the limit resets.");
    expect(html).toContain("In 5 hours");
    expect(html).toContain("Manage usage");
    expect(html).not.toContain("Continue when it resets");
    expect(laterChoices(NOW)[2].at).toBe(new Date(2027, 0, 15, 9, 0, 0).getTime());
  });

  it("says what happens next, and how to stop it", () => {
    const at = NOW + 2 * HOUR + 60_000;
    const html = card({ next: { at, how: "continue" } });
    expect(html).toContain("Continues at ");
    expect(html).toContain("Don&#x27;t continue");
    expect(html).toContain("Do this for every session");
    const reminder = card({ next: { at, how: "remind" } }, { askable: false });
    expect(reminder).toContain("Reminder at ");
    expect(reminder).not.toContain("Do this for every session");
  });

  it("only offers a reminder for an agent that takes the person's messages alone", () => {
    const html = card({ provider: "claude-code" }, { askable: false, onChooseModel: undefined });
    expect(html).toContain("Remind me when it resets");
    expect(html).not.toContain("Continue when it resets");
    expect(html).not.toContain("Choose another model");
  });

  it("offers another agent beside the reminder, and first until something is planned", () => {
    const own = { askable: false, onChooseModel: undefined, onContinueWith: () => undefined };
    const html = card({ provider: "agent:OpenCode" }, own);
    expect(html).toContain("OpenCode usage limit reached");
    expect(html).toMatch(/primary[^>]*>Continue with…</);
    expect(html).not.toMatch(/primary[^>]*>Remind me/);
    const planned = card({ next: { at: NOW + 2 * HOUR, how: "remind" } }, own);
    expect(planned).toMatch(/"notice-btn"[^>]*>Continue with…</);
    const reset = card({ resetsAt: NOW - HOUR }, own);
    expect(reset).toMatch(/primary[^>]*>Continue</);
    expect(reset).toMatch(/"notice-btn"[^>]*>Continue with…</);
    expect(card({}, { ...own, switchedTo: "Kiro" })).not.toContain("Continue with…");
  });

  it("continues right away after the reset or with another model", () => {
    const reset = card({ resetsAt: NOW - 60_000 });
    expect(reset).toContain("The ChatGPT usage limit has reset");
    expect(reset).toMatch(/primary[^>]*>Continue</);
    const switched = card({}, { switchedTo: "GPT-5 mini" });
    expect(switched).toContain("This session now uses GPT-5 mini");
    expect(switched).toMatch(/primary[^>]*>Continue now</);
    expect(switched).not.toContain("Continue when it resets");
  });

  it("offers to continue after a reminder, also when no reset was stated", () => {
    const html = card({ problem: "reminded", resetsAt: undefined }, { askable: false });
    expect(html).toContain("The wait is over");
    expect(html).toMatch(/primary[^>]*>Continue</);
  });

  it("explains why a wait ended", () => {
    expect(card({ problem: "still_limited", continued: 3 })).toContain("refused again");
    expect(card({ problem: "too_late", resetsAt: NOW - HOUR })).toContain("wasn&#x27;t running");
  });
});
