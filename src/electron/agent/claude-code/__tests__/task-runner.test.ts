import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import { forkedConversation } from "../task-runner";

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
