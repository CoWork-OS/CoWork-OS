import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_MODELS_PROVIDER } from "../../../shared/local-models";
import { TaskExecutor } from "../executor";

/** Asks a provider that answers after `seconds`, with the two minutes most requests get. */
async function ask(type: string, seconds: number): Promise<unknown> {
  const answer = {
    content: [],
    stopReason: "end_turn",
    usage: { inputTokens: 1, outputTokens: 1 },
  };
  const executor = Object.assign(Object.create(TaskExecutor.prototype), {
    task: { id: "task", agentConfig: {} },
    daemon: {},
    abortController: new AbortController(),
    emitEvent: vi.fn(),
    modelId: "small",
    provider: {
      type,
      createMessage: () =>
        new Promise((resolve) => setTimeout(() => resolve(answer), seconds * 1000)),
    },
    refreshProviderIfSettingsChanged: vi.fn(),
  });
  const request = { model: "small", maxTokens: 8, system: "", messages: [] };
  const response = executor
    .createMessageWithTimeout(request, 2 * 60_000, "Plan creation")
    .then(() => "answered")
    .catch((error: Error) => error.message);
  await vi.advanceTimersByTimeAsync(seconds * 1000 + 1);
  return response;
}

describe("how long a task waits for a model on this computer", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("gives it time to read a long request", async () => {
    expect(await ask(LOCAL_MODELS_PROVIDER, 9 * 60)).toBe("answered");
  });

  it("still ends a request that never comes back", async () => {
    expect(await ask(LOCAL_MODELS_PROVIDER, 11 * 60)).toContain("timed out");
  });

  it("does not change the wait for other providers", async () => {
    expect(await ask("ollama", 3 * 60)).toContain("timed out");
    expect(await ask("openai", 3 * 60)).toContain("timed out");
  });
});
