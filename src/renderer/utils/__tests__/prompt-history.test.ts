import { describe, expect, it, vi } from "vitest";
import { buildApprovalReplyMessage } from "../../../shared/approval-reply-message";
import type { Task, TaskEvent } from "../../../shared/types";
import { earlierPrompts, promptStep, stepPrompt } from "../prompt-history";

const task = (id: string, prompt: string, createdAt: number, more: Partial<Task> = {}) =>
  ({ id, prompt, title: id, status: "completed", workspaceId: "shop", createdAt, ...more }) as Task;
const said = (message: string, timestamp: number, more = {}) =>
  ({ id: message, type: "user_message", timestamp, payload: { message, ...more } }) as TaskEvent;

describe("earlier prompts", () => {
  it("lists this session, then its project, then the rest, each newest first and once", () => {
    const open = task("open", "Fix the export", 5);
    expect(
      earlierPrompts({
        events: [
          said("Fix the export", 5),
          said("Also the header", 6),
          said("Note from a teammate", 7, { messageSource: "agent" }),
          said("Wake up", 8, { hidden: true }),
        ],
        task: open,
        workspaceId: "shop",
        tasks: [
          task("a", "Plan a trip", 9, { workspaceId: "home" }),
          task("b", "decorated", 1, { userPrompt: "Count the stock" }),
          task("c", "Also the header", 3),
          task("d", "Sort the orders", 4),
          task("e", "A sub-agent's work", 10, { parentTaskId: "d" }),
          open,
        ],
      }),
    ).toEqual([
      "Also the header",
      "Fix the export",
      "Sort the orders",
      "Count the stock",
      "Plan a trip",
    ]);
  });

  it("leaves out what other people wrote and the app's words around an approval reply", () => {
    const slack = task("slack", "From a colleague", 5, { agentConfig: { originChannel: "slack" } });
    const tasks = [
      slack,
      task("bot", "To a bot", 4, { agentConfig: { botConversation: true } }),
      task("mine", "My own", 1),
    ];
    expect(
      earlierPrompts({
        events: [said(buildApprovalReplyMessage("Use the copy"), 6)],
        tasks,
        workspaceId: "shop",
      }),
    ).toEqual(["Use the copy", "My own"]);
    expect(
      earlierPrompts({ events: [said("Also theirs", 6)], tasks, task: slack, workspaceId: "shop" }),
    ).toEqual(["My own"]);
  });

  it("steps to prompts that contain the draft, and gives the draft back", () => {
    const prompts = vi.fn(() => ["Sort orders", "Count stock", "Export ORDERS", "orders"]);
    const first = stepPrompt(null, true, "orders", prompts)!;
    expect(first.text).toBe("Sort orders");
    const second = stepPrompt(first.recall, true, "", prompts)!;
    expect(second.text).toBe("Export ORDERS");
    expect(stepPrompt(second.recall, true, "", prompts)).toBeNull();
    expect(stepPrompt(second.recall, false, "", prompts)!.text).toBe("Sort orders");
    expect(stepPrompt(first.recall, false, "", prompts)).toEqual({ recall: null, text: "orders" });
    expect(stepPrompt(null, true, "nothing like it", prompts)).toBeNull();
    expect(stepPrompt(null, false, "", prompts)).toBeNull();
  });

  it("leaves the arrow keys to the text unless a prompt is shown or the box is empty", () => {
    const key = (name: string, more = {}) => ({
      key: name,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      ...more,
    });
    const typing = { recalling: false, empty: false, atEnd: false };
    const shown = { recalling: true, empty: false, atEnd: true };
    expect(promptStep(key("ArrowUp"), typing)).toBeNull();
    expect(promptStep(key("ArrowUp"), { ...typing, empty: true })).toBe("older");
    expect(promptStep(key("ArrowUp", { altKey: true }), typing)).toBe("older");
    expect(promptStep(key("ArrowDown", { altKey: true }), typing)).toBeNull();
    expect(promptStep(key("ArrowDown"), shown)).toBe("newer");
    expect(promptStep(key("ArrowUp"), { ...shown, atEnd: false })).toBeNull();
    for (const held of ["shiftKey", "metaKey", "ctrlKey"])
      expect(promptStep(key("ArrowUp", { altKey: true, [held]: true }), shown)).toBeNull();
  });
});
