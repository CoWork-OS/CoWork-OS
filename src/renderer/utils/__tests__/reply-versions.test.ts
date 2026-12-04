import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import {
  buildReplyVersions,
  cleanRetryChange,
  describeRetryMessage,
  retryReplyMessage,
} from "../reply-versions";

let n = 0;
const ev = (type: string, payload: Record<string, unknown> = {}, id = `e${++n}`) =>
  ({ id, taskId: "t", timestamp: n, type, payload, schemaVersion: 2 }) as unknown as TaskEvent;

describe("retry messages", () => {
  it("says what changes, and describes it back", () => {
    for (const [choice, label] of [
      ["again", "Try again"],
      ["shorter", "Shorter"],
      ["longer", "More detailed"],
    ] as const) {
      const message = retryReplyMessage(choice);
      expect(message).toContain("replacing your previous reply");
      expect(describeRetryMessage(message)).toBe(label);
    }
    const custom = retryReplyMessage("custom", "  use Python\ninstead ");
    expect(custom).toContain("with this change: use Python instead.");
    expect(describeRetryMessage(custom)).toBe("use Python instead");
    expect(describeRetryMessage(retryReplyMessage("custom", "   "))).toBe("Try again");
  });

  it("keeps a typed change to one line of at most 500 characters", () => {
    const bell = String.fromCharCode(7);
    expect(cleanRetryChange(`a${bell}b`)).toBe("a b");
    expect(cleanRetryChange("x".repeat(900))).toHaveLength(500);
  });
});

describe("buildReplyVersions", () => {
  it("makes each retry's replies the next version of the reply it redid", () => {
    const versions = buildReplyVersions([
      ev("user_message", { message: "hi" }),
      ev("task_completed", { resultSummary: "v1" }, "r1"),
      ev("user_message", { message: "again", retryOfEventId: "r1" }, "u1"),
      ev("assistant_message", { message: "working…" }, "s1"),
      ev("task_completed", { resultSummary: "v2" }, "r2"),
      ev("user_message", { message: "again", retryOfEventId: "r2" }, "u2"),
      ev("assistant_message", { message: "x", internal: true }, "i1"),
      ev("assistant_message", { message: "v3" }, "r3"),
      ev("task_completed", { resultSummary: "" }, "c3"),
      ev("user_message", { message: "thanks" }, "u3"),
      ev("assistant_message", { message: "you're welcome" }, "r4"),
    ]);
    expect(versions.groups.get("r1")).toEqual([["r1"], ["s1", "r2"], ["r3"]]);
    expect(versions.groupOf.get("r2")).toEqual({ root: "r1", version: 1 });
    expect(versions.groupOf.get("r3")).toEqual({ root: "r1", version: 2 });
    expect(versions.groupOf.has("r4")).toBe(false);
    expect([...versions.retryMessages]).toEqual(["u1", "u2"]);
  });

  it("adds no version while the retry has no reply yet", () => {
    const versions = buildReplyVersions([
      ev("assistant_message", { message: "v1" }, "a1"),
      ev("user_message", { message: "again", retryOfEventId: "a1" }, "b1"),
    ]);
    expect(versions.groups.size).toBe(0);
    expect(versions.retryMessages.has("b1")).toBe(true);
  });
});
