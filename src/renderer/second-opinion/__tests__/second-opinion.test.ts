import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SecondOpinionView } from "../../../shared/second-opinion";
import {
  SecondOpinionActionsContext,
  SecondOpinionReviewsContext,
  type SecondOpinionActions,
} from "../context";
import { leavesOut, reviewFacts, reviewLine, sendsWhat } from "../labels";
import {
  findReviewer,
  loadReviewers,
  reviewerId,
  suggestReviewer,
  type ReviewerGroup,
} from "../reviewers";
import { SecondOpinionLines } from "../SecondOpinionLines";
import { SecondOpinionPanel } from "../SecondOpinionPanel";

const groups: ReviewerGroup[] = [
  {
    type: "anthropic",
    name: "Claude API",
    models: [
      { key: "haiku-4-5", displayName: "Haiku" },
      { key: "opus-5-6", displayName: "Opus" },
    ],
  },
  {
    type: "openai",
    name: "OpenAI",
    models: [
      { key: "gpt-small", displayName: "Small" },
      { key: "gpt-6.3-astra", displayName: "GPT-6.3 Astra" },
    ],
  },
];

const review: SecondOpinionView = {
  id: "review",
  taskId: "s",
  eventId: "end",
  replyId: "reply",
  reviewer: { label: "GPT-6.3 Astra", providerType: "openai", modelKey: "gpt-6.3-astra" },
  createdAt: 1,
  status: "done",
  text: "raw words",
  result: {
    verdict: "would_change",
    summary: "Let go too early.",
    points: [
      { number: 1, text: "Hold the lock.", file: "src/a.ts", line: 4, unsure: false },
      { number: 2, text: "Add a test.", unsure: true },
    ],
  },
  filesRead: 6,
  durationMs: 48_000,
  sent: [2],
  stale: false,
  chat: [],
  answering: false,
};

const draw = (element: React.ReactElement, reviews: SecondOpinionView[]) =>
  renderToStaticMarkup(
    React.createElement(SecondOpinionReviewsContext.Provider, { value: reviews }, element),
  );
const panel = (view: SecondOpinionView) =>
  draw(
    React.createElement(SecondOpinionPanel, {
      panel: { kind: "review", id: "review" },
      onClose: () => {},
      onOpenThread: () => {},
    }),
    [view],
  );

describe("the suggested reviewer", () => {
  const session = { provider: "anthropic", model: "opus-5-6" };

  it("is the last one picked while it is still connected", () => {
    const last = reviewerId("openai", "gpt-small");
    expect(suggestReviewer(groups, session, last)).toBe(last);
    expect(suggestReviewer(groups, session, reviewerId("gone", "x"))).toBe(
      reviewerId("openai", "gpt-6.3-astra"),
    );
  });

  it("is a strong model of another provider, else another model", () => {
    expect(suggestReviewer(groups, { provider: "openai", model: "gpt-6.3-astra" }, null)).toBe(
      reviewerId("anthropic", "opus-5-6"),
    );
    expect(suggestReviewer(groups.slice(0, 1), session, null)).toBe(
      reviewerId("anthropic", "haiku-4-5"),
    );
    expect(suggestReviewer([], session, null)).toBeNull();
  });

  it("is found by its id", () => {
    expect(findReviewer(groups, reviewerId("openai", "gpt-small"))).toMatchObject({
      group: { name: "OpenAI" },
      reviewer: { label: "Small", providerType: "openai", modelKey: "gpt-small" },
    });
    expect(findReviewer(groups, "nothing")).toBeNull();
  });
});

