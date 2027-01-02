import { describe, expect, it } from "vitest";
import { goesToSentMessage } from "../useShowSentMessage";

describe("goesToSentMessage", () => {
  it("goes to an accepted message", async () => {
    expect(await goesToSentMessage("task", Promise.resolve(true), false, () => "task")).toBe(true);
    expect(await goesToSentMessage("task", undefined, false, () => "task")).toBe(true);
  });

  it("keeps the place when the message wasn't sent or waits for the turn", async () => {
    expect(await goesToSentMessage("task", false, false, () => "task")).toBe(false);
    const failed = Promise.reject(new Error("offline"));
    expect(await goesToSentMessage("task", failed, false, () => "task")).toBe(false);
    expect(await goesToSentMessage("task", true, true, () => "task")).toBe(false);
    expect(await goesToSentMessage(undefined, true, false, () => undefined)).toBe(false);
  });

  it("leaves another session alone that was opened meanwhile", async () => {
    let open = "task";
    let accept!: (sent: boolean) => void;
    const sent = new Promise<boolean>((resolve) => (accept = resolve));
    const goes = goesToSentMessage("task", sent, false, () => open);
    open = "other";
    accept(true);
    expect(await goes).toBe(false);
  });
});
