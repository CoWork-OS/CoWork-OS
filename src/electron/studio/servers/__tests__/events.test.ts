import { describe, expect, it } from "vitest";
import type { StudioTurnEvent } from "../../../../shared/studio";
import { ClaudeEvents } from "../claude-events";
import { CodexEvents } from "../codex-events";
import { classifyProblem } from "../problems";
import { commandSummary, type TurnReader } from "../turn-events";

const read = (reader: TurnReader, lines: unknown[]): StudioTurnEvent[] =>
  lines.flatMap((line) => reader.line(typeof line === "string" ? line : JSON.stringify(line)));

describe("Claude Code output", () => {
  const assistant = (content: unknown[], over = {}) => ({
    type: "assistant",
    parent_tool_use_id: null,
    message: { content },
    ...over,
  });

  it("shows steps with paths relative to the film", () => {
    const events = read(new ClaudeEvents(), [
      { type: "system", subtype: "init", session_id: "s1", cwd: "/home/me/cowork/f1" },
      assistant([
        { type: "thinking", thinking: "First the light." },
        {
          type: "tool_use",
          id: "1",
          name: "Edit",
          input: { file_path: "/home/me/cowork/f1/a.py" },
        },
        { type: "tool_use", id: "2", name: "mcp__blender__render", input: { scene: "s3" } },
      ]),
      {
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: "1",
              is_error: true,
              content: [
                { type: "text", text: "<tool_use_error>File has changed</tool_use_error>" },
              ],
            },
          ],
        },
      },
    ]);
    expect(events).toEqual([
      { type: "thinking", text: "First the light." },
      { type: "tool", id: "1", name: "Edit", summary: "a.py" },
      { type: "tool", id: "2", name: "blender: render", summary: "s3" },
      { type: "tool_done", id: "1", ok: false, summary: "File has changed" },
    ]);
  });

  it("joins text that arrives in pieces and shows it once", () => {
    const piece = (event: unknown) => ({ type: "stream_event", event });
    const start = piece({
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    });
    const delta = (text: string) =>
      piece({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
    const whole = new ClaudeEvents();
    expect(
      read(whole, [start, delta("Hel"), delta("lo"), assistant([{ type: "text", text: "Hello" }])]),
    ).toEqual([{ type: "text", text: "Hello" }]);
    expect(whole.flush()).toEqual([]);
    // The program ended in the middle of a sentence.
    const cut = new ClaudeEvents();
    read(cut, [start, delta("Half a"), delta(" word")]);
    expect(cut.flush()).toEqual([{ type: "text", text: "Half a word" }]);
  });

  it("reports a refused step once, though it is named twice", () => {
    const reader = new ClaudeEvents();
    const denied = { tool_use_id: "9", tool_name: "Bash", tool_input: { command: "blender -b" } };
    const events = read(reader, [
      { type: "system", subtype: "permission_denied", ...denied },
      { type: "result", subtype: "success", is_error: false, permission_denials: [denied] },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "notice",
      text: expect.stringContaining("Command blender -b"),
    });
    expect(reader.facts).toMatchObject({ finished: true, problem: undefined });
  });

  it("knows a limit and a missing sign-in, and forgets them when it goes on", () => {
    const reader = new ClaudeEvents();
    read(reader, [
      { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1767000000 } },
      assistant([{ type: "text", text: "You've hit your limit" }], { error: "rate_limit" }),
    ]);
    expect(reader.facts).toMatchObject({ problemKind: "limit", limitResetsAt: 1767000000000 });
    read(reader, [assistant([{ type: "text", text: "On it" }])]);
    expect(reader.facts.problem).toBeUndefined();
    read(reader, [assistant([], { error: "authentication_failed" })]);
    expect(reader.facts.problemKind).toBe("signed_out");
  });

  it("takes keys out of what is shown", () => {
    const events = read(new ClaudeEvents(), [
      assistant([{ type: "text", text: `key sk-ant-${"a1B2".repeat(10)}` }]),
    ]);
    expect(JSON.stringify(events)).not.toContain("a1B2a1B2");
  });
});

