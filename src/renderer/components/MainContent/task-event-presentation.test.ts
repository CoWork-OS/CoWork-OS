import { describe, expect, it } from "vitest";

import type { TaskEvent } from "../../../shared/types";
import {
  buildPauseDecisionFallbackFromRecentEvents,
  formatTranscriptTime,
  getAssistantBubbleStatusLabel,
  getCompletionSummaryText,
} from "./task-event-presentation";
import { findLastAssistantResponse, findLastPublicAssistantMessage } from "./task-feed-logic";

function completionEvent(payload: Record<string, unknown>): TaskEvent {
  return {
    id: "completion-1",
    taskId: "task-1",
    timestamp: 1,
    type: "timeline_step_finished",
    payload: {
      legacyType: "task_completed",
      ...payload,
    },
    schemaVersion: 2,
  } as TaskEvent;
}

describe("transcript presentation", () => {
  it("keeps local time labels across render batches, including invalid dates", async () => {
    for (const timestamp of [0, Date.UTC(2026, 6, 8, 23, 45), NaN, 1e17]) {
      const expected = new Date(timestamp).toLocaleTimeString(undefined, {
        hour: "2-digit",
        minute: "2-digit",
      });
      expect(formatTranscriptTime(timestamp)).toBe(expected);
      await Promise.resolve();
      expect(formatTranscriptTime(timestamp)).toBe(expected);
    }
  });

  it("reuses the full public reply for a clipped completion and ignores empty summaries", () => {
    const message = "A".repeat(380);
    const reply = completionEvent({ legacyType: "assistant_message", message });
    const internal = completionEvent({ legacyType: "assistant_message", internal: true });
    const clipped = completionEvent({ resultSummary: message.slice(0, 300) + "..." });
    const ownAnswer = completionEvent({ resultSummary: "Separate conclusion" });
    const empty = completionEvent({});
    expect(findLastAssistantResponse([empty])).toBeNull();
    expect(findLastAssistantResponse([reply, internal, empty])).toBe(internal);
    expect(findLastPublicAssistantMessage([reply, internal, empty])).toBe(reply);
    expect(findLastAssistantResponse([reply, internal, clipped, empty])).toBe(reply);
    expect(findLastAssistantResponse([reply, ownAnswer, empty])).toBe(ownAnswer);
    // The player that the app adds for a new video is not the reply that the buttons act on.
    const player = completionEvent({
      legacyType: "assistant_message",
      internal: true,
      generatedBy: "media_preview",
    });
    expect(findLastAssistantResponse([reply, player])).toBe(reply);
  });
});

describe("getCompletionSummaryText", () => {
  it("does not append internal semantic summaries to the answer", () => {
    expect(
      getCompletionSummaryText(
        completionEvent({
          resultSummary: "The user-facing answer.",
          semanticSummary: "Browser Navigate https://web.whatsapp.com/ · List Directory",
        }),
      ),
    ).toBe("The user-facing answer.");
  });

  it("does not create an answer from a semantic-only completion", () => {
    expect(
      getCompletionSummaryText(
        completionEvent({ semanticSummary: "Searched Message History References" }),
      ),
    ).toBe("");
  });
});

describe("getAssistantBubbleStatusLabel", () => {
  it("leaves an ordinary pause to the reply controls and ignores previous-turn blockers", () => {
    expect(getAssistantBubbleStatusLabel({ status: "paused" })).toBe("");
    const failure = completionEvent({
      legacyType: "tool_error",
      success: false,
      error: "Missing input",
    });
    const reply = { ...completionEvent({ legacyType: "user_message" }), id: "reply" };
    const pause = { ...completionEvent({ legacyType: "task_paused" }), id: "pause" };
    expect(buildPauseDecisionFallbackFromRecentEvents([failure, pause], pause)).toContain(
      "Missing input",
    );
    expect(buildPauseDecisionFallbackFromRecentEvents([failure, reply, pause], pause)).toBe("");
  });

  it("does not label an earlier answer as cancelled when a later follow-up is stopped", () => {
    const answer = { ...completionEvent({}), timestamp: 1_000 };
    const followUp = {
      ...completionEvent({ legacyType: "user_message" }),
      id: "follow-up",
      timestamp: 2_000,
    };
    const task = { status: "cancelled" as const };
    expect(
      getAssistantBubbleStatusLabel(task, undefined, {
        event: answer,
        events: [answer, followUp],
      }),
    ).toBe("");
    const currentAnswer = { ...answer, id: "current-answer", timestamp: 3_000 };
    expect(
      getAssistantBubbleStatusLabel(task, undefined, {
        event: currentAnswer,
        events: [answer, followUp, currentAnswer],
      }),
    ).toBe("Cancelled");
    expect(
      getAssistantBubbleStatusLabel(task, undefined, {
        event: answer,
        events: [answer, { ...followUp, taskId: "child-task" }],
      }),
    ).toBe("Cancelled");
  });
  it("keeps successful exact-output answers free of completion decoration", () => {
    expect(
      getAssistantBubbleStatusLabel({
        status: "completed",
        terminalStatus: "ok",
      }),
    ).toBe("");
  });

  it("keeps partial-success state visible", () => {
    expect(
      getAssistantBubbleStatusLabel({
        status: "completed",
        terminalStatus: "partial_success",
      }),
    ).toBe("Partly done");
  });

  it("uses the skill-specific pause label", () => {
    expect(
      getAssistantBubbleStatusLabel({
        status: "paused",
        awaitingUserInputReasonCode: "skill_parameters",
      }),
    ).toBe("Waiting for your skill answer");
  });
});
