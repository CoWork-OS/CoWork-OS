import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import {
  areTaskConversationFlowPropsEqual,
  type TaskConversationFlow,
} from "../TaskConversationFlow";

type ChatProps = ComponentProps<typeof TaskConversationFlow>;

describe("when the chat is drawn again", () => {
  // The other values are the same objects in both, as when nothing else happens.
  const chat = {
    task: { id: "task-1", status: "completed" },
    events: [],
    timelineItems: [],
    shownSkillDraftIds: new Set<string>(),
    suggestedTasksEnabled: true,
  } as unknown as ChatProps;

  it("leaves it alone when nothing changed", () => {
    expect(areTaskConversationFlowPropsEqual(chat, { ...chat })).toBe(true);
  });

  it("shows a skill draft that was read after the turn's last event", () => {
    const withDraft = { ...chat, shownSkillDraftIds: new Set(["draft-1"]) };
    expect(areTaskConversationFlowPropsEqual(chat, withDraft)).toBe(false);
  });

  it("follows the setting for suggested tasks", () => {
    const withoutSuggestions = { ...chat, suggestedTasksEnabled: false };
    expect(areTaskConversationFlowPropsEqual(chat, withoutSuggestions)).toBe(false);
  });
});
