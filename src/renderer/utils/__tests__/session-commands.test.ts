import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getSessionCommands,
  publishSessionCommands,
  runSessionCommand,
  subscribeSessionCommands,
} from "../session-commands";

afterEach(() => publishSessionCommands([]));

describe("session commands", () => {
  it("tells subscribers when the session's actions change and runs them by id", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSessionCommands(listener);
    const rename = vi.fn();
    const commands = [{ id: "session-rename", title: "Rename task", run: rename }];
    publishSessionCommands(commands);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getSessionCommands()).toBe(commands);

    publishSessionCommands(commands);
    expect(listener).toHaveBeenCalledTimes(1);

    expect(runSessionCommand("session-rename")).toBe(true);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(runSessionCommand("session-archive")).toBe(false);

    unsubscribe();
    publishSessionCommands([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
