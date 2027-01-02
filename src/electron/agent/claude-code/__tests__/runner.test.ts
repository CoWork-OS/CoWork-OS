import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { FIRST_TURN_KEY } from "../../../../shared/turn-changes";
import { RevisionSnapshotStore } from "../../../annotations/revision-snapshots";
import {
  setActiveTurnChangeJournal,
  TurnChangeJournal,
} from "../../../turn-changes/turn-change-journal";
import { STUDIO_TOOL_NAMES, STUDIO_TOOLS } from "../../../studio/tools";
import { SHARED_TOOL_NAMES, sharedTools } from "../../shared-tools/definitions";
import {
  buildAutoModeSettings,
  buildClaudeArgs,
  ClaudeCodeRunner,
  findUnsafeStart,
} from "../runner";

const SESSION = "11111111-2222-4333-8444-555555555555";
const FAKE = path.join(__dirname, "fake-claude.mjs");
const say = (text: string) => ({
  print: { type: "assistant", message: { content: [{ type: "text", text }] } },
});
const done = (more = {}) => ({
  print: { type: "result", subtype: "success", is_error: false, result: "All done", ...more },
});

describe("the arguments Claude Code is started with", () => {
  it("keeps every safety flag", () => {
    const args = buildClaudeArgs({ mcpConfigPath: "/tmp/mcp.json", resume: SESSION });
    const settings = args.indexOf("--settings") + 1;
    expect(args.filter((_arg, index) => index !== settings)).toMatchInlineSnapshot(`
      [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--replay-user-messages",
        "--permission-mode",
        "manual",
        "--setting-sources",
        "user",
        "--strict-mcp-config",
        "--mcp-config",
        "/tmp/mcp.json",
        "--permission-prompt-tool",
        "mcp__cowork__approve",
        "--append-system-prompt",
        "The person reads this conversation in the CoWork OS desktop app, not in a terminal. Files you make in the working folder are listed under your answer and open from there with a click; a video that your answer names by its file name, or a picture you just made, is shown right there. So name the result and don't give commands to copy, open or play it, unless they ask for one. If the working folder is a temporary one, say so in one short sentence and offer to copy the result to a folder they choose.",
        "--disable-slash-commands",
        "--no-chrome",
        "--tools",
        "AskUserQuestion,Bash,Edit,Glob,Grep,NotebookEdit,Read,WebFetch,WebSearch,Write",
        "--settings",
        "--resume",
        "11111111-2222-4333-8444-555555555555",
      ]
    `);
    const parsed = JSON.parse(args[settings]);
    expect(parsed).toMatchObject({
      disableAllHooks: true,
      sandbox: { autoAllowBashIfSandboxed: false },
      showThinkingSummaries: true,
      permissions: {
        ask: [
          "Bash",
          "Edit",
          "Glob",
          "Grep",
          "NotebookEdit",
          "Read",
          "WebFetch",
          "WebSearch",
          "Write",
        ],
        disableBypassPermissionsMode: "disable",
      },
    });
    expect(parsed.permissions.allow).toBeUndefined();
    expect(parsed.permissions.deny).toContain("Read(~/.ssh/**)");
    expect(args).not.toContain("--dangerously-skip-permissions");
  });

  it("passes on only a known model and effort", () => {
    const args = (options: object) =>
      buildClaudeArgs({ mcpConfigPath: "/tmp/mcp.json", options }).slice(-4);
    expect(args({ model: "opus", effort: "xhigh" })).toEqual([
      "--model",
      "claude-opus-5-6",
      "--effort",
      "xhigh",
    ]);
    const cloud = buildClaudeArgs({
      mcpConfigPath: "/tmp/mcp.json",
      options: { model: "opus" },
      cloud: true,
    });
    expect(cloud.slice(-2)).toEqual(["--model", "opus"]);
    const unknown = args({ model: "--dangerously-skip-permissions", effort: "all" }).join(" ");
    expect(unknown).not.toMatch(/--model|--effort|--dangerously/);
  });

  it("offers a second opinion nothing but reading, and refuses a start with more", () => {
    const args = buildClaudeArgs({ mcpConfigPath: "/tmp/mcp.json", review: true });
    expect(args[args.indexOf("--tools") + 1]).toBe("Glob,Grep,Read");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("manual");
    const start = (tools: string[]) =>
      findUnsafeStart(
        {
          session_id: SESSION,
          claude_code_version: "2.1.358",
          permissionMode: "default",
          mcp_servers: [{ name: "cowork", status: "connected" }],
          tools,
        },
        false,
        true,
      );
    expect(start(["Glob", "Grep", "Read"])).toBeNull();
    expect(start(["Read", "Bash"])).toBe("unexpected tools are available");
  });

  it("plans in its own plan mode, without a tool that changes something", () => {
    const args = buildClaudeArgs({
      mcpConfigPath: "/tmp/mcp.json",
      planning: true,
      studio: new Set(["mcp__cowork__use_connector"]),
    });
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("plan");
    expect(args[args.indexOf("--tools") + 1]).toBe(
      "AskUserQuestion,Glob,Grep,Read,WebFetch,WebSearch",
    );
    expect(args).not.toContain("--allowedTools");
    expect(args[args.indexOf("--append-system-prompt") + 1]).toContain("don't keep a plan file");
    const start = (more: object, planning = true) =>
      findUnsafeStart(
        {
          session_id: SESSION,
          claude_code_version: "2.1.358",
          permissionMode: "plan",
          mcp_servers: [{ name: "cowork", status: "connected" }],
          tools: ["Read", "WebFetch"],
          ...more,
        },
        false,
        false,
        false,
        planning,
      );
    expect(start({})).toBeNull();
    expect(start({ permissionMode: "default" })).toBe("the permission mode is different");
    expect(start({ tools: ["Read", "Write"] })).toBe("unexpected tools are available");
    expect(start({}, false)).toBe("the permission mode is different");
  });

  it("recognizes a start without the checks in place", () => {
    const good = {
      session_id: SESSION,
      claude_code_version: "2.1.358",
      permissionMode: "default",
      mcp_servers: [{ name: "cowork", status: "connected" }],
      tools: ["Read"],
    };
    expect(findUnsafeStart(good)).toBeNull();
    for (const change of [
      { mcp_servers: [] },
      { mcp_servers: [{ name: "cowork", status: "failed" }] },
      { mcp_servers: [...good.mcp_servers, { name: "other", status: "connected" }] },
      { permissionMode: "bypassPermissions" },
      { permissionMode: "acceptEdits" },
      { permissionMode: undefined },
      { tools: ["Read", "Agent"] },
      { tools: undefined },
      { claude_code_version: "2.0.0" },
      { session_id: "x" },
    ]) {
      expect(findUnsafeStart({ ...good, ...change })).toEqual(expect.any(String));
    }
  });
});

