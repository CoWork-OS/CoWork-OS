import { describe, expect, it } from "vitest";

import {
  currentTurnStartIndex,
  prepareReasoningReplay,
  piAiReplay,
  reasoningFromPiAiResponse,
  reasoningFromResponsesOutput,
  responsesReplayItems,
} from "../reasoning-replay";
import type { LLMMessage } from "../types";

describe("reasoning replay", () => {
  it("captures encrypted Responses reasoning and replays it only to the same model", () => {
    const reasoning = reasoningFromResponsesOutput(
      [
        { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "enc" },
        { type: "reasoning", id: "rs_2", summary: [] },
        { type: "function_call", call_id: "c1" },
      ],
      "gpt-6-sol",
    );
    expect(reasoning).toHaveLength(1);

    const message: LLMMessage = { role: "assistant", content: [], reasoning };
    expect(responsesReplayItems(message, "gpt-6-sol")).toEqual([
      { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "enc" },
    ]);
    expect(responsesReplayItems(message, "gpt-6-luna")).toEqual([]);
    const azureHistory = {
      ...message,
      reasoning: reasoning.map((item) => ({ ...item, replayHash: "azure-binding" })),
    };
    expect(responsesReplayItems(azureHistory, "gpt-6-sol")).toEqual([]);
    expect(responsesReplayItems(azureHistory, "gpt-6-sol", true)).toHaveLength(1);
  });

  it("keeps pi-ai thinking blocks with the metadata pi-ai needs to accept them", () => {
    const reasoning = reasoningFromPiAiResponse({
      api: "openai-codex-responses",
      provider: "openai-codex",
      model: "gpt-6-astra",
      content: [
        { type: "thinking", thinking: "plan", thinkingSignature: "sig" },
        { type: "text", text: "hi" },
      ],
    });
    const replay = piAiReplay({ role: "assistant", content: [], reasoning }, "gpt-6-astra");
    expect(replay).toEqual({
      blocks: [{ type: "thinking", thinking: "plan", thinkingSignature: "sig" }],
      api: "openai-codex-responses",
      provider: "openai-codex",
    });
    expect(piAiReplay({ role: "assistant", content: [], reasoning }, "other-model")).toBeNull();
  });

  it("limits replay to the current turn", () => {
    const messages: LLMMessage[] = [
      { role: "user", content: "first task" },
      { role: "assistant", content: [{ type: "text", text: "done" }] },
      { role: "user", content: "second task" },
      { role: "assistant", content: [] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "ok" }] },
    ];
    expect(currentTurnStartIndex(messages)).toBe(3);
  });

  it("defers hashing foreign and unsigned history but still binds later items to it", () => {
    let reads = 0;
    const messages: LLMMessage[] = [
      {
        role: "user",
        get content() {
          reads++;
          return "original";
        },
      },
      {
        role: "assistant",
        content: "answer",
        reasoning: [
          { format: "anthropic", model: "other", data: {}, replayHash: "foreign" },
          { format: "pi-ai", model: "test", data: {} },
        ],
      },
    ];
    const request = { model: "test", maxTokens: 8, system: "", messages };
    const replay = prepareReasoningReplay(request, "route", "pi-ai");
    expect(replay.messages[1].reasoning).toEqual([]);
    expect(reads).toBe(0);
    const signed = replay.bind({
      content: [{ type: "text", text: "done" }],
      stopReason: "end_turn",
      reasoning: [{ format: "pi-ai", model: "test", data: { id: 1 } }],
    });
    expect(reads).toBe(1);
    messages.push({ role: "assistant", content: signed.content, reasoning: signed.reasoning });
    const latest = () =>
      prepareReasoningReplay(request, "route", "pi-ai").messages.at(-1)?.reasoning;
    expect(latest()).toEqual(signed.reasoning);
    messages[0] = { role: "user", content: "changed" };
    expect(latest()).toEqual([]);
  });
});
