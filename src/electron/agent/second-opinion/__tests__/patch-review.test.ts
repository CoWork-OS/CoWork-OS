import { describe, it, expect, vi, afterEach } from "vitest";
import type {
  PatchReviewPreview,
  SecondOpinionStartInput,
  SecondOpinionConfig,
} from "../../../../shared/second-opinion";
import type { SecondOpinionHost } from "../service";
import { GitService } from "../../../git/GitService";
import { preparePatchRequest, previewPatch } from "../patch-review";
import { scopedReviewRequest } from "../review-request";
import type { LLMRequest } from "../../llm/types";

const preview: PatchReviewPreview = {
  branch: "review/filter",
  head: "candidate",
  target: "base",
  revision: "revision",
  goal: "Keep the first row for each order.",
  check: "test exit 0",
  changes: [
    { path: "a.js", text: "first patch" },
    { path: "b.js", text: "private second patch" },
  ],
  exclusions: ["sensitive file omitted"],
};
const selected: SecondOpinionStartInput = {
  taskId: "a",
  eventId: "worktree:revision",
  reviewer: { providerType: "openai", modelKey: "model", label: "Model" },
  patch: { revision: "revision", paths: ["a.js"], includeCheck: false },
};
const source = preparePatchRequest(preview, selected);
const config: SecondOpinionConfig = {
  eventId: selected.eventId,
  replyId: selected.eventId,
  reviewer: selected.reviewer,
  files: [],
  patch: source.scope,
};
const request: LLMRequest = {
  model: "model",
  maxTokens: 900,
  system: "original context",
  messages: [
    { role: "user", content: "unrelated material" },
    { role: "assistant", content: "private history" },
    {
      role: "user",
      content: [
        { type: "text", text: source.message },
        { type: "text", text: "do not transfer" },
      ],
    },
  ],
  tools: [],
  replayReasoning: true,
  systemBlocks: [],
  _callId: 8,
};
describe("selected-patch second opinions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it("builds a complete accounting of what was left out", () => {
    expect(source.scope).toMatchObject({ omitted: 2, includedCheck: false, paths: ["a.js"] });
    expect(source.message).toContain(preview.goal);
    expect(source.message).toContain("first patch");
    expect(source.message).not.toContain("private second patch");
    expect(source.message).not.toContain("test exit 0");
    const approved = preparePatchRequest(preview, {
      ...selected,
      patch: { ...selected.patch!, includeCheck: true },
    });
    expect(approved.message).toContain("test exit 0");
  });
  it.each(
    [[], ["a.js", "a.js"], ["unknown.js"], ["a.js", "absent.js"]].map((paths) => ({ paths })),
  )("requires an exact nonempty selection %#", ({ paths }) => {
    expect(() =>
      preparePatchRequest(preview, { ...selected, patch: { ...selected.patch!, paths } }),
    ).toThrow(/Select only/);
  });
  it("rejects a stale click, different event or external program", () => {
    expect(() => preparePatchRequest({ ...preview, revision: "changed" }, selected)).toThrow(
      /out of date/,
    );
    expect(() => preparePatchRequest(preview, { ...selected, eventId: "other" })).toThrow(
      /out of date/,
    );
    expect(() =>
      preparePatchRequest(preview, {
        ...selected,
        reviewer: { runtime: "claude-code", modelKey: "sonnet", label: "Claude Code" },
      }),
    ).toThrow(/connected model/);
  });
  it("rebuilds the final model request from the one approved text block", () => {
    const result = scopedReviewRequest(request, config, "openai", "model");
    expect(result.messages).toEqual([{ role: "user", content: source.message }]);
    expect(result.system).toContain("read-only patch reviewer");
    for (const key of [
      "tools",
      "toolChoice",
      "_callId",
      "replayReasoning",
      "systemBlocks",
      "promptCache",
    ])
      expect(result).not.toHaveProperty(key);
    expect(JSON.stringify(result)).not.toMatch(
      /unrelated material|private history|original context|do not transfer/,
    );
  });
  it("requires another preview for a changed prompt, provider, role or model", () => {
    for (const [provider, key] of [
      ["openai", "fallback"],
      ["ollama", "model"],
    ])
      expect(() => scopedReviewRequest(request, config, provider, key)).toThrow(/unavailable/);
    expect(() =>
      scopedReviewRequest(
        { ...request, messages: [{ role: "user", content: source.message + " changed" }] },
        config,
        "openai",
        "model",
      ),
    ).toThrow(/changed/);
    expect(() =>
      scopedReviewRequest(
        { ...request, messages: [{ role: "assistant", content: source.message }] },
        config,
        "openai",
        "model",
      ),
    ).toThrow(/changed/);
  });
  it("never tries to read excluded paths and verifies the current candidate before constructing a packet", async () => {
    const current = {
      checkout: "fixture",
      head: "h",
      ancestor: "a",
      target: "t",
      revision: "v",
      pending: [] as string[],
      history: [],
    };
    const host = {
      getTask: () => ({ source: "local", worktreeBranch: "fix", prompt: "goal" }),
      getCandidate: async () => ({
        candidate: current,
        paths: [".env", "a.js", "x.bin", "large.js"],
      }),
    } as unknown as SecondOpinionHost;
    const read = vi
      .spyOn(GitService, "reviewFile")
      .mockImplementation(async (_root, _base, _head, file) =>
        file === "a.js" ? "diff" : file === "x.bin" ? "Binary files differ" : "a".repeat(20001),
      );
    await expect(previewPatch(host, "task", "stale")).rejects.toThrow(/changed/);
    expect(read).not.toHaveBeenCalled();
    const result = await previewPatch(host, "task", "v");
    expect(read.mock.calls.map((call) => call[3])).toEqual(["a.js", "x.bin", "large.js"]);
    expect(result.exclusions).toHaveLength(3);
    expect(result.changes).toEqual([{ path: "a.js", text: "diff" }]);
    current.pending.push("new");
    await expect(previewPatch(host, "task", "v")).rejects.toThrow(/pending/);
  });
});
