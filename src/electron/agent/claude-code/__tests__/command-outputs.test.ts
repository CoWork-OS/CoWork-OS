import { describe, expect, it, vi } from "vitest";
import { CommandOutputs } from "../command-outputs";

describe("the output of Claude Code's commands", () => {
  const setup = () => {
    const emit = vi.fn();
    const shown = () =>
      emit.mock.calls.map(([event]) => [event.command, event.type, event.exitCode ?? null]);
    return { commands: new CommandOutputs(emit), shown, emit };
  };

  it("keeps every command with its own output", () => {
    const { commands, shown, emit } = setup();
    commands.start("1", "ls", "/w");
    commands.finish("1", "a.txt", true);
    commands.start("2", "make", "/w");
    commands.finish("2", "Exit code 2\nno rule", false);
    expect(shown()).toEqual([
      ["ls", "start", null],
      ["ls", "stdout", null],
      ["ls", "end", 0],
      ["make", "start", null],
      ["make", "stderr", null],
      ["make", "end", 2],
    ]);
    expect(emit.mock.calls[0][0].output).toBe("$ ls\n");
  });

  it("does not mix commands that run side by side", () => {
    const { commands, shown } = setup();
    commands.start("1", "slow", "/w");
    commands.start("2", "quick", "/w");
    commands.finish("2", "quick done", true);
    expect(shown()).toEqual([["slow", "start", null]]);
    commands.finish("1", "", true);
    expect(shown().slice(1)).toEqual([
      ["slow", "end", 0],
      ["quick", "start", null],
      ["quick", "stdout", null],
      ["quick", "end", 0],
    ]);
  });

  it("ends a running command with the turn, and says nothing about a refused one", () => {
    const { commands, shown } = setup();
    commands.finish("refused", "Denied", false);
    expect(shown()).toEqual([]);
    commands.start("1", "sleep 9", "/w");
    commands.stop();
    commands.stop();
    expect(shown()).toEqual([
      ["sleep 9", "start", null],
      ["sleep 9", "end", null],
    ]);
  });
});
