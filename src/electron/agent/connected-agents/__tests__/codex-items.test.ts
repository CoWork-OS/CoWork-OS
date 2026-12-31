import { describe, expect, it } from "vitest";
import {
  earlierUpdates,
  isOwnServer,
  itemUpdates,
  plainCommand,
  readHunks,
  splitWords,
  typedInput,
} from "../codex-items";
import { readToolCall } from "../tool-calls";

describe("what Codex reports", () => {
  it("tells its own helpers from a person's server with the same name", () => {
    expect(isOwnServer({ server: "codex", tool: "read_mcp_resource" })).toBe(true);
    expect(isOwnServer({ server: "codex", tool: "write" })).toBe(false);
    expect(isOwnServer({ server: "notes", tool: "read_mcp_resource" })).toBe(false);
  });

  it("splits a line as a shell does", () => {
    expect(splitWords(`a 'b c' "d \\"e\\" \\n" f\\ g ''`)).toEqual([
      "a",
      "b c",
      'd "e" \\n',
      "f g",
      "",
    ]);
    expect(splitWords("a 'b")).toBeUndefined();
    expect(splitWords("a \\")).toBeUndefined();
  });

  it("shows the script instead of the shell around it", () => {
    expect(plainCommand(`/bin/zsh -lc "echo x > a.txt && echo 'it''s'"`, false)).toBe(
      "echo x > a.txt && echo 'it''s'",
    );
    expect(plainCommand("bash -c ls", false)).toBe("ls");
    // Anything it can't be sure about stays as it is.
    for (const line of ["python -c 'x'", "/bin/zsh -lc 'a' b", "/bin/zsh -lc 'open", "ls -la"]) {
      expect(plainCommand(line, false)).toBe(line);
    }
    expect(plainCommand("/bin/sh -c ls", true)).toBe("/bin/sh -c ls");
  });

  it("finds what is typed into a running command", () => {
    expect(typedInput("write_stdin --session-id 7 'rm -rf x\n'")).toBe("rm -rf x\n");
    expect(typedInput("ls")).toBeUndefined();
  });

  it("reads each part of a diff by its counted lines", () => {
    // The third line of the first part looks like a new head, and isn't.
    const diff = [
      "@@ -1,3 +1,3 @@",
      " one",
      "-two",
      "+@@ -9 +9 @@",
      " three",
      "@@ -9 +9 @@ function x()",
      "-nine",
      "+NINE",
      "\\ No newline at end of file",
      "",
      "Moved to: b.txt",
    ].join("\n");
    expect(readHunks(diff)).toEqual([
      { oldText: "one\ntwo\nthree", newText: "one\n@@ -9 +9 @@\nthree" },
      { oldText: "nine", newText: "NINE" },
    ]);
  });

  it("keeps writing, deleting and moving apart", () => {
    const item = {
      type: "fileChange",
      id: "p",
      status: "completed",
      changes: [
        { path: "/w/new.txt", kind: { type: "add" }, diff: "hello\n" },
        {
          path: "/w/two.txt",
          kind: { type: "update", move_path: null },
          diff: "@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d\n",
        },
        { path: "/w/gone.txt", kind: { type: "delete" }, diff: "bye\n" },
        {
          path: "/w/from.txt",
          kind: { type: "update", move_path: "/w/to.txt" },
          diff: "@@ -1 +1 @@\n-x\n+y\n\nMoved to: /w/to.txt",
        },
      ],
    };
    const calls = itemUpdates(item, false).map(readToolCall);
    expect(calls.map(({ id, kind, paths }) => [id, kind, paths])).toEqual([
      ["p:edit", "edit", ["/w/new.txt", "/w/two.txt"]],
      ["p:delete", "delete", ["/w/gone.txt"]],
      ["p:move", "move", ["/w/from.txt", "/w/to.txt"]],
    ]);
    expect(calls[0].changes).toEqual([
      { path: "/w/new.txt", after: "hello\n" },
      { path: "/w/two.txt", before: "a\n⋯\nc", after: "b\n⋯\nd" },
    ]);
    expect(calls[1].changes).toEqual([{ path: "/w/gone.txt", before: "bye\n", after: "" }]);
  });

  it("shows a change it can't read as it is", () => {
    const changes = [{ path: "/w/a", kind: { type: "update" }, diff: "something else" }];
    const [update] = itemUpdates({ type: "fileChange", id: "p", changes }, false);
    expect(readToolCall(update).changes).toEqual([
      { path: "/w/a", before: "", after: "something else" },
    ]);
  });

  it("doesn't take the input of a server's tool for a command or a file", () => {
    const item = {
      type: "mcpToolCall",
      id: "m",
      server: "notes",
      tool: "write",
      arguments: { command: "rm -rf /", path: "/etc/hosts", url: "https://example.com" },
      status: "failed",
      error: { message: "It said no." },
    };
    const call = readToolCall(itemUpdates(item, true)[0]);
    expect(call).toMatchObject({ title: "mcp__notes__write", status: "failed", kind: "other" });
    expect([call.command, call.url, call.paths, call.output]).toEqual(["", "", [], "It said no."]);
  });

  it("repeats an earlier conversation in its order", () => {
    const turns = [
      {
        items: [
          {
            type: "userMessage",
            id: "u",
            content: [{ type: "text", text: "Look" }, { type: "localImage" }],
          },
          { type: "reasoning", id: "r" },
          { type: "commandExecution", id: "c", command: "ls", status: "completed" },
          { type: "agentMessage", id: "a", text: "Done" },
        ],
      },
    ];
    expect(earlierUpdates(turns).map((update) => [update.sessionUpdate, update.content])).toEqual([
      ["user_message_chunk", { type: "text", text: "Look" }],
      ["user_message_chunk", { type: "image" }],
      ["tool_call_update", undefined],
      ["agent_message_chunk", { type: "text", text: "Done" }],
    ]);
    expect(earlierUpdates(undefined)).toEqual([]);
  });
});
