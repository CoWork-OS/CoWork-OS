import { describe, expect, it } from "vitest";
import {
  collectStrandedCommandOutputs,
  commandFailed,
  commandStepLabel,
  foldStepRuns,
  type StepRunPart,
} from "../step-run-fold";
import type { CommandOutputSession } from "../../../utils/task-event-derived";
import type { TaskFeedRow } from "../task-feed-logic";

const row = (key: string) => ({ kind: "command-outputs", key }) as unknown as TaskFeedRow;
const step = (label: string, more: Partial<StepRunPart> = {}): StepRunPart => ({
  lines: 1,
  steps: 1,
  label,
  isRunning: false,
  ...more,
});
/** Rows named "text…" are messages; the others are steps. */
const fold = (
  keys: string[],
  options: {
    parts?: Record<string, StepRunPart>;
    open?: string[];
    revealRowKey?: string;
    isWorking?: boolean;
  } = {},
) =>
  foldStepRuns(keys.map(row), {
    describe: ({ key }) => {
      if (key.startsWith("text")) return null;
      return key.startsWith("status") ? "status" : (options.parts?.[key] ?? step(key));
    },
    isExpanded: (id, opensByDefault) => options.open?.includes(id) ?? opensByDefault,
    revealRowKey: options.revealRowKey,
    isWorking: options.isWorking,
  });
const keys = (rows: TaskFeedRow[]) => rows.map(({ key }) => key);

describe("foldStepRuns", () => {
  it("shows only the newest step of each stretch between two messages", () => {
    const rows = fold(["text1", "a", "b", "c", "text2", "d", "e"], {
      parts: { e: step("Running e", { isRunning: true }) },
    });
    expect(keys(rows)).toEqual(["text1", "step-run:a", "text2", "step-run:d"]);
    expect(rows[1]).toMatchObject({ run: { label: "c", steps: 3, isRunning: false } });
    expect(rows[3]).toMatchObject({ run: { label: "Running e", steps: 2, isRunning: true } });
  });

  it("sums a run up once a message follows it, and names the newest step until then", () => {
    const command = (label: string) => step(label, { actions: [{ kind: "command" }] });
    const parts = {
      a: command("Ran ls"),
      b: command("Ran make"),
      c: command("c"),
      d: command("d"),
    };
    const rows = fold(["a", "b", "text", "c", "d"], { parts, isWorking: true });
    expect(rows[0]).toMatchObject({ run: { label: "Ran 2 commands", namesNewest: false } });
    expect(rows[2]).toMatchObject({ run: { label: "d", steps: 2, namesNewest: true } });
    const [over] = fold(["c", "d"], { parts });
    expect(over).toMatchObject({ run: { label: "Ran 2 commands", icon: "command" } });
  });

  it("lists every step below the line once it is open, and keeps its name as it grows", () => {
    const open = ["step-run:a"];
    expect(keys(fold(["a", "b"], { open }))).toEqual(["step-run:a", "a", "b"]);
    expect(keys(fold(["a", "b", "c"], { open }))).toEqual(["step-run:a", "a", "b", "c"]);
  });

  it("leaves a single step alone, but folds one row that lists several commands", () => {
    expect(keys(fold(["text1", "a", "text2"]))).toEqual(["text1", "a", "text2"]);
    const parts = { a: step("Ran ls", { lines: 6, steps: 6 }) };
    expect(fold(["a"], { parts })[0]).toMatchObject({ run: { label: "Ran ls", steps: 6 } });
  });

  it("is neither named, counted nor split by a row that draws nothing", () => {
    const nothing = step("", { lines: 0, steps: 0 });
    const rows = fold(["quiet", "a", "quiet2", "b", "quiet3"], {
      parts: { quiet: nothing, quiet2: nothing, quiet3: nothing },
    });
    expect(keys(rows)).toEqual(["step-run:a"]);
    expect(rows[0]).toMatchObject({ run: { label: "b", steps: 2 } });
  });

  it("keeps a status line below the run instead of cutting the run in two", () => {
    expect(keys(fold(["a", "b", "status", "c"]))).toEqual(["step-run:a", "status"]);
    expect(keys(fold(["a", "status", "text"]))).toEqual(["a", "status", "text"]);
  });

  it("starts open when the person has a step in it open, until they close it", () => {
    const parts = { a: step("a", { isOpen: true }) };
    expect(keys(fold(["a", "b"], { parts }))).toEqual(["step-run:a", "a", "b"]);
    expect(keys(fold(["a", "b"], { parts, open: [] }))).toEqual(["step-run:a"]);
  });

  it("opens for a search match inside it", () => {
    expect(keys(fold(["a", "b"], { revealRowKey: "a" }))).toEqual(["step-run:a", "a", "b"]);
  });
});

it("names a command by its first line", () => {
  expect(commandStepLabel({ command: "cat > a <<EOF\nx\nEOF", isRunning: true })).toBe(
    "Running cat > a <<EOF",
  );
  expect(commandStepLabel({ command: " git status ", isRunning: false })).toBe("Ran git status");
});

it("names a command by what the agent said it is for", () => {
  const command = { command: "ls", description: "List the files", isRunning: false };
  expect(commandStepLabel(command)).toBe("List the files");
  expect(commandStepLabel({ ...command, stopped: true })).toBe("Stopped: List the files");
});

it("says that a command failed, but not when exit code 1 is its answer", () => {
  const ended = (command: string, exitCode: number, more = {}) =>
    commandStepLabel({ command, isRunning: false, exitCode, ...more });
  expect(ended("npm test", 1)).toBe("Failed: npm test");
  expect(ended("npm test", 1, { description: "Run the tests" })).toBe("Failed: Run the tests");
  expect(ended("npm test", 0)).toBe("Ran npm test");
  expect(ended("npm test", 130, { stopped: true })).toBe("Stopped npm test");
  expect(commandStepLabel({ command: "npm test", isRunning: true, exitCode: null })).toBe(
    "Running npm test",
  );
  for (const command of [
    "grep -rn 'a | b' src",
    "cd /w && git diff --quiet",
    "cat a.txt | rg todo",
    "test -f a.txt",
  ])
    expect(commandFailed({ command, isRunning: false, exitCode: 1 }), command).toBe(false);
  expect(commandFailed({ command: "grep a missing.txt", isRunning: false, exitCode: 2 })).toBe(
    true,
  );
  expect(commandFailed({ command: "grep a b && npm test", isRunning: false, exitCode: 1 })).toBe(
    true,
  );
});

it("puts a command whose event draws no row above the row that follows it", () => {
  const session = (id: string) => ({ id }) as CommandOutputSession;
  const sessions = new Map([
    [3, [session("first"), session("second")]],
    [4, [session("own row")]],
    [6, [session("last")]],
  ]);
  expect(collectStrandedCommandOutputs([3, 4, 5, 6], [4, 5], sessions)).toEqual([
    [session("first"), session("second")],
    [],
    [session("last")],
  ]);
  expect(collectStrandedCommandOutputs([4, 5], [4, 5], sessions)).toEqual([]);
});