it("offers your own Claude Code as another view, but not first to an Anthropic session", () => {
  const own: ReviewerGroup = {
    type: "claude-code",
    name: "Your Claude Code",
    models: [
      { key: "fable", displayName: "Fable 5.2" },
      { key: "opus", displayName: "Opus 5.6" },
    ],
  };
  const id = reviewerId("claude-code", "opus");
  expect(findReviewer([own], id)?.reviewer).toEqual({
    label: "Opus 5.6",
    runtime: "claude-code",
    modelKey: "opus",
  });
  expect(suggestReviewer([own], { provider: "openai", model: "" }, null)).toBe(id);
  expect(suggestReviewer([own, groups[1]], { provider: "anthropic", model: "" }, null)).toBe(
    reviewerId("openai", "gpt-6.3-astra"),
  );
});

it("lists the connected models when the check of Claude Code hangs", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {
    setTimeout,
    electronAPI: {
      getLLMConfigStatus: async () => ({
        providers: [{ type: "openai", name: "OpenAI", configured: true }],
      }),
      getProviderModels: async () => [{ key: "gpt-small", displayName: "Small" }],
      getClaudeCodeState: async () => ({ enabled: true, status: null }),
      checkClaudeCode: () => new Promise(() => {}),
    },
  });
  try {
    const loading = loadReviewers();
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await loading).map(({ name }) => name)).toEqual(["OpenAI"]);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

describe("the words around a review", () => {
  it("says how it stands in one line", () => {
    expect(reviewLine(review)).toBe("GPT-6.3 Astra: 2 points");
    expect(reviewLine({ ...review, status: "running" })).toBe("GPT-6.3 Astra is reading…");
    expect(reviewLine({ ...review, result: null })).toBe("GPT-6.3 Astra: second opinion");
    const agrees = { verdict: "agrees" as const, summary: "", points: [] };
    expect(reviewLine({ ...review, result: agrees })).toBe("GPT-6.3 Astra: Agrees");
    expect(reviewFacts(review)).toBe("GPT-6.3 Astra · read 6 files · 48 s");
  });

  it("says what is sent, to whom, and what is left out", () => {
    expect(sendsWhat({ files: ["a", "b"], leftOut: 0 }, groups[1])).toContain(
      "Sends this reply and 2 changed files to OpenAI.",
    );
    expect(sendsWhat({ files: [], leftOut: 0 }, groups[1])).toContain(
      "Sends this reply to OpenAI.",
    );
    const own = { type: "claude-code" as const, name: "Your Claude Code" };
    expect(sendsWhat({ files: [], leftOut: 0 }, own)).toMatch(
      /to Anthropic, through your own Claude Code\..*counts against your Claude usage/,
    );
    expect(leavesOut({ files: [], leftOut: 0 })).toBeNull();
    expect(leavesOut({ files: [], leftOut: 1 })).toContain("1 changed file is left out");
  });
});

describe("the panel", () => {
  it("shows the verdict and each point with its place, and sends nothing by itself", () => {
    const markup = panel(review);
    expect(markup).toContain("Would change");
    expect(markup).toContain("src/a.ts:4");
    expect(markup).toContain("Not sure");
    expect(markup).toContain("Choose a point to send");
    expect(markup).not.toContain("checked=");
    expect(markup).not.toContain("Files changed after");
  });

  it("says when files changed since, and offers to ask again", () => {
    expect(panel({ ...review, stale: true })).toContain("Files changed after this was asked");
    expect(panel({ ...review, status: "failed", result: null, error: "No answer." })).toContain(
      "No answer.",
    );
  });

  it("shows an answer in another form as it was written", () => {
    const markup = panel({ ...review, result: null });
    expect(markup).toContain("raw words");
    expect(markup).not.toContain("Choose a point");
  });
});

it("keeps a line under the reply, whichever entry the conversation drew for it", () => {
  const line = (eventId: string) =>
    draw(
      React.createElement(
        SecondOpinionActionsContext.Provider,
        { value: {} as SecondOpinionActions },
        React.createElement(SecondOpinionLines, { eventId }),
      ),
      [review],
    );
  expect(line("end")).toContain("GPT-6.3 Astra: 2 points");
  expect(line("reply")).toContain("GPT-6.3 Astra: 2 points");
  expect(line("other")).toBe("");
});