describe.skipIf(process.platform === "win32")("running Claude Code", () => {
  let base: string;
  let root: string;
  let log: string;
  let env: NodeJS.ProcessEnv;
  let events: Array<{ type: string; payload: Record<string, unknown> }>;
  let ask: ReturnType<typeof vi.fn>;
  let saved: string | undefined;
  let observe: ReturnType<typeof vi.fn>;
  let getAccess: ReturnType<typeof vi.fn>;

  const starts = () =>
    fs
      .readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  const steps = (...list: unknown[]) => {
    env.FAKE_STEPS = JSON.stringify(list);
  };
  const create = (more: Partial<ConstructorParameters<typeof ClaudeCodeRunner>[0]> = {}) => {
    const runner = new ClaudeCodeRunner({
      taskId: "t1",
      getWorkspace: () =>
        ({
          id: "ws",
          path: root,
          permissions: {
            read: true,
            write: true,
            shell: true,
            network: true,
            unrestrictedFileAccess: true,
            accessSandboxMode: "danger-full-access",
          },
        }) as Workspace,
      getAccess: getAccess as never,
      delegated: false,
      emitEvent: (type, payload) => events.push({ type, payload }),
      ask: ask as never,
      askQuestions: async () => null,
      loadSessionId: () => saved,
      saveSessionId: (id) => {
        saved = id;
      },
      originalPrompt: () => "First message",
      limits: {
        observe,
        refresh: vi.fn(async () => ({ state: "unchecked", windows: [] })),
      } as never,
      env,
      ...more,
    });
    runner.admitTurn();
    return runner;
  };

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-runner-")));
    root = path.join(base, "workspace");
    const bin = path.join(base, "bin");
    fs.mkdirSync(root);
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, "claude"),
      `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`,
      { mode: 0o755 },
    );
    log = path.join(base, "log.jsonl");
    env = { PATH: `${bin}:/usr/bin:/bin`, FAKE_LOG: log, COWORK_SECRET: "x", CLAUDECODE: "1" };
    events = [];
    ask = vi.fn().mockResolvedValue(true);
    observe = vi.fn(() => null);
    getAccess = vi.fn(() => "ask");
    saved = undefined;
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("holds a second opinion to reading in the folder, also with full access", async () => {
    fs.writeFileSync(path.join(root, "a.ts"), "one");
    getAccess.mockReturnValue("full");
    const request = (tool_name: string, input: object) => ({
      approve: { tool_use_id: tool_name, tool_name, input },
    });
    steps(
      { init: { tools: ["Glob", "Grep", "Read"] } },
      request("Read", { file_path: path.join(root, "a.ts") }),
      request("Write", { file_path: path.join(root, "b.ts"), content: "x" }),
      request("Bash", { command: "ls" }),
      request("Read", { file_path: path.join(base, "log.jsonl") }),
      done(),
    );
    // A file that the reviewed session makes meanwhile is not the reviewer's.
    fs.writeFileSync(path.join(root, "made.png"), "x");
    const result = await create({ review: true }).prompt("Check this");
    expect(result.changedPaths ?? []).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
    const [{ args }] = starts();
    expect(args[args.indexOf("--tools") + 1]).toBe("Glob,Grep,Read");
    // Every refusal is in the timeline as a failed step; only the read in the folder went on.
    const failed = events.filter(
      ({ type, payload }) => type === "tool_result" && payload.success === false,
    );
    expect(failed.map(({ payload }) => payload.tool)).toEqual([
      "write_file",
      "run_command",
      "read_file",
    ]);
  });

  it("changes nothing in a turn that only plans, and does the work in the next one", async () => {
    const tools = ["Glob", "Grep", "Read", "WebFetch"];
    const request = (tool_name: string, input: object) => ({
      approve: { tool_use_id: tool_name, tool_name, input },
    });
    const write = request("Write", { file_path: path.join(root, "b.ts"), content: "x" });
    const getShared = vi.fn(async () => null);
    let planning = true;
    getAccess.mockReturnValue("auto");
    fs.writeFileSync(path.join(root, "AGENTS.md"), "Use tabs.");
    steps(
      { init: { permissionMode: "plan", tools } },
      request("WebFetch", { url: "https://example.com", prompt: "x" }),
      write,
      request("Bash", { command: "ls" }),
      done(),
    );
    const runner = create({ isPlanning: () => planning, getShared });
    await runner.prompt("Plan it");
    // What it may look at is asked, also where it usually decides itself.
    expect(ask.mock.calls.map(([question]) => question.type)).toEqual(["network_access"]);
    const failed = () =>
      events
        .filter(({ type, payload }) => type === "tool_result" && payload.success === false)
        .map(({ payload }) => payload.tool);
    expect(failed()).toEqual(["write_file", "run_command"]);
    expect(getShared).not.toHaveBeenCalled();

    planning = false;
    getAccess.mockReturnValue("full");
    steps({ init: {} }, write, done());
    runner.admitTurn();
    await runner.prompt("Go ahead");
    expect(failed()).toHaveLength(2);
    expect(getShared).toHaveBeenCalledOnce();
    const [first, second] = starts();
    const modeOf = ({ args }: { args: string[] }) => args[args.indexOf("--permission-mode") + 1];
    expect([modeOf(first), modeOf(second)]).toEqual(["plan", "manual"]);
    expect(first.promptText).toContain("put the whole plan in your reply");
    expect(second.promptText).not.toContain("put the whole plan in your reply");
    expect(second.args).toContain("--resume");
  });

  it("gives Claude Code the project's instructions in a private file, and says so once", async () => {
    fs.writeFileSync(path.join(root, "AGENTS.md"), "Use tabs.");
    fs.writeFileSync(path.join(root, "CLAUDE.md"), "Run the tests.");
    const said = () =>
      events.filter(({ payload }) => String(payload.message).startsWith("Claude Code follows"));
    steps({ init: {} }, say("Working"), done());
    const runner = create();
    await runner.prompt("Fix it");
    expect(said().map(({ payload }) => payload.message)).toEqual([
      "Claude Code follows this project's AGENTS.md and CLAUDE.md.",
    ]);
    const read = () =>
      events
        .filter(({ type, payload }) => type === "tool_call" && payload.tool === "read_file")
        .map(({ payload }) => (payload.input as { path: string }).path);
    const both = [path.join(root, "AGENTS.md"), path.join(root, "CLAUDE.md")];
    expect(read()).toEqual(both);
    runner.admitTurn();
    await runner.prompt("And this");
    expect(said()).toHaveLength(1);
    expect(read()).toEqual(both);
    steps({ init: { tools: ["Glob", "Grep", "Read"] } }, say("Fine"), done());
    await create({ review: true }).prompt("Check this");
    const [first, second, review] = starts();
    for (const start of [first, second]) {
      expect(start.promptText).toContain("not in a terminal");
      expect(start.promptText).toContain("Use tabs.");
      expect(start.promptText).toContain("Run the tests.");
      expect(start.promptMode).toBe(0o600);
      expect(start.args.join(" ")).not.toContain("Use tabs.");
      expect(start.args).not.toContain("--append-system-prompt");
      expect(start.args[start.args.indexOf("--setting-sources") + 1]).toBe("user");
      expect(fs.existsSync(start.promptFile)).toBe(false);
    }
    expect(review.promptText).toBeUndefined();
    expect(review.args.join(" ")).not.toContain("append-system-prompt");
  });

  it("sends the prompt on stdin, reports the reply and cleans up", async () => {
    steps({ init: {} }, say("Working"), done());
    const prompt = `Fix it; $(touch ${base}/pwned) \`id\``;
    const image = { type: "image", data: "AAAA", mimeType: "image/png" } as const;
    const result = await create().prompt(prompt, [image]);
    expect(result).toMatchObject({
      assistantText: "All done",
      stopReason: "end_turn",
      sessionId: SESSION,
    });
    const [start] = starts();
    expect(start.stdin.message.content).toEqual([
      { type: "text", text: prompt },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
    ]);
    expect(start.args.join(" ")).not.toContain("Fix it");
    expect(start.cwd).toBe(root);
    expect(start.configMode).toBe(0o600);
    expect(start.timeout).toBeGreaterThan(60 * 60 * 1000);
    expect(start.env).not.toEqual(expect.arrayContaining(["COWORK_SECRET"]));
    expect(start.env).not.toEqual(expect.arrayContaining(["CLAUDECODE"]));
    expect(fs.existsSync(path.dirname(start.configPath))).toBe(false);
    expect(fs.existsSync(path.join(base, "pwned"))).toBe(false);
    expect(saved).toBe(SESSION);
    expect(events).toContainEqual({ type: "assistant_message", payload: { message: "Working" } });
  });

  it("runs one prompt for one admission", async () => {
    steps({ init: {} }, done());
    const runner = create();
    await runner.prompt("One");
    await expect(runner.prompt("Two")).rejects.toThrow("you send yourself");
    expect(starts()).toHaveLength(1);
  });

  it("reads the chosen model and effort again for every turn", async () => {
    steps({ init: {} }, done());
    env.FAKE_RESUME_STEPS = JSON.stringify([{ init: {} }, done()]);
    let options: object = {};
    const runner = create({ getOptions: () => options });
    await runner.prompt("One");
    options = { model: "sonnet", effort: "low" };
    runner.admitTurn();
    await runner.prompt("Two");
    expect(starts()[0].args).not.toContain("--model");
    expect(starts()[1].args.join(" ")).toContain("--model claude-sonnet-5-6 --effort low --resume");
  });

  it("does not start when the person stopped it before it began", async () => {
    steps({ init: {} }, done());
    const runner = create();
    await runner.cancel();
    expect(await runner.prompt("One")).toMatchObject({ stopReason: "cancelled" });
    expect(fs.existsSync(log)).toBe(false);
    await expect(runner.prompt("One")).rejects.toThrow("you send yourself");
    runner.admitTurn();
    expect((await runner.prompt("Two")).assistantText).toBe("All done");
  });

  it("shows what it is writing, but not before the checks are in place", async () => {
    const stream = (event: object) => ({ print: { type: "stream_event", event } });
    const block = { type: "content_block_start", content_block: { type: "text", text: "Early" } };
    steps(
      stream(block),
      { init: {} },
      stream({ ...block, content_block: { type: "text", text: "Half an ans" } }),
      { wait: 300 },
      done(),
    );
    await create().prompt("One");
    const shown = events.filter((event) => event.type === "llm_streaming");
    expect(shown.map((event) => event.payload.text)).toEqual(["Half an ans"]);
  });

  it("does not say it is thinking while a command runs", async () => {
    const content = [{ type: "tool_use", id: "a", name: "Bash", input: { command: "sleep 9" } }];
    steps(
      { init: {} },
      { print: { type: "assistant", message: { content } } },
      // The program ends the message only after it has sent the call.
      { print: { type: "stream_event", event: { type: "content_block_stop", index: 0 } } },
      { print: { type: "stream_event", event: { type: "message_stop" } } },
      { wait: 2_600 },
      {
        print: {
          type: "user",
          message: { content: [{ type: "tool_result", tool_use_id: "a", content: "ok" }] },
        },
      },
      done(),
    );
    await create().prompt("One");
    const types = events.map((event) => event.type);
    const during = types.slice(types.indexOf("tool_call"), types.indexOf("tool_result"));
    expect(during).not.toContain("llm_streaming");
  });

  it("keeps secrets in a tool's output out of the task's history", async () => {
    const key = `sk-ant-api03-${"a1B2".repeat(20)}`;
    const result = (id: string, content: string) => ({
      print: {
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
      },
    });
    const call = (id: string, name: string, input: unknown) => ({
      print: { type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } },
    });
    steps(
      { init: {} },
      call("a", "Bash", { command: "printenv" }),
      result("a", `ANTHROPIC_API_KEY=${key}`),
      call("b", "Read", { file_path: "notes.txt" }),
      // Lies across the point where long output is cut.
      result("b", `${"x ".repeat(9_990)}${key}`),
      done(),
    );
    await create().prompt("Go");
    const kept = events.filter(({ type }) => ["command_output", "tool_result"].includes(type));
    expect(kept).toHaveLength(5);
    expect(JSON.stringify(kept)).not.toContain("sk-ant-api03");
    expect(kept[1].payload.type).toBe("stdout");
    expect(JSON.stringify(kept[1])).toContain("REDACTED");
  });

  it("keeps with a result which file, page or words it was for", async () => {
    const key = `sk-ant-api03-${"a1B2".repeat(20)}`;
    const step = (id: string, name: string, input: unknown) => [
      {
        print: { type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } },
      },
      {
        print: {
          type: "user",
          message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
        },
      },
    ];
    steps(
      { init: {} },
      ...step("a", "Read", { file_path: "notes.txt" }),
      ...step("b", "WebFetch", { url: `https://example.com/a?key=${key}`, prompt: "Read it" }),
      ...step("c", "WebSearch", { query: "launch dates" }),
      done(),
    );
    await create().prompt("Go");
    const results = events.filter(({ type }) => type === "tool_result");
    expect(results.map(({ payload }) => payload.result)).toMatchObject([
      { output: "ok", path: expect.stringContaining("notes.txt") },
      { url: expect.stringContaining("https://example.com/a") },
      { query: "launch dates" },
    ]);
    expect(JSON.stringify(results)).not.toContain("sk-ant-api03");
  });

  it("shows the picture it looked at, as it was then", async () => {
    const input = { file_path: "still.png" };
    const source = { type: "base64", media_type: "image/png", data: "eA==" };
    const user = (content: unknown) => ({
      print: {
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: "a", content }] },
      },
    });
    steps(
      { init: {} },
      {
        print: {
          type: "assistant",
          message: { content: [{ type: "tool_use", id: "a", name: "Read", input }] },
        },
      },
      user([{ type: "image", source }]),
      done(),
    );
    await create().prompt("One");
    expect(events.find((event) => event.type === "tool_result")?.payload).toMatchObject({
      picturePath: expect.stringMatching(/^\.cowork\/tmp\/seen-pictures\/still-\w+\.png$/),
      pictureSource: "still.png",
    });
  });

  describe("a message added during the turn", () => {
    const added = () =>
      fs
        .readFileSync(`${log}.added`, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).message.content[0].text);
    /** Adds the message once the program said "Working". */
    const run = async (onRead: (read: boolean) => void) => {
      const runner = create();
      const turn = runner.prompt("Go");
      await vi.waitFor(() =>
        expect(events.some(({ payload }) => payload.message === "Working")).toBe(true),
      );
      return { runner, turn, taken: runner.addMessage("How long?", [], onRead) };
    };

    it("is read in the same turn, whose last answer counts", async () => {
      steps(
        { init: {} },
        say("Working"),
        { message: true },
        done({ result: "First answer" }),
        { init: {} },
        { read: true },
        done({ result: "Two minutes" }),
      );
      const onRead = vi.fn();
      const { runner, turn, taken } = await run(onRead);
      expect(taken).toBe(true);
      expect((await turn).assistantText).toBe("Two minutes");
      expect(onRead.mock.calls).toEqual([[true]]);
      expect(added()).toEqual(["How long?"]);
      expect(starts()).toHaveLength(1);
      // Nothing runs any more, so the next message needs a turn of its own.
      expect(runner.addMessage("Again", [], onRead)).toBe(false);
    });

    it("is told when the turn starts to take messages", async () => {
      steps({ init: {} }, say("Working"), { message: true }, { read: true }, done({}));
      const onRead = vi.fn();
      const taken: boolean[] = [];
      const runner = create({
        onReady: () => taken.push(runner.addMessage("How long?", [], onRead)),
      });
      const turn = runner.prompt("Go");
      expect(runner.addMessage("Too early", [], vi.fn())).toBe(false);
      await turn;
      expect(taken).toEqual([true]);
      expect(onRead.mock.calls).toEqual([[true]]);
    });

    it("is taken when a cut-off command had a short turn of its own first", async () => {
      steps(
        { leftover: true },
        { wait: 50 },
        { init: {} },
        say("Working"),
        { message: true },
        { read: true },
        done({ result: "Two minutes" }),
      );
      const onRead = vi.fn();
      const { turn, taken } = await run(onRead);
      expect(taken).toBe(true);
      expect((await turn).assistantText).toBe("Two minutes");
      expect(onRead.mock.calls).toEqual([[true]]);
    });

    it("does not take the end of that short turn for an answer", async () => {
      steps({ leftover: true }, { init: {} }, say("Working"), { exit: 1 });
      await expect(create().prompt("Go")).rejects.toThrow();
    });

    it("is reported as unread when the turn ends or is stopped first", async () => {
      steps({ init: {} }, say("Working"), { message: true }, { exit: 1 });
      const onRead = vi.fn();
      const crashed = await run(onRead);
      await expect(crashed.turn).rejects.toThrow();
      expect(onRead.mock.calls).toEqual([[false]]);

      events = [];
      onRead.mockClear();
      steps({ init: {} }, say("Working"), { message: true }, { hang: true });
      const stopped = await run(onRead);
      await stopped.runner.cancel();
      expect((await stopped.turn).stopReason).toBe("cancelled");
      expect(onRead.mock.calls).toEqual([[false]]);
    });
  });

  it("shows a background command until it ends, and waits for it", async () => {
    const output = path.join(base, "b1.output");
    fs.writeFileSync(output, "rendered 48 frames");
    const input = { command: "render", run_in_background: true };
    const task = { task_id: "b1", tool_use_id: "a" };
    const system = (subtype: string, more: object) => ({
      print: { type: "system", subtype, ...task, ...more },
    });
    steps(
      { init: {} },
      {
        print: {
          type: "assistant",
          message: { content: [{ type: "tool_use", id: "a", name: "Bash", input }] },
        },
      },
      system("task_started", { is_backgrounded: true }),
      {
        print: {
          type: "user",
          message: {
            content: [
              {
                type: "tool_result",
                tool_use_id: "a",
                content: `Command running in background with ID: b1. Output is being written to: ${output}. You will be notified when it completes.`,
              },
            ],
          },
        },
      },
      done({ result: "Waiting" }),
      { print: { type: "keep_alive" } },
      { wait: 400 },
      system("task_notification", { status: "completed", output_file: output }),
      { init: {} },
      done(),
    );
    // A sign of life is no reason to end the turn early, and silence is allowed for longer.
    const runner = create({ timeouts: { idleMs: 200, backgroundIdleMs: 5_000 } });
    const turn = runner.prompt("Go");
    expect(runner.onlyWaits).toBe(false);
    await vi.waitFor(() => expect(runner.onlyWaits).toBe(true));
    const result = await turn;
    expect(runner.onlyWaits).toBe(false);
    expect(result.assistantText).toBe("All done");
    const shown = events.filter(({ type }) => type === "command_output");
    expect(shown.map(({ payload }) => [payload.type, payload.output ?? payload.exitCode])).toEqual([
      ["start", "$ render\n"],
      ["stdout", "rendered 48 frames"],
      ["end", 0],
    ]);
    const types = events.map(({ type }) => type);
    expect(types.indexOf("tool_result")).toBeLessThan(types.lastIndexOf("command_output"));
  });

  it("reports the files it wrote and the video a command made", async () => {
    const file = path.join(root, "notes.md");
    fs.writeFileSync(path.join(root, "old.md"), "x");
    steps(
      { init: {} },
      {
        approve: { tool_use_id: "a", tool_name: "Write", input: { file_path: file, content: "x" } },
      },
      {
        approve: {
          tool_use_id: "b",
          tool_name: "Write",
          input: { file_path: path.join(root, "old.md"), content: "y" },
        },
      },
      { wait: 50 },
      done({ result: "Your film: film.mp4" }),
    );
    ask.mockImplementation(async () => {
      fs.writeFileSync(path.join(root, "film.mp4"), "x");
      return true;
    });
    const result = await create().prompt("Go");
    expect(events.filter(({ type }) => type.startsWith("file_"))).toEqual([
      { type: "file_created", payload: { path: "notes.md" } },
      { type: "file_modified", payload: { path: "old.md" } },
      { type: "file_created", payload: { path: "film.mp4", type: "video" } },
    ]);
    expect(result.changedPaths).toHaveLength(3);
  });

  it("keeps each file as it was before its write, for Undo", async () => {
    const journal = new TurnChangeJournal({
      root: path.join(base, "journal"),
      snapshots: new RevisionSnapshotStore(path.join(base, "blobs")),
      trash: async (target) => fs.rmSync(target),
    });
    setActiveTurnChangeJournal(journal);
    try {
      for (const name of ["a.md", "no.md", "gone.md"]) {
        fs.writeFileSync(path.join(root, name), "one");
      }
      // So that they count as made before the turn.
      await new Promise((resolve) => setTimeout(resolve, 100));
      const write = (id: string, name: string, tool_name = "Write") => ({
        approve: {
          tool_use_id: id,
          tool_name,
          input: {
            file_path: path.join(root, name),
            ...(tool_name === "Edit" ? { old_string: "one", new_string: "two" } : { content: "x" }),
          },
        },
        write: "two",
      });
      steps(
        { init: {} },
        write("a", "a.md", "Edit"),
        write("b", "new.md"),
        write("c", "no.md"),
        {
          approve: { tool_use_id: "d", tool_name: "Bash", input: { command: "rm gone.md" } },
          remove: path.join(root, "gone.md"),
        },
        done(),
      );
      for (const answer of [true, true, false, true]) ask.mockResolvedValueOnce(answer);
      const runner = create();
      await runner.prompt("Go");
      const [{ files, canUndo }] = await journal.list("t1", [], root);
      expect(canUndo).toBe(true);
      expect(files.map(({ displayPath, kind }) => [displayPath, kind])).toEqual([
        ["a.md", "modified"],
        ["gone.md", "deleted"],
        ["new.md", "created"],
      ]);
      await journal.undo("t1", FIRST_TURN_KEY, [], root);
      expect(fs.readdirSync(root).sort()).toEqual(["a.md", "gone.md", "no.md"]);
      expect(fs.readFileSync(path.join(root, "a.md"), "utf8")).toBe("one");
    } finally {
      setActiveTurnChangeJournal(null);
    }
  });

  it("finishes normally when it goes on after a reported problem", async () => {
    steps(
      { init: {} },
      {
        print: {
          type: "assistant",
          error: "server_error",
          message: { content: [{ type: "text", text: "Overloaded" }] },
        },
      },
      say("Here it is"),
      done(),
    );
    expect((await create().prompt("Go")).assistantText).toBe("All done");
  });

  it("gives a fork the earlier messages once, and says so", async () => {
    steps({ init: {} }, done());
    const runner = create({ earlierHistory: () => "User: Fix file one\n\nAssistant: Fixed" });
    await runner.prompt("Same for file two");
    const sent = starts()[0].stdin.message.content[0].text;
    expect(sent).toContain("Assistant: Fixed");
    expect(sent).toMatch(/Same for file two$/);
    expect(JSON.stringify(events)).toContain("starts a new conversation for this session");
    env.FAKE_RESUME_STEPS = JSON.stringify([{ init: {} }, done()]);
    runner.admitTurn();
    await runner.prompt("Next");
    expect(starts()[1].stdin.message.content[0].text).toBe("Next");
  });

  it("asks for a write and lists the file only when it was allowed and worked", async () => {
    const write = (name: string, id: string) => ({
      approve: {
        tool_name: "Write",
        tool_use_id: id,
        input: { file_path: path.join(root, name), content: "x" },
      },
    });
    steps({ init: {} }, write("yes.txt", "a"), write("no.txt", "b"), done());
    ask.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const result = await create().prompt("Write");
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[0][0]).toMatchObject({ type: "workspace_write" });
    expect(result.changedPaths).toEqual([path.join(root, "yes.txt")]);
    expect(events.filter((event) => event.type === "tool_result")).toMatchObject([
      { payload: { tool: "write_file", success: true } },
      { payload: { tool: "write_file", success: false } },
    ]);
  });

  it("denies when the task loses its access while the card is open", async () => {
    steps(
      { init: {} },
      { approve: { tool_name: "Bash", tool_use_id: "a", input: { command: "ls" } } },
      done(),
    );
    ask.mockImplementation(async () => {
      getAccess.mockImplementation(() => {
        throw new Error("no longer allowed");
      });
      return true;
    });
    await create().prompt("Run");
    expect(events.find((event) => event.type === "tool_result")?.payload.success).toBe(false);
  });

  it.each([
    ["without the approval connection", [{ init: { mcp_servers: [] } }, { hang: true }]],
    ["in another permission mode", [{ init: { permissionMode: "acceptEdits" } }, { hang: true }]],
    ["with an extra tool", [{ init: { tools: ["Agent"] } }, { hang: true }]],
    ["without reporting its checks", [say("Hi"), { hang: true }]],
  ])("ends a start %s", async (_name, list) => {
    steps(...list);
    await expect(create().prompt("Go")).rejects.toMatchObject({ reason: "unsafe_start" });
    const [{ pid }] = starts();
    expect(() => process.kill(pid, 0)).toThrow();
    expect(events).toEqual([]);
  });

  it("tells the person's side in which access a request came", async () => {
    getAccess.mockReturnValue("full");
    steps(
      { init: {} },
      { approve: { tool_name: "Bash", tool_use_id: "a", input: { command: "ls" } } },
      done(),
    );
    await create().prompt("Run");
    expect(ask).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), "full");
    const [{ args }] = starts();
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("manual");
  });

  describe("in Claude Code's auto mode", () => {
    const hook = (tool_name: string, tool_input: object, permission_mode = "auto") => ({
      hook: { hook_event_name: "PreToolUse", permission_mode, tool_name, tool_input },
    });
    const ready = [
      { init: { permissionMode: "auto" } },
      { hook: { hook_event_name: "UserPromptSubmit" } },
    ];
    const answers = () =>
      fs
        .readFileSync(`${log}.hooks`, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).hookSpecificOutput?.permissionDecision ?? "none");
    beforeEach(() => getAccess.mockReturnValue("auto"));

    it("lets it decide, inside CoWork's hard limits, and keeps the token off the command line", async () => {
      steps(
        ...ready,
        hook("Bash", { command: "npm test" }),
        hook("Write", { file_path: path.join(root, ".git/config"), content: "x" }),
        // It fell back to its asking mode.
        hook("Bash", { command: "npm test" }, "default"),
        done(),
      );
      await create().prompt("Go");
      expect(answers()).toEqual(["none", "none", "deny", "ask"]);
      const [{ args }] = starts();
      expect(args[args.indexOf("--permission-mode") + 1]).toBe("auto");
      const settings = args[args.indexOf("--settings") + 1];
      expect(settings).toMatch(/settings\.json$/);
      expect(args.join(" ")).not.toContain("Bearer");
      expect(fs.existsSync(settings)).toBe(false);
    });

    it("asks the person as soon as they choose to be asked", async () => {
      getAccess.mockReturnValueOnce("auto").mockReturnValue("ask");
      steps(...ready, hook("Bash", { command: "npm test" }), done());
      await create().prompt("Go");
      expect(answers()).toEqual(["none", "ask"]);
    });

    it("keeps a brief from another agent in its own, narrower rules", async () => {
      steps({ init: {} }, done());
      await create({ delegated: true }).prompt("Go");
      const [{ args }] = starts();
      expect(args[args.indexOf("--permission-mode") + 1]).toBe("manual");
    });

    it("ends the turn when CoWork's own checks are not running", async () => {
      steps({ init: { permissionMode: "auto" } }, say("Hi"), { hang: true });
      await expect(create().prompt("Go")).rejects.toMatchObject({ reason: "unsafe_start" });
      expect(events).toEqual([]);
    });

    it("blocks an action when a check fails, and leaves credential stores closed", () => {
      const settings = JSON.parse(
        JSON.stringify(buildAutoModeSettings({ url: "http://127.0.0.1:1/hook", token: "t" })),
      );
      expect(settings.hooks.PreToolUse[0]).toMatchObject({
        matcher: "*",
        hooks: [{ type: "http", onFailure: "block" }],
      });
      expect(settings.permissions.deny).toContain("Read(~/.ssh/**)");
      expect(settings.permissions.disableBypassPermissionsMode).toBe("disable");
      expect(settings.permissions.allow).toBeUndefined();
    });
  });

  it("stops the program and withdraws the open card on cancel", async () => {
    steps(
      { init: {} },
      { approve: { tool_name: "Bash", tool_use_id: "a", input: { command: "ls" } } },
      done(),
    );
    let signal!: AbortSignal;
    let runner!: ClaudeCodeRunner;
    ask.mockImplementation((_question, given: AbortSignal) => {
      signal = given;
      setTimeout(() => void runner.cancel(), 10);
      return new Promise((resolve) =>
        given.addEventListener("abort", () => resolve(false), { once: true }),
      );
    });
    runner = create();
    expect(await runner.prompt("Run")).toMatchObject({ stopReason: "cancelled" });
    expect(signal.aborted).toBe(true);
    const [{ pid }] = starts();
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("ends a program that never answers, or goes quiet", async () => {
    steps({ hang: true });
    await expect(create({ timeouts: { startupMs: 700 } }).prompt("Go")).rejects.toMatchObject({
      reason: "startup",
    });
    steps({ init: {} }, { hang: true });
    await expect(create({ timeouts: { idleMs: 700 } }).prompt("Go")).rejects.toMatchObject({
      reason: "timeout",
    });
  });

  it("says what to do when signed out, limited, failing or crashed", async () => {
    const failed = (error: string, text: string) => ({
      print: { type: "assistant", error, message: { content: [{ type: "text", text }] } },
    });
    const errorResult = done({ is_error: true, terminal_reason: "api_error" });
    steps({ init: {} }, failed("authentication_failed", "Not logged in"), errorResult);
    await expect(create().prompt("Go")).rejects.toMatchObject({
      reason: "signed_out",
      message: expect.stringContaining("claude auth login"),
    });

    observe.mockReturnValue({ status: "rejected", usingExtraUsage: false, resetsAt: 1 });
    steps(
      { init: {} },
      { print: { type: "rate_limit_event", rate_limit_info: {} } },
      failed("rate_limit", "Limit"),
      errorResult,
    );
    await expect(create().prompt("Go")).rejects.toMatchObject({
      reason: "limit_reached",
      message: expect.stringContaining("did not switch to another provider"),
    });

    steps({ init: {} }, failed("server_error", "Overloaded"), errorResult);
    await expect(create().prompt("Go")).rejects.toMatchObject({ reason: "api", retryable: false });
    steps({ init: {} }, { exit: 3 });
    await expect(create().prompt("Go")).rejects.toMatchObject({ reason: "crashed" });
  });

  it("does not start a version it was not checked with, or a missing program", async () => {
    steps({ init: {} }, done());
    env.FAKE_VERSION = "2.0.0";
    await expect(create().prompt("Go")).rejects.toMatchObject({ reason: "version" });
    expect(fs.existsSync(log)).toBe(false);
  });

  it("goes on in an empty folder when a restart removed the temporary one", async () => {
    vi.stubEnv("COWORK_USER_DATA_DIR", base);
    try {
      const folder = path.join(base, "cowork-os-temp", "ui-session-a");
      const workspace = {
        id: "__temp_workspace__:ui-session-a",
        path: folder,
        isTemp: true,
        permissions: { read: true, write: true, shell: true, network: true },
      } as Workspace;
      saved = SESSION;
      steps({ init: {} }, done());
      env.FAKE_RESUME_STEPS = JSON.stringify([{ init: {} }, done({ result: "Continued" })]);
      const more = { getWorkspace: () => workspace };
      expect((await create(more).prompt("More")).assistantText).toBe("Continued");
      expect(starts()[0].cwd).toBe(folder);
      expect(starts()[0].args.slice(-2)).toEqual(["--resume", SESSION]);
      expect(starts()[0].stdin.message.content[0].text).toMatch(/made again, empty[^]*More$/);
      const lost = () =>
        events.filter((event) =>
          String(event.payload.message).includes("temporary folder was gone"),
        );
      expect(lost()).toHaveLength(1);

      await create(more).prompt("Again");
      expect(lost()).toHaveLength(1);
      expect(starts()[1].stdin.message.content[0].text).toBe("Again");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("continues the saved conversation, or says so when it is gone", async () => {
    saved = SESSION;
    steps({ init: {} }, done());
    env.FAKE_RESUME_STEPS = JSON.stringify([{ init: {} }, done({ result: "Continued" })]);
    expect((await create().prompt("More")).assistantText).toBe("Continued");
    expect(starts()[0].args.slice(-2)).toEqual(["--resume", SESSION]);

    env.FAKE_RESUME_STEPS = JSON.stringify([
      { stderr: `No conversation found with session ID: ${SESSION}\n` },
      { exit: 1 },
    ]);
    expect((await create().prompt("More")).assistantText).toBe("All done");
    const last = starts().at(-1);
    expect(last.args).not.toContain("--resume");
    expect(last.stdin.message.content[0].text).toContain("First message");
    expect(events).toContainEqual(
      expect.objectContaining({
        payload: expect.objectContaining({ message: expect.stringContaining("a new one") }),
      }),
    );
  });

  it("survives lines that are split, empty or not JSON", async () => {
    steps(
      { raw: 'warning\n\n{"type":"ui_invalidate"}\n' },
      { init: {} },
      { raw: '{"type":"res' },
      {
        raw: 'ult","subtype":"success","result":"Joined"}',
      },
    );
    expect((await create().prompt("Go")).assistantText).toBe("Joined");
  });

  it("ends the turn when something left running holds the output open", async () => {
    steps({ init: {} }, say("Working"), { leaveRunning: true }, done());
    const result = await create().prompt("Go");
    expect(result.assistantText).toBe("All done");
    const pid = Number(fs.readFileSync(`${log}.pid`, "utf8"));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
  });

  describe("for an agent of a film's crew", () => {
    const TOOL = "mcp__cowork__studio_send";
    const input = { to: ["light"], body: "Shot 3 is ready" };
    const connected = () =>
      fs
        .readFileSync(`${log}.connected`, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    const studioWith = (call = vi.fn(async () => ({ ok: true, text: "Sent." }))) => ({
      call,
      getStudio: vi.fn(async () => ({ tools: STUDIO_TOOLS, call })),
    });

    it("rebuilds the missing conversation using the current project role separately from user messages", async () => {
      saved = SESSION;
      steps({ init: {} }, done());
      env.FAKE_RESUME_STEPS = JSON.stringify([
        { stderr: `No conversation found with session ID: ${SESSION}\n` },
        { exit: 1 },
      ]);
      const briefing = vi.fn(async () => "@editor · Review chapter four.");
      const { getStudio } = studioWith();
      const runner = create({ getStudio: async () => ({ ...(await getStudio()), briefing }) });
      await runner.prompt("Check the footnotes");
      expect(briefing).toHaveBeenCalledTimes(1);
      const sent = starts().at(-1).stdin.message.content[0].text;
      expect(sent).toContain("@editor · Review chapter four.");
      expect(sent).toContain("First message");
      expect(sent).toMatch(/Check the footnotes$/);
    });
    it("offers the Studio tools, answers them and shows them by their own names", async () => {
      steps(
        { init: { tools: ["Read", TOOL] } },
        { connected: { name: "studio_send", input } },
        { approve: { tool_use_id: "p1", tool_name: TOOL, input } },
        done(),
      );
      const { call, getStudio } = studioWith();
      expect((await create({ getStudio }).prompt("Go")).assistantText).toBe("All done");
      expect(starts()[0].args).toContain("--allowedTools");
      const [{ listed, answer }] = connected();
      expect(listed).toEqual(["approve", ...STUDIO_TOOL_NAMES]);
      expect(answer).toEqual({ content: [{ type: "text", text: "Sent." }] });
      expect(call).toHaveBeenCalledWith("studio_send", input, expect.any(AbortSignal));
      expect(ask).not.toHaveBeenCalled();
      const shown = events.filter(({ type }) => type === "tool_call");
      expect(shown.map(({ payload }) => [payload.tool, payload.input])).toEqual([
        ["studio_send", input],
        ["studio_send", input],
      ]);
      const results = events.filter(({ type }) => type === "tool_result");
      expect(results.map(({ payload }) => payload.success)).toEqual([true, true]);
    });

    it("starts every other session as before and ends it when such a tool appears", async () => {
      steps({ init: {} }, done());
      await create().prompt("Go");
      saved = undefined;
      await create({ getStudio: async () => null }).prompt("Go");
      const [plain, noSeat] = starts().map(({ args, configPath }) =>
        args.map((arg: string) => (arg === configPath ? "config" : arg)),
      );
      expect(noSeat).toEqual(plain);
      expect(plain).not.toContain("--allowedTools");
      steps({ init: { tools: ["Read", TOOL] } }, done());
      await expect(create({ getStudio: async () => null }).prompt("Go")).rejects.toThrow(
        "unexpected tools",
      );
    });

    it.each([{ review: true }, { delegated: true }])(
      "gives a run with %o no Studio tools",
      async (more) => {
        steps({ init: { tools: ["Read"] } }, done());
        const { getStudio } = studioWith();
        await create({ ...more, getStudio }).prompt("Go");
        expect(getStudio).not.toHaveBeenCalled();
        expect(starts()[0].args).not.toContain("--allowedTools");
      },
    );

    it("goes on without them, and says so, when the Studio does not answer", async () => {
      steps({ init: {} }, done());
      const getStudio = async () => Promise.reject(new Error("busy"));
      expect((await create({ getStudio }).prompt("Go")).assistantText).toBe("All done");
      expect(events.map(({ payload }) => String(payload.message)).join()).toContain(
        "The Studio did not answer",
      );
    });

    it("does not take a long wait for silence, and ends it when the person stops", async () => {
      steps({ init: {} }, { connected: { name: "studio_wait", input: { seconds: 60 } } }, done());
      const slow = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 900));
        return { ok: true, text: "A message" };
      });
      const waited = create({ ...studioWith(slow), timeouts: { idleMs: 300 } });
      expect((await waited.prompt("Go")).assistantText).toBe("All done");

      let stopped = false;
      const endless = vi.fn(async (_tool: string, _input: unknown, signal: AbortSignal) => {
        await new Promise((resolve) => signal.addEventListener("abort", resolve));
        stopped = true;
        return { ok: false, text: "Stopped" };
      });
      const runner = create(studioWith(endless as never));
      const running = runner.prompt("Go");
      await vi.waitFor(() => expect(endless).toHaveBeenCalled(), { timeout: 20_000 });
      await runner.cancel();
      expect((await running).stopReason).toBe("cancelled");
      expect(stopped).toBe(true);
    });
  });

  describe("with the person's connectors and skills", () => {
    const TOOL = "mcp__cowork__connector_call";
    const input = { tool: "mcp_close_ticket", input: { id: "T-1" } };
    const sharedWith = () => {
      const call = vi.fn(async () => ({ ok: true, text: "closed" }));
      const end = vi.fn();
      return { call, end, getShared: vi.fn(async () => ({ tools: sharedTools(), call, end })) };
    };

    it("offers them for the turn, without a card of its own, and ends them with it", async () => {
      steps(
        { init: { tools: ["Read", TOOL] } },
        { connected: { name: "connector_call", input } },
        { approve: { tool_use_id: "p1", tool_name: TOOL, input } },
        done(),
      );
      const { call, end, getShared } = sharedWith();
      expect((await create({ getShared }).prompt("Go")).assistantText).toBe("All done");
      const { args } = starts()[0];
      expect(args[args.indexOf("--allowedTools") + 1].split(",")).toEqual(
        SHARED_TOOL_NAMES.map((name) => `mcp__cowork__${name}`),
      );
      expect(call).toHaveBeenCalledWith("connector_call", input, expect.any(AbortSignal));
      expect(end).toHaveBeenCalled();
      expect(ask).not.toHaveBeenCalled();
      const shown = events.filter(({ type }) => type === "tool_call");
      expect(shown[0].payload).toMatchObject({ tool: "mcp_close_ticket", input: { id: "T-1" } });
    });

    it.each([{ review: true }, { delegated: true }])("gives a run with %o none", async (more) => {
      steps({ init: { tools: ["Read"] } }, done());
      const { getShared } = sharedWith();
      await create({ ...more, getShared }).prompt("Go");
      expect(getShared).not.toHaveBeenCalled();
      expect(starts()[0].args).not.toContain("--allowedTools");
    });

    it("gives none when the Studio can't say whether the session is in a crew", async () => {
      steps({ init: { tools: ["Read"] } }, done());
      const { getShared } = sharedWith();
      const getStudio = async () => Promise.reject(new Error("busy"));
      await create({ getStudio, getShared }).prompt("Go");
      expect(getShared).not.toHaveBeenCalled();
    });

    it("refuses a start that has them when they were not offered", async () => {
      steps({ init: { tools: ["Read", TOOL] } }, done());
      await expect(create({ getShared: async () => null }).prompt("Go")).rejects.toThrow(
        "unexpected tools",
      );
    });
  });

  it("reads the limits after a turn only while the runtime is on", async () => {
    for (const [on, reads] of [
      [true, 1],
      [false, 0],
    ] as const) {
      const refresh = vi.fn(async () => ({ state: "unchecked", windows: [] }));
      steps({ init: {} }, done());
      await create({ limits: { observe, refresh } as never, isEnabled: () => on }).prompt("Go");
      expect(refresh).toHaveBeenCalledTimes(reads);
    }
  });
});
