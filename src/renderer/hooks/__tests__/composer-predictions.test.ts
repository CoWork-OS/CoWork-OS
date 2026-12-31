import { afterEach, describe, expect, it, vi } from "vitest";
import {
  composerPredictionsEnabled,
  scheduleComposerPrediction,
  scheduleSessionPrediction,
} from "../useComposerPredictions";
import type { ComposerPrediction } from "../../../shared/composer-predictions";

import { requestAgentHandoff } from "../../components/AgentHandoff/open-handoff";
import { openBranchReview } from "../../components/BranchReview/open-review";

describe("prediction preferences and previews", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  function desktop(value: string | null) {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    vi.stubGlobal("localStorage", { getItem: () => value });
    vi.useFakeTimers();
  }

  it.each([
    [null, false],
    ["false", false],
    ["true", true],
    ["1", false],
    ["", false],
  ] as const)(
    "preference %s starts a prediction only when explicitly enabled",
    async (value, expected) => {
      desktop(value);
      expect(composerPredictionsEnabled()).toBe(expected);
      const request = vi.fn().mockResolvedValue(null);
      const stop = scheduleSessionPrediction(request, vi.fn(), vi.fn());
      await vi.advanceTimersByTimeAsync(800);
      expect(request).toHaveBeenCalledTimes(expected ? 1 : 0);
      stop();
    },
  );

  it("fails closed if local settings are unreadable", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("unavailable");
      },
    });
    expect(composerPredictionsEnabled()).toBe(false);
  });

  it("does not begin a prediction while a dialog is open", async () => {
    desktop("true");
    vi.stubGlobal("document", { querySelectorAll: () => [{ getClientRects: () => [{}] }] });
    const request = vi.fn().mockResolvedValue(null);
    const stop = scheduleSessionPrediction(request, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(800);
    expect(request).not.toHaveBeenCalled();
    stop();
  });

  it.each(["review", "handoff"])(
    "cancels the debounce and queued request on %s preview",
    async (kind) => {
      desktop("true");
      const open = () =>
        kind === "review"
          ? openBranchReview({ taskId: "a", workspaceId: "w", view: "opinion" })
          : requestAgentHandoff({ taskId: "a" });
      const request = vi.fn(() => new Promise<ComposerPrediction | null>(() => {}));
      const abort = vi.fn();
      const stop = scheduleSessionPrediction(request, vi.fn(), abort);
      open();
      await vi.advanceTimersByTimeAsync(800);
      expect(request).not.toHaveBeenCalled();
      expect(abort).not.toHaveBeenCalled();
      stop();
      const end = scheduleSessionPrediction(request, vi.fn(), abort);
      await vi.advanceTimersByTimeAsync(800);
      expect(request).toHaveBeenCalledOnce();
      open();
      end();
      expect(abort).toHaveBeenCalledOnce();
    },
  );
});

describe("prediction request lifecycle", () => {
  afterEach(() => vi.useRealTimers());

  it("does not call the provider if typing starts during debounce", async () => {
    vi.useFakeTimers();
    const request = vi.fn().mockResolvedValue(null);
    const cancel = scheduleComposerPrediction(request, vi.fn());
    cancel();
    await vi.advanceTimersByTimeAsync(1000);
    expect(request).not.toHaveBeenCalled();
  });

  it("discards a late prediction after typing, disabling, or switching chats", async () => {
    vi.useFakeTimers();
    let resolve!: (result: ComposerPrediction) => void;
    const request = vi.fn(
      () =>
        new Promise<ComposerPrediction>((done) => {
          resolve = done;
        }),
    );
    const show = vi.fn();
    const cancel = scheduleComposerPrediction(request, show);
    await vi.advanceTimersByTimeAsync(700);
    cancel();
    resolve({ revision: "old", text: "Wrong chat" });
    await Promise.resolve();
    expect(show).not.toHaveBeenCalled();
  });

  it("cancels an in-flight provider request once when the composer changes", async () => {
    vi.useFakeTimers();
    const abort = vi.fn();
    const cancel = scheduleComposerPrediction(() => new Promise(() => {}), vi.fn(), abort);
    await vi.advanceTimersByTimeAsync(700);
    cancel();
    cancel();
    expect(abort).toHaveBeenCalledOnce();
  });

  it("does not send cancel IPC for debounce-only or settled requests", async () => {
    vi.useFakeTimers();
    const abort = vi.fn();
    scheduleComposerPrediction(async () => null, vi.fn(), abort)();
    const cancel = scheduleComposerPrediction(async () => null, vi.fn(), abort);
    await vi.advanceTimersByTimeAsync(700);
    cancel();
    expect(abort).not.toHaveBeenCalled();
  });

  it("shows the settled suggestion without sending any message", async () => {
    vi.useFakeTimers();
    const result = { revision: "current", text: "Explain the tradeoffs" };
    const show = vi.fn();
    scheduleComposerPrediction(async () => result, show);
    await vi.advanceTimersByTimeAsync(700);
    expect(show).toHaveBeenCalledExactlyOnceWith(result);
  });

  it("keeps the composer usable on provider failure", async () => {
    vi.useFakeTimers();
    const show = vi.fn();
    scheduleComposerPrediction(async () => {
      throw new Error("offline");
    }, show);
    await vi.advanceTimersByTimeAsync(700);
    expect(show).not.toHaveBeenCalled();
  });
});
