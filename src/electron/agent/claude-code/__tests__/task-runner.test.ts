import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import {
  earlierConversation,
  eventsSinceEntry,
  findSavedSession,
  forkedConversation,
} from "../history";

const event = (type: string, message: string, more = {}) =>
  ({ type, timestamp: 1, payload: { message, forkedFromTaskId: "t0", ...more } }) as TaskEvent;

describe("the history of a forked task", () => {
  it("holds the first prompt and the copied messages, not the fork's own", () => {
    const events = [
      event("assistant_message", "Fixed"),
      event("assistant_message", "Hidden", { internal: true }),
      event("user_message", "Next", { forkedFromTaskId: undefined }),
    ];
    expect(forkedConversation(events, "Fix it")).toBe("User: Fix it\n\nAssistant: Fixed");
    expect(forkedConversation([event("user_message", "Fix it")], "Fix it")).toBe("User: Fix it");
    expect(forkedConversation([])).toBe("");
  });

  it("keeps the end of a very long conversation", () => {
    const text = forkedConversation([event("assistant_message", `${"x".repeat(60_000)}END`)]);
    expect(text.length).toBeLessThan(41_000);
    expect(text).toMatch(/^\[Earlier messages left out\][^]*END$/);
  });
});

describe("the history of a session that moved to Claude Code", () => {
  const own = (type: string, message: string) =>
    event(type, message, { forkedFromTaskId: undefined });

  it("holds everything said before, without the message being sent", () => {
    const events = [own("assistant_message", "Fixed"), own("user_message", "Now the tests")];
    expect(earlierConversation(events, "Fix it")).toBe("User: Fix it\n\nAssistant: Fixed");
  });

  it("keeps waiting messages out of replay even when an answer came in after them", () => {
    const events = [
      own("user_message", "Opening"),
      event("user_message", "Current", { deliveryStatus: "accepted" }),
      event("user_message", "Next", { deliveryStatus: "queued" }),
      event("user_message", "Later", { status: "started" }),
    ];
    expect(earlierConversation(events, "Opening")).toBe("User: Opening");
    expect(earlierConversation([...events, own("assistant_message", "Finished")])).toBe(
      "User: Opening\n\nUser: Current\n\nAssistant: Finished",
    );
  });

  it("continues only a conversation saved after the last move", () => {
    const saved = (id: string) =>
      ({ type: "log", timestamp: 1, payload: { claudeCodeSession: { id, cwd: "/w" } } }) as Any;
    const moved = { type: "log", timestamp: 1, payload: { enteredClaudeCode: true } } as Any;
    const old = "11111111-1111-4111-8111-111111111111";
    const current = "22222222-2222-4222-8222-222222222222";
    const find = (events: TaskEvent[]) => findSavedSession(eventsSinceEntry(events).events, "/w");
    expect(find([saved(old)])).toBe(old);
    expect(find([saved(old), moved])).toBeUndefined();
    expect(find([saved(old), moved, saved(current)])).toBe(current);
  });
});
