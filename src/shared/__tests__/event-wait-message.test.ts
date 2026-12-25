import { describe, expect, it } from "vitest";
import { eventArrivedText, eventMissedText, isEventWaitMessage } from "../event-wait-message";

describe("the message that wakes a waiting task", () => {
  it("is told apart from what a person writes", () => {
    expect(isEventWaitMessage(`${eventArrivedText("gpu_job")}\n{}`)).toBe(true);
    expect(isEventWaitMessage(`${eventMissedText("file_change")} (report.csv).`)).toBe(true);
    expect(isEventWaitMessage("Has the event you were waiting for arrived?")).toBe(false);
  });
});