describe("Codex output", () => {
  it("shows commands, files, the plan and the answer", () => {
    const reader = new CodexEvents();
    const events = read(reader, [
      { type: "thread.started", thread_id: "t1" },
      { type: "turn.started" },
      {
        type: "item.started",
        item: { id: "1", type: "command_execution", command: `bash -lc "python3 a.py \\"x\\""` },
      },
      {
        type: "item.completed",
        item: {
          id: "1",
          type: "command_execution",
          aggregated_output: "a\nframe 12\n",
          exit_code: 0,
        },
      },
      {
        type: "item.completed",
        item: {
          id: "2",
          type: "file_change",
          status: "completed",
          changes: [{ path: "src/a.py", kind: "update" }],
        },
      },
      {
        type: "item.updated",
        item: {
          id: "3",
          type: "todo_list",
          items: [
            { text: "Light", completed: true },
            { text: "Fog", completed: false },
          ],
        },
      },
      { type: "item.updated", item: { id: "4", type: "agent_message", text: "Do" } },
      { type: "item.completed", item: { id: "4", type: "agent_message", text: "Done." } },
      { type: "item.completed", item: { id: "5", type: "something_new" } },
      { type: "turn.completed", usage: { input_tokens: 100, output_tokens: 5 } },
    ]);
    expect(events).toEqual([
      { type: "tool", id: "1", name: "Command", summary: 'python3 a.py "x"' },
      { type: "tool_done", id: "1", ok: true, summary: "frame 12" },
      { type: "tool", id: "2", name: "Edit", summary: "src/a.py" },
      { type: "tool_done", id: "2", ok: true },
      { type: "tool", id: "3-1-2", name: "Plan", summary: "1 of 2 done: Fog" },
      { type: "tool_done", id: "3-1-2", ok: true },
      { type: "text", text: "Done." },
    ]);
    expect(reader.facts).toMatchObject({
      sessionId: "t1",
      finished: true,
      usage: { inputTokens: 100, outputTokens: 5, turns: 1 },
    });
  });

  const missingHost = {
    type: "item.completed",
    item: {
      id: "host",
      type: "error",
      message:
        "Code Mode is unavailable because failed to spawn code-mode host /opt/codex-code-mode-host: host executable was not found. Code mode will fail closed.",
    },
  };
  const complete = { type: "turn.completed", usage: { output_tokens: 12 } };
  const command = {
    type: "item.completed",
    item: { id: "cmd", type: "command_execution", command: "studio status" },
  };

  it("keeps a missing code-mode host visible across a restart and an otherwise successful reply", () => {
    const resumed = new CodexEvents();
    resumed.restore(read(new CodexEvents(), [missingHost]));
    read(resumed, [
      { type: "turn.started" },
      { type: "item.completed", item: { id: "a", type: "agent_message", text: "Cannot run." } },
      complete,
    ]);
    expect(resumed.facts.problem).toContain("codex-code-mode-host");
    expect(resumed.facts.usage?.outputTokens).toBe(12);
  });

  it("distinguishes a failed command from recovery and keeps the original turn failure", () => {
    const reader = new CodexEvents();
    read(reader, [
      missingHost,
      { ...command, item: { ...command.item, exit_code: 127 } },
      complete,
    ]);
    expect(reader.facts.problem).toContain("codex-code-mode-host");
    read(reader, [{ type: "turn.started" }, complete]);
    expect(reader.facts.problem).toBeUndefined();
    read(reader, [missingHost, { type: "turn.failed", error: { message: "Limit reached" } }]);
    expect(reader.facts.problem).toBe("Limit reached");
  });

  it("does not flag a working shell or ordinary text that mentions the missing host", () => {
    for (const lines of [
      [missingHost, command],
      [
        {
          ...missingHost,
          item: { id: "a", type: "agent_message", text: missingHost.item.message },
        },
      ],
    ]) {
      const resumed = new CodexEvents();
      resumed.restore(read(new CodexEvents(), lines));
      read(resumed, [complete]);
      expect(resumed.facts.problem).toBeUndefined();
    }
  });

  it("does not take a lost connection it recovers from for a failure", () => {
    const reader = new CodexEvents();
    const events = read(reader, [
      { type: "error", message: "Reconnecting... 1/5" },
      { type: "error", message: "Reconnecting... 2/5" },
      { type: "turn.completed", usage: {} },
    ]);
    expect(events).toEqual([{ type: "notice", text: "Reconnecting... 1/5" }]);
    expect(reader.facts.problem).toBeUndefined();
  });

  it("restores a command and plan on resume and still shows steps first seen at completion", () => {
    const item = { id: "one", type: "command_execution", command: "render" };
    const plan = {
      type: "item.updated",
      item: { id: "list", type: "todo_list", items: [{ text: "Lighting", completed: false }] },
    };
    const resumed = new CodexEvents();
    resumed.restore(read(new CodexEvents(), [{ type: "item.started", item }, plan]));
    expect(
      read(resumed, [
        plan,
        { type: "item.updated", item },
        { type: "item.completed", item },
        { type: "item.completed", item: { ...item, id: "two" } },
      ]),
    ).toEqual([
      { type: "tool_done", id: "one", ok: true },
      { type: "tool", id: "two", name: "Command", summary: "render" },
      { type: "tool_done", id: "two", ok: true },
    ]);
  });
});

describe("problems", () => {
  it.each([
    ["Your access token could not be refreshed. Please sign in again.", "signed_out"],
    ["unexpected status 401 Unauthorized", "signed_out"],
    ["You've hit your usage limit. Try again at 3:14 PM.", "limit"],
    ["Claude AI usage limit reached", "limit"],
    ["You've hit your weekly limit · resets Mon", "limit"],
    ["No conversation found with session ID: abc", "session_gone"],
    ["The file limit.py was not found", "other"],
  ])("%s", (text, kind) => {
    expect(classifyProblem(text)).toBe(kind);
  });

  it("shows a command as a person would type it", () => {
    expect(commandSummary(`/bin/bash -lc 'echo '\\''hi'\\'' && ls'`)).toBe("echo 'hi' && ls");
    expect(commandSummary("python3 - <<'END'\nprint(1)\nEND")).toBe("python3 - <<'END'");
  });
});
