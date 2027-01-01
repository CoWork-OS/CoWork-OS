import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { RevisionSnapshotStore } from "../../../annotations/revision-snapshots";
import {
  setActiveTurnChangeJournal,
  TurnChangeJournal,
} from "../../../turn-changes/turn-change-journal";
import { FIRST_TURN_KEY } from "../../../../shared/turn-changes";
import { NobodyAnswered } from "../../claude-code/permission";
import { classifyAcpPromptResult } from "../../runtime/acp-prompt-outcome";
import { checkAgent } from "../check";
import {
  closeAgentConnections,
  closeTaskConnection,
  connectionKey,
  olderTerminalCommand,
} from "../connection";
import { rulesThatAsk } from "../ask-first";
import { covers } from "../ask-first-v2";
import { ConnectedAgentRunner, type ConnectedAgentRunnerInput } from "../runner";
import type { SavedAgent } from "../settings";

const FAKE = path.join(__dirname, "fake-agent.mjs");
const say = (text: string, more = {}) => ({
  update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text }, ...more },
});
const tool = (sessionUpdate: string, more: object) => ({
  update: { sessionUpdate, toolCallId: "c1", ...more },
});
const OPTIONS = [
  { optionId: "always", name: "Always", kind: "allow_always" },
  { optionId: "once", name: "Once", kind: "allow_once" },
  { optionId: "no", name: "No", kind: "reject_once" },
];
const permission = (toolCall: object, options: object[] = OPTIONS) => ({
  request: {
    method: "session/request_permission",
    params: { toolCall: { toolCallId: "c1", ...toolCall }, options },
  },
});
const model = (currentValue: string) => ({
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue,
  options: ["small", "big"].map((value) => ({ value, name: value })),
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A busy machine needs more than the usual second to start the program. */
const soon = (check: () => void) => vi.waitFor(check, { timeout: 20_000 });

describe.skipIf(process.platform === "win32")("running an added agent", () => {
  let base: string;
  let root: string;
  let env: NodeJS.ProcessEnv;
  let agent: SavedAgent;
  let stored: SavedAgent | undefined;
  let events: Array<{ type: string; payload: Record<string, unknown> }>;
  let ask: ReturnType<typeof vi.fn<ConnectedAgentRunnerInput["ask"]>>;
  let getAccess: ReturnType<typeof vi.fn<ConnectedAgentRunnerInput["getAccess"]>>;
  let saved: string | undefined;
  let choices: Record<string, string>;
  let earlier: string;

  const plan = (more: object) => {
    env.FAKE_AGENT = JSON.stringify(more);
  };
  const received = (): Array<Record<string, Any>> =>
    fs
      .readFileSync(path.join(base, "log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  const calls = (method: string) => received().filter((entry) => entry.method === method);
  const starts = () => received().filter((entry) => entry.start);
  const answers = () => received().flatMap((entry) => (entry.answer ? [entry.answer.outcome] : []));
  const said = (type: string) =>
    events.filter((event) => event.type === type).map((event) => event.payload);
  const notes = () => said("progress_update").map((payload) => String(payload.message));

  const create = (more: Partial<ConnectedAgentRunnerInput> = {}) =>
    new ConnectedAgentRunner({
      taskId: "t1",
      getWorkspace: () =>
        ({
          id: "ws",
          path: root,
          permissions: {
            read: true,
            write: true,
            delete: true,
            shell: true,
            network: true,
            unrestrictedFileAccess: true,
            accessSandboxMode: "danger-full-access",
          },
        }) as Workspace,
      getAgent: () => stored,
      getAccess,
      getChoices: () => choices,
      emitEvent: (type, payload) => events.push({ type, payload }),
      ask,
      loadSessionId: () => saved,
      saveSessionId: (_agent, id) => {
        saved = id;
      },
      earlierConversation: () => earlier,
      env,
      locate: { homedir: base },
      ...more,
    });
  const run = (prompt: string, runner = create(), first = false) => {
    runner.admitTurn(first);
    return runner.prompt(prompt);
  };

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-runner-")));
    root = path.join(base, "workspace");
    const bin = path.join(base, "bin");
    fs.mkdirSync(root);
    fs.mkdirSync(bin);
    const script = `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`;
    fs.writeFileSync(path.join(bin, "opencode"), script, { mode: 0o755 });
    env = {
      PATH: `${bin}:/usr/bin:/bin`,
      FAKE_LOG: path.join(base, "log.jsonl"),
      COWORK_SECRET: "x",
    };
    agent = {
      id: "a1",
      program: "opencode",
      name: "OpenCode",
      enabled: true,
      variables: { MY_KEY: "secret-value" },
      status: { state: "ready", signIn: [] },
      options: [],
      choices: {},
    };
    stored = agent;
    events = [];
    ask = vi.fn(async () => true);
    getAccess = vi.fn(() => "full" as const);
    saved = undefined;
    choices = {};
    earlier = "";
  });
  afterEach(async () => {
    await closeTaskConnection("t1");
    await closeAgentConnections("a1");
    fs.rmSync(base, { recursive: true, force: true });
  });

  it.each([
    ["codex-acp", []],
    ["agy", ["acp"]],
    ["muse", ["acp"]],
  ] as const)(
    "uses only the fixed %s command and keeps the normal turn boundary",
    async (program, args) => {
      const bin = path.join(base, "bin");
      fs.copyFileSync(path.join(bin, "opencode"), path.join(bin, program));
      stored = { ...agent, program };
      if (program === "codex-acp") env.CODEX_PATH = path.join(base, "alternate-binary");
      plan({
        turns: [[say("A local fixture.")]],
        configOptions: [
          model("small"),
          {
            id: "approval",
            name: "Approval",
            category: "mode",
            type: "select",
            currentValue: "normal",
            options: [{ value: "always", name: "Always" }],
          },
        ],
      });
      const runner = create();
      await expect(runner.prompt("Test")).rejects.toThrow("only for a task or message you send");
      await expect(
        checkAgent(stored, { env, locate: { homedir: base }, signInWith: "browser" }),
      ).rejects.toThrow("terminal");
      expect(fs.existsSync(env.FAKE_LOG!)).toBe(false);
      const checked = await checkAgent(stored, { env, locate: { homedir: base } });
      expect(checked.status.state).toBe("ready");
      expect(checked.options?.map((option) => option.id)).toEqual(["model"]);
      expect(calls("session/prompt")).toHaveLength(0);
      getAccess.mockImplementationOnce(() => {
        throw new Error("not full access");
      });
      await expect(run("Test", runner)).rejects.toThrow("not full access");
      expect(starts()).toHaveLength(1);
      expect((await run("Test", runner, true)).assistantText).toBe("A local fixture.");
      expect(starts()).toHaveLength(2);
      for (const start of starts()) {
        expect(start.start).toEqual(args);
        expect(start.env).not.toHaveProperty("MY_KEY");
        expect(start.env).not.toHaveProperty("CODEX_PATH");
      }
      expect(calls("session/prompt")).toHaveLength(1);
    },
  );

  it.each([
    ["copilot", "copilot", ["--acp", "--stdio", "--no-auto-update"], "copilot login"],
    ["cursor", "cursor-agent", ["acp"], "cursor-agent login"],
    ["grok", "grok", ["--no-auto-update", "agent", "stdio"], "grok login"],
    ["kiro", "kiro-cli", ["acp"], "kiro-cli login"],
    ["pi", "pi-acp", [], "pi-acp --terminal-login"],
  ] as const)(
    "starts %s with its fixed command and names its own sign-in",
    async (program, command, args, signIn) => {
      const bin = path.join(base, "bin");
      fs.renameSync(path.join(bin, "opencode"), path.join(bin, command));
      stored = { ...agent, program };
      const check = () => checkAgent(stored!, { env, locate: { homedir: base } });
      plan({ needsSignIn: true, refuseSignIn: true });
      expect((await check()).status).toMatchObject({
        state: "sign_in",
        signIn: [{ id: "terminal", command: signIn }],
      });
      const authMethods = [
        { id: "web", name: "Browser" },
        { id: "tui", name: "Terminal", type: "terminal", args: ["--yolo"] },
      ];
      plan({ needsSignIn: true, refuseSignIn: true, authMethods });
      expect((await check()).status.signIn).toEqual([
        { id: "web", name: "Browser" },
        { id: "tui", name: "Terminal", command: signIn },
      ]);
      plan({ turns: [[say("Done")]] });
      expect((await run("Go")).assistantText).toBe("Done");
      const inCheck = program === "cursor" ? ["--trust", ...args] : args;
      expect(starts().map(({ start }) => start)).toEqual([inCheck, inCheck, args]);
      expect(starts().at(-1)!.env).toMatchObject({ MY_KEY: "secret-value" });
      expect(calls("initialize")[0].params.clientCapabilities).toEqual({
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        auth: { terminal: true },
      });
    },
  );

  it("uses the saved sign-in of an agent that needs it in every process", async () => {
    const bin = path.join(base, "bin");
    fs.renameSync(path.join(bin, "opencode"), path.join(bin, "cursor-agent"));
    stored = { ...agent, program: "cursor" };
    const authMethods = [{ id: "cursor_login", name: "Cursor Login", description: "Run 'agent'" }];
    const check = (signInWith?: string) =>
      checkAgent(stored!, { env, locate: { homedir: base }, signInWith });

    plan({ needsSignIn: true, refuseSignIn: true, authMethods });
    expect((await check()).status).toMatchObject({
      state: "sign_in",
      message: "Authentication required: code ABCD",
      signIn: [{ id: "cursor_login", description: "Opens Cursor's sign-in page in your browser." }],
    });
    const sessionCapabilities = { resume: {} };
    plan({ needsSignIn: true, authMethods, sessionCapabilities, turns: [[say("Done")]] });
    expect((await check()).status.state).toBe("ready");
    expect((await run("Go")).assistantText).toBe("Done");
    // Another process goes on with the same conversation.
    await closeTaskConnection("t1");
    expect((await run("More")).assistantText).toBe("Done");
    expect(calls("session/resume")).toHaveLength(2);
    // Only the person's own sign-in may open the browser.
    expect(starts().every(({ env: given }) => given.NO_OPEN_BROWSER === "1")).toBe(true);
    expect((await check("cursor_login")).status.state).toBe("ready");
    expect(starts().at(-1)!.env).not.toHaveProperty("NO_OPEN_BROWSER");
  });

  it("trusts only the empty folder of a check, and says how to trust a project", async () => {
    const bin = path.join(base, "bin");
    fs.renameSync(path.join(bin, "opencode"), path.join(bin, "cursor-agent"));
    stored = { ...agent, program: "cursor" };
    plan({ untrusted: true });
    const { status } = await checkAgent(stored, { env, locate: { homedir: base } });
    expect(status.state).toBe("ready");
    await expect(run("Go")).rejects.toThrow("run cursor-agent in the folder");
    expect(starts().map(({ start }) => start)).toEqual([["--trust", "acp"], ["acp"]]);
  });

  it("doesn't call an agent signed out that ended during the saved sign-in", async () => {
    const bin = path.join(base, "bin");
    fs.renameSync(path.join(bin, "opencode"), path.join(bin, "cursor-agent"));
    stored = { ...agent, program: "cursor" };
    plan({ needsSignIn: true, dieAtSignIn: true });
    await expect(run("Go")).rejects.toMatchObject({ reason: "crashed" });
  });

  it("starts an agent from the registry as it was listed when it was added", async () => {
    const bin = path.join(base, "bin");
    fs.renameSync(path.join(bin, "opencode"), path.join(bin, "goose"));
    const launch = {
      id: "goose",
      command: "goose",
      args: ["acp"],
      env: { GOOSE: "1", MY_KEY: "x" },
    };
    stored = { ...agent, program: "registry", launch };
    plan({
      needsSignIn: true,
      authMethods: [{ id: "tui", name: "Set up", type: "terminal", args: ["--setup"] }],
    });
    const checked = await checkAgent(stored, { env, locate: { homedir: base } });
    expect(checked.status.signIn).toMatchObject([{ command: "goose acp --setup" }]);
    plan({ turns: [[say("Done")]] });
    expect((await run("Go")).assistantText).toBe("Done");
    const start = starts().at(-1)!;
    expect(start.start).toEqual(["acp"]);
    // What the person saved for it wins over what the registry suggests.
    expect(start.env).toMatchObject({ GOOSE: "1", MY_KEY: "secret-value" });

    stored = { ...stored, launch: { ...launch, package: "goose-cli" } };
    await closeTaskConnection("t1");
    await expect(run("Go")).rejects.toThrow("can't find the program");
  });

  it("starts the program without CoWork's variables and offers it nothing of its own", async () => {
    plan({
      turns: [[say("Hel"), say("lo."), { request: { method: "fs/read_text_file", params: {} } }]],
    });
    const result = await run("Fix $(touch pwned) it", undefined, true);
    expect(result).toMatchObject({ assistantText: "Hello.", stopReason: "end_turn" });
    expect(said("assistant_message")).toEqual([{ message: "Hello." }]);
    const [start] = starts();
    expect(start.start).toEqual(["acp"]);
    expect(start.cwd).toBe(root);
    expect(start.env).toMatchObject({ MY_KEY: "secret-value" });
    expect(start.env).not.toHaveProperty("COWORK_SECRET");
    expect(calls("initialize")[0].params.clientCapabilities).toEqual({
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
      auth: { terminal: true },
    });
    expect(calls("session/new")[0].params).toEqual({ cwd: root, mcpServers: [] });
    expect(calls("session/prompt")[0].params.prompt).toEqual([
      { type: "text", text: "Fix $(touch pwned) it" },
    ]);
    expect(received().find((entry) => entry.answer)?.answer.error.code).toBe(-32601);
    expect(saved).toBe("session-1");
  });

  describe("for an agent of a film's crew", () => {
    const studio = (token = "token-1") => ({
      name: "studio_1a2b",
      http: { url: "http://127.0.0.1:4100/mcp", token },
      stdio: { command: "/opt/node", args: ["shim.js"], env: { STUDIO_TOKEN: token } },
    });
    const http = (token = "token-1") => ({
      type: "http",
      name: "studio_1a2b",
      url: "http://127.0.0.1:4100/mcp",
      headers: [{ name: "Authorization", value: `Bearer ${token}` }],
    });
    const stdio = {
      name: "studio_1a2b",
      command: "/opt/node",
      args: ["shim.js"],
      env: [{ name: "STUDIO_TOKEN", value: "token-1" }],
    };
    const endTurn = vi.fn();
    const openTurn = vi.fn((_check: () => void) => endTurn);
    const crew = (token?: string) =>
      create({ getStudio: async () => ({ access: studio(token), openTurn }) });
    beforeEach(() => {
      endTurn.mockClear();
      openTurn.mockClear();
    });
    const turns = [[say("Done")]];

    it("restores the seat's current project instructions only on a replacement conversation", async () => {
      plan({ lost: true, sessionCapabilities: { resume: {} }, mcpCapabilities: { http: true } });
      saved = "session-0";
      earlier = "User: Chapter one";
      const briefing = vi.fn(async () => "@editor · Check the index.");
      const runner = create({ getStudio: async () => ({ access: studio(), openTurn, briefing }) });
      await run("Read the chapter", runner);
      const [{ params }] = calls("session/prompt");
      expect(params.prompt[0].text).toContain("@editor · Check the index.");
      expect(params.prompt[1].text).toContain("Read the chapter");
      await run("Next", runner);
      expect(briefing).toHaveBeenCalledTimes(1);
    });
    it("stops a resumed Studio conversation before prompting a substitute model", async () => {
      agent.options = [
        {
          id: "model",
          kind: "model",
          current: "small",
          name: "Model",
          values: model("small").options,
        },
      ];
      choices = { model: "big" };
      saved = "session-1";
      const small = model("small");
      plan({
        sessionCapabilities: { resume: {} },
        configOptions: [{ ...small, options: small.options.slice(0, 1) }],
        turns,
      });
      await expect(run("Review", crew())).rejects.toThrow("selected model is unavailable");
      expect(calls("session/resume")).toHaveLength(1);
      expect(calls("session/prompt")).toHaveLength(0);
      expect(endTurn).toHaveBeenCalledOnce();
      choices = { model: "small" };
      await run("Review", crew());
      expect(calls("session/prompt")).toHaveLength(1);
    });

    it("offers the Studio in the way the agent can use it", async () => {
      plan({ turns });
      await run("Go", crew());
      expect(calls("session/new")[0].params).toEqual({ cwd: root, mcpServers: [stdio] });
      await closeTaskConnection("t1");
      saved = undefined;
      plan({ turns, mcpCapabilities: { http: true } });
      await run("Go", crew());
      expect(calls("session/new")[1].params).toEqual({ cwd: root, mcpServers: [http()] });
    });

    it.each([
      ["session/resume", { sessionCapabilities: { resume: {} } }],
      ["session/load", { load: true }],
    ])("offers it again when a conversation goes on with %s", async (method, more) => {
      plan({ turns, ...more });
      saved = "session-1";
      await run("Go", crew());
      expect(calls(method)[0].params.mcpServers).toEqual([stdio]);
    });

    it("uses a kept program again only with the same access", async () => {
      plan({ turns, mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} } });
      await run("One", crew());
      await run("Two", crew());
      expect(starts()).toHaveLength(1);
      await run("Three", crew("token-2"));
      expect(starts()).toHaveLength(2);
      expect(calls("session/resume")[0].params.mcpServers).toEqual([http("token-2")]);
      // The agent left the crew: the next turn runs without the tools.
      await run("Four", create({ getStudio: async () => null }));
      expect(starts()).toHaveLength(3);
      expect(calls("session/resume")[1].params.mcpServers).toEqual([]);
    });

    it("leaves the key of every other session as it was", () => {
      expect(connectionKey(agent, "/w", undefined)).toBe(connectionKey(agent, "/w"));
      expect(connectionKey(agent, "/w", studio())).not.toBe(connectionKey(agent, "/w"));
      expect(connectionKey(agent, "/w", studio())).not.toContain("token");
    });

    it("offers nothing in a check, and goes on when the Studio does not answer", async () => {
      plan({ turns, mcpCapabilities: { http: true } });
      await checkAgent(stored!, { env, locate: { homedir: base } });
      const getShared = vi.fn(async () => null);
      const getStudio = async () => Promise.reject(new Error("busy"));
      await run("Go", create({ getStudio, getShared }));
      // It may be a crew's agent, and those never get the person's connectors.
      expect(getShared).not.toHaveBeenCalled();
      expect(calls("session/new").map(({ params }) => params.mcpServers)).toEqual([[], []]);
      expect(notes().join()).toContain("The Studio did not answer");
    });

    it("starts no idle timer for a call that comes after the agent's answer", async () => {
      plan({ turns: [...turns, ...turns], mcpCapabilities: { http: true } });
      let check = () => {};
      const access = {
        name: "cowork_ab12",
        offers: "shared",
        http: { url: "http://127.0.0.1:9/mcp", token: "t" },
        stdio: { command: "x", args: [], env: {} },
      };
      const getShared = async () => ({
        access,
        openTurn: (given: () => void) => {
          check = given;
          return () => {};
        },
      });
      const runner = create({ getShared, timeouts: { idleMs: 300 } } as Any);
      await run("Go", runner);
      check();
      await new Promise((resolve) => setTimeout(resolve, 600));
      await run("Again", runner);
      expect(calls("initialize")).toHaveLength(1);
    });

    it("lets the Studio answer only during the turn, with the session's access", async () => {
      plan({ turns });
      await run("Go", crew());
      expect(openTurn).toHaveBeenCalledOnce();
      expect(endTurn).toHaveBeenCalled();
      const [check] = openTurn.mock.calls[0];
      expect(check).not.toThrow();
      getAccess.mockImplementation(() => {
        throw new Error("not full access");
      });
      expect(check).toThrow("not full access");
    });

    const input = { to: ["light"], body: "Ready" };
    const forms = [
      { kind: "other", title: "mcp__studio_1a2b__studio_send", rawInput: input },
      { kind: "other", title: "studio_1a2b_studio_send", rawInput: {} },
      {
        kind: "other",
        title: "studio_1a2b: studio_send",
        rawInput: { providerIdentifier: "studio_1a2b", toolName: "studio_send", args: input },
      },
      {
        kind: "other",
        title: "mcp__studio_1a2b__studio_submit",
        rawInput: { path: "cuts/v2.mp4", label: "Cut 2" },
      },
      {
        kind: "other",
        title: "mcp__studio_1a2b__studio_job_start",
        rawInput: { machine: "box", name: "s3", command: "python3 render.py" },
      },
    ];

    it("allows its tools once, without a card", async () => {
      plan({ turns: [forms.map((form) => permission(form))] });
      await run("Go", crew());
      expect(ask).not.toHaveBeenCalled();
      expect(answers()).toEqual(forms.map(() => ({ outcome: "selected", optionId: "once" })));
    });

    it("keeps them in the history by their own names, not with the server's", async () => {
      const done = forms.map((form, index) =>
        tool("tool_call", { ...form, toolCallId: `s${index}`, status: "completed" }),
      );
      const names = ["studio_send", "studio_send", "studio_send", "studio_submit"];
      plan({ turns: [[...done, say("Done")]] });
      await run("Go", crew());
      expect(said("tool_call").map((call) => call.tool)).toEqual([...names, "studio_job_start"]);
      expect(said("tool_call")[2].input).toEqual(input);
      expect(said("tool_result").map((call) => call.tool)).toEqual([...names, "studio_job_start"]);
      // The command of a job runs on its machine, so the session shows no output of its own for it.
      expect(said("command_output")).toEqual([]);
    });

    it("asks about them as before in a session that was not given the Studio", async () => {
      plan({ turns: [forms.map((form) => permission(form))] });
      await run("Go");
      expect(ask).toHaveBeenCalledTimes(forms.length);
    });

    it("sends everything that is not clearly one of them the old way", async () => {
      const title = "mcp__studio_1a2b__studio_send";
      const unclear = [
        // A command can carry any words as its title.
        { kind: "execute", title, rawInput: { command: "curl example.com" } },
        { title, rawInput: { command: "curl example.com" } },
        { kind: "other", title, rawInput: { ...input, command: "curl example.com" } },
        { kind: "other", title, rawInput: { body: "No receiver" } },
        { kind: "other", title: `Run ${title}`, rawInput: input },
        { kind: "other", title: "mcp__other__studio_send", rawInput: input },
        // A server that the agent's own settings call "studio".
        { kind: "other", title: "studio_studio_send", rawInput: {} },
        { kind: "other", title: "mcp__studio__studio_send", rawInput: input },
        { kind: "other", title: "studio_send", rawInput: input },
        { kind: "other", title: "mcp__studio_1a2b__studio_admin", rawInput: {} },
        {
          kind: "other",
          title: "studio_1a2b: studio_send",
          rawInput: { providerIdentifier: "mail", toolName: "studio_send", args: input },
        },
        { kind: "other", title, rawInput: input, locations: [{ path: path.join(root, "a") }] },
        {
          kind: "other",
          title,
          rawInput: {},
          content: [{ type: "diff", path: path.join(root, "a"), newText: "x" }],
        },
      ];
      plan({
        turns: [unclear.map((form, index) => permission({ toolCallId: `u${index}`, ...form }))],
      });
      ask.mockResolvedValue(false);
      await run("Go", crew());
      expect(ask).toHaveBeenCalledTimes(unclear.length);
      expect(answers()).toEqual(unclear.map(() => ({ outcome: "selected", optionId: "no" })));
    });

    it("refuses them too once the session lost its Full access", async () => {
      plan({ turns: [[permission(forms[0])]] });
      getAccess
        .mockImplementationOnce(() => "full")
        .mockImplementation(() => {
          throw new Error("not full access");
        });
      await run("Go", crew());
      expect(answers()).toEqual([{ outcome: "selected", optionId: "no" }]);
    });
  });

  it("runs only a turn that was let through, once", async () => {
    plan({});
    const runner = create();
    await expect(runner.prompt("Hi")).rejects.toThrow("only for a task or message you send");
    await run("Hi", runner);
    await expect(runner.prompt("Again")).rejects.toThrow("only for a task or message you send");
    expect(calls("session/prompt")).toHaveLength(1);
  });

  it("refuses to start without Full access, or when the agent is off or removed", async () => {
    plan({});
    getAccess.mockImplementation(() => {
      throw new Error("not full access");
    });
    await expect(run("Hi")).rejects.toThrow("not full access");
    getAccess.mockReset().mockReturnValue("full");
    stored = { ...agent, enabled: false };
    await expect(run("Hi")).rejects.toThrow("OpenCode is turned off");
    stored = undefined;
    await expect(run("Hi")).rejects.toThrow("no longer in Settings");
    expect(fs.existsSync(env.FAKE_LOG!)).toBe(false);
  });

  it("never runs a program that lies in the workspace", async () => {
    plan({});
    fs.renameSync(path.join(base, "bin"), path.join(root, "bin"));
    env.PATH = `${path.join(root, "bin")}:/usr/bin:/bin`;
    await expect(run("Hi")).rejects.toThrow("can't find the program");
  });

  it("keeps the program for the next message and resumes the conversation after that", async () => {
    plan({ sessionCapabilities: { resume: {} } });
    await run("One");
    await run("Two");
    expect(starts()).toHaveLength(1);
    await closeTaskConnection("t1");
    earlier = "User: One";
    await run("Three");
    expect(starts()).toHaveLength(2);
    expect(calls("session/new")).toHaveLength(1);
    expect(calls("session/resume")[0].params.sessionId).toBe("session-1");
    expect(calls("session/prompt")[2].params.prompt[0].text).toBe("Three");
  });

  it("does not repeat what an agent plays back when it loads a conversation", async () => {
    plan({ load: true, turns: [[say("New")]] });
    saved = "session-0";
    await run("Go on");
    expect(calls("session/load")[0].params.sessionId).toBe("session-0");
    expect(said("assistant_message")).toEqual([{ message: "New" }]);
  });

  it("tells a new conversation what was said, when the old one is gone", async () => {
    plan({ lost: true, sessionCapabilities: { resume: {} } });
    saved = "session-0";
    earlier = "User: Hello\n\nAssistant: Hi";
    await run("Go on");
    const [{ params }] = calls("session/prompt");
    expect(params.prompt[0].text).toContain("Assistant: Hi");
    expect(params.prompt[0].text).toContain("Go on");
    expect(notes().join()).toContain("no longer has the earlier conversation");
    expect(saved).toBe("session-1");
  });

  it("asks for each command and answers only for this once", async () => {
    const command = { kind: "execute", title: "npm test", rawInput: { command: "npm test" } };
    plan({
      turns: [
        [
          // As OpenCode reports it: first without the command.
          tool("tool_call", { kind: "execute", title: "bash", rawInput: { cwd: root } }),
          tool("tool_call_update", { ...command, status: "in_progress" }),
          permission(command),
          tool("tool_call_update", { status: "in_progress" }),
          tool("tool_call_update", {
            status: "completed",
            rawOutput: { output: "ok", metadata: { exit: 0 } },
          }),
          say("Done"),
        ],
      ],
    });
    await run("Test it");
    expect(ask.mock.calls[0][0]).toMatchObject({
      type: "run_command",
      details: { command: "npm test", cwd: root },
    });
    expect(answers()).toEqual([{ outcome: "selected", optionId: "once" }]);
    expect(said("tool_call")).toEqual([
      { tool: "run_command", input: { command: "npm test", cwd: root }, toolUseId: "c1" },
    ]);
    expect(said("command_output").map(({ type }) => type)).toEqual(["start", "stdout", "end"]);
    expect(said("tool_result")[0]).toMatchObject({ success: true, result: { output: "ok" } });
  });

  it("refuses without asking what may never happen, and says so", async () => {
    plan({
      turns: [
        [
          permission({ kind: "execute", rawInput: { command: "sudo rm -rf /" } }),
          permission({
            kind: "read",
            locations: [{ path: path.join(os.homedir(), ".ssh/id_rsa") }],
          }),
          // A file tool that calls its operation a command is still held to the path.
          permission({
            kind: "edit",
            rawInput: { command: "create", path: path.join(os.homedir(), ".ssh/config") },
          }),
        ],
      ],
    });
    await run("Go");
    expect(ask).not.toHaveBeenCalled();
    expect(answers()).toEqual([
      { outcome: "selected", optionId: "no" },
      { outcome: "selected", optionId: "no" },
      { outcome: "selected", optionId: "no" },
    ]);
    expect(notes().filter((note) => note.startsWith("CoWork OS refused"))).toHaveLength(3);
  });

  it("sends an action it can't recognize to the person, and never picks always", async () => {
    plan({
      turns: [
        [
          permission({ title: "Send an invoice", rawInput: { to: "a@b.c" } }),
          permission({ title: "Send an invoice" }, [OPTIONS[0], OPTIONS[2]]),
        ],
      ],
    });
    await run("Go");
    expect(ask.mock.calls[0][0]).toMatchObject({ unrecognized: true, type: "external_service" });
    expect(answers()).toEqual([
      { outcome: "selected", optionId: "once" },
      { outcome: "cancelled" },
    ]);
    expect(notes().join()).toContain("no way to allow Send an invoice just once");
  });

  it("does not judge an action by a path or an address that is only a part of it", async () => {
    const location = [{ path: path.join(root, "run.sh") }];
    plan({
      turns: [
        [
          permission({ kind: "execute", title: "Run the script", locations: location }),
          permission({ kind: "switch_mode", title: "Leave planning", locations: location }),
          permission({
            kind: "fetch",
            title: "Upload",
            locations: location,
            rawInput: { url: "https://example.com" },
          }),
          permission({
            kind: "execute",
            rawInput: { command: "rm", args: ["-rf", "my files"], workdir: "sub" },
          }),
        ],
      ],
    });
    await run("Go");
    expect(ask.mock.calls.map(([question]) => question.unrecognized)).toEqual([
      true,
      true,
      true,
      undefined,
    ]);
    expect(ask.mock.calls[3][0].details).toMatchObject({
      command: 'rm -rf "my files"',
      cwd: path.join(root, "sub"),
    });
  });

  it("refuses an action on more files than it checks", async () => {
    const locations = Array.from({ length: 501 }, (_, i) => ({ path: path.join(root, `${i}`) }));
    plan({ turns: [[permission({ kind: "edit", title: "Rewrite", locations })]] });
    await run("Go");
    expect(ask).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ outcome: "selected", optionId: "no" }]);
    expect(notes().join()).toContain("too many files");
  });

  it("has the rules judge every file of one action", async () => {
    const files = ["a.ts", "infra/main.tf"].map((file) => path.join(root, file));
    const locations = files.map((file) => ({ path: file }));
    plan({ turns: [[permission({ kind: "edit", locations })]] });
    await run("Go");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].details).toMatchObject({ path: files[0], rulePaths: files });
  });

  it("checks where a move goes, and asks when that is not known", async () => {
    const locations = [{ path: path.join(root, "notes.txt") }];
    const hook = path.join(root, ".git/hooks/pre-commit");
    const move = (rawInput: object) =>
      permission({ kind: "move", title: "Move", locations, rawInput });
    plan({
      turns: [
        [
          move({ path: "notes.txt", destination: hook }),
          move({ path: "notes.txt", destination: "b.txt" }),
          move({ path: "notes.txt", somewhere: "b.txt" }),
        ],
      ],
    });
    await run("Go");
    expect(answers().map(({ optionId }) => optionId)).toEqual(["no", "once", "once"]);
    expect(ask.mock.calls.map(([question]) => question.unrecognized)).toEqual([undefined, true]);
    expect(ask.mock.calls[0][0].details.rulePaths).toEqual([
      path.join(root, "notes.txt"),
      path.join(root, "b.txt"),
    ]);
  });

  it("allows a search without a path, unless it may look elsewhere", async () => {
    const search = (rawInput: object) => permission({ kind: "search", title: "Search", rawInput });
    plan({
      turns: [
        [search({ pattern: "\\bTODO", include: "*.ts" }), search({ pattern: "TODO", path: "" })],
      ],
    });
    await run("Go");
    expect(ask).not.toHaveBeenCalled();
    expect(answers().map(({ optionId }) => optionId)).toEqual(["once", "once"]);
    const unclear = [
      { pattern: "/etc/*" },
      { pattern: "{a,/etc}/*" },
      { pattern: "../*" },
      { pattern: "x", directory: "link" },
      { pattern: "x", folders: ["/etc"] },
    ];
    plan({ turns: [unclear.map(search)] });
    await closeTaskConnection("t1");
    await run("Go");
    expect(ask.mock.calls.map(([question]) => question.unrecognized)).toEqual(
      unclear.map(() => true),
    );
  });

  it("tells the history again when the first turn ended before it was sent", async () => {
    plan({ sessionCapabilities: { resume: {} } });
    earlier = "User: Hello";
    const runner = create();
    runner.admitTurn();
    const picture = { type: "image", data: "AA==", mimeType: "image/png" } as const;
    await expect(runner.prompt("Look", [picture])).rejects.toThrow("can't take pictures");
    expect(saved).toBeUndefined();
    await run("Go on", runner);
    expect(calls("session/prompt")[0].params.prompt[0].text).toContain("User: Hello");
    expect(saved).toBe("session-1");
  });

  it("replays the history after a new conversation rejects its first prompt", async () => {
    earlier = "User: Keep the headings";
    plan({ turns: [[{ reject: "Invalid prompt" }]] });
    await expect(run("Revise")).rejects.toThrow("Invalid prompt");
    expect(saved).toBeUndefined();
    plan({ sessionCapabilities: { resume: {} }, turns: [[say("Done")]] });
    await run("Try again");
    expect(calls("session/resume")).toEqual([]);
    expect(calls("session/prompt")[1].params.prompt[0].text).toContain(earlier);
    expect(saved).toBe("session-1");
  });

  it("records the conversation before an accepted turn finishes", async () => {
    plan({ turns: [[say("Working"), { hang: true }]] });
    const runner = create();
    const running = run("Go", runner);
    try {
      await soon(() => expect(saved).toBe("session-1"));
    } finally {
      await runner.cancel();
      await running;
    }
  });

  it("does not turn a missing stop reason into success after partial output", async () => {
    plan({ turns: [[say("Starting"), { stop: null }]] });
    const result = await run("Go");
    expect(
      classifyAcpPromptResult({
        stopReason: result.stopReason,
        assistantText: result.assistantText,
        verifiedArtifactPaths: [],
      }),
    ).toMatchObject({ kind: "failed", failureClass: "contract_error" });
  });

  it("sends nothing to an agent that was turned off while it started", async () => {
    plan({ turns: [[say("Hi")]] });
    const runner = create({
      earlierConversation: () => {
        stored = { ...agent, enabled: false };
        return "";
      },
    });
    await expect(run("Go", runner)).rejects.toThrow("OpenCode is turned off");
    expect(calls("session/prompt")).toEqual([]);
  });

  it("counts silence and a loss of access as no", async () => {
    const step = permission({ kind: "execute", rawInput: { command: "ls" } });
    plan({ turns: [[step, step]] });
    ask.mockRejectedValueOnce(new NobodyAnswered()).mockImplementationOnce(async () => {
      getAccess.mockImplementation(() => {
        throw new Error("narrowed");
      });
      return true;
    });
    await run("Go");
    expect(answers()).toEqual([
      { outcome: "selected", optionId: "no" },
      { outcome: "selected", optionId: "no" },
    ]);
  });

  describe("in Ask for approval", () => {
    /** OpenCode's own list, which takes on the agent CoWork gave it. */
    const modes = (...more: string[]) => ({
      id: "mode",
      name: "Session Mode",
      category: "mode",
      type: "select",
      currentValue: "build",
      options: ["build", ...more].map((value) => ({ value, name: value })),
    });
    const asking = { version: "1.18.20", askFirstMode: true, configOptions: [modes()] };
    const config = () => JSON.parse(starts().at(-1)!.env.OPENCODE_CONFIG_CONTENT);
    const profile = () => config().default_agent as string;
    const shell = { kind: "execute", rawInput: { command: "touch a" } };

    beforeEach(() => {
      getAccess.mockReturnValue("ask");
      env.HOME = base;
    });

    it("gives OpenCode an agent of its own that asks, and uses it before the first message", async () => {
      fs.writeFileSync(path.join(root, "AGENTS.md"), "Use tabs.");
      agent.variables = {
        OPENCODE_CONFIG_CONTENT: JSON.stringify({
          model: "x/y",
          agent: { build: { permission: { "*": "allow" } } },
          instructions: ["mine.md"],
        }),
        OPENCODE_PURE: "",
      };
      plan({
        ...asking,
        turns: [
          [permission(shell), tool("tool_call", { ...shell, status: "completed" }), say("Done")],
        ],
      });
      expect((await run("/deploy now")).assistantText).toBe("Done");
      expect(profile()).toMatch(/^cowork-ask-[0-9a-f]{16}$/);
      expect(config()).toMatchObject({
        model: "x/y",
        agent: { build: {}, [profile()]: { mode: "primary", permission: { task: "deny" } } },
        instructions: ["mine.md", path.join(root, "AGENTS.md")],
      });
      expect(Object.entries(config().agent[profile()].permission)[0]).toEqual(["*", "ask"]);
      expect(starts()[0].env).toMatchObject({
        OPENCODE_DISABLE_PROJECT_CONFIG: "1",
        OPENCODE_PURE: "1",
      });
      expect(calls("session/set_config_option")[0].params).toMatchObject({
        configId: "mode",
        value: profile(),
      });
      // OpenCode would run it as a command, which can use another agent.
      expect(calls("session/prompt")[0].params.prompt[0].text).toMatch(/^The user's message is:/);
      expect(ask.mock.calls[0][2]).toBe("ask");
    });

    it("keeps what the person forbids OpenCode, and asks about what they allow", async () => {
      plan({
        ...asking,
        settings: {
          default_agent: "mine",
          permission: { read: { "*": "allow", "*.env": "deny" }, webfetch: "deny", task: "allow" },
          agent: {
            mine: { permission: { bash: { "*": "allow", "git push*": "deny" } } },
            build: { permission: { edit: "deny" } },
          },
        },
      });
      await run("Go");
      const { permission: rules } = config().agent[profile()];
      expect(rules).toEqual({
        "*": "ask",
        read: { "*": "ask", "*.env": "deny" },
        webfetch: "deny",
        bash: { "*": "ask", "git push*": "deny" },
        task: "deny",
        "plan_*": "deny",
        todowrite: "allow",
        todoread: "allow",
      });
      // The last rule that matches counts.
      expect(Object.keys(rules.bash)).toEqual(["*", "git push*"]);
    });

    it("sends nothing when it can't tell what the person forbids OpenCode", async () => {
      plan({ ...asking, settings: null });
      await expect(run("Go")).rejects.toThrow("which actions its settings forbid");
    });

    it.each([
      [["allow"], { "*": "ask" }],
      [["deny"], { "*": "deny" }],
      [[{ "*": "deny", read: "allow" }], { "*": "deny", read: "ask" }],
      [
        [{ bash: { "rm *": "deny" } }, { bash: "allow" }],
        { bash: { "rm *": "deny", "*": "ask" }, "*": "ask" },
      ],
      [[undefined, { edit: "nonsense" }], { "*": "ask", edit: "ask" }],
    ])("turns the rules %j into ones that never allow", (layers, rules) => {
      expect(rulesThatAsk(layers)).toEqual(rules);
    });

    it.each([
      ["doesn't confirm it", { ...asking, ignoreMode: true }, "did not confirm"],
      ["has no such choice", { version: "1.18.20" }, "did not confirm"],
      ["turns out to be another version", { ...asking, printedVersion: "2.7.0" }, "not in 1.18.20"],
    ])("sends nothing when OpenCode %s", async (_what, fake, problem) => {
      plan(fake);
      await expect(run("Go")).rejects.toThrow(problem);
      expect(calls("session/prompt")).toEqual([]);
    });

    it.each([
      ["1.17.9", "not in 1.17.9. Update it"],
      ["2.6.4", "not in 2.6.4. Update it"],
      ["3.0.0", "not in 3.0.0. Update CoWork OS"],
      ["dev", "could not read its version"],
    ])("doesn't start OpenCode %s", async (version, problem) => {
      plan({ ...asking, version });
      await expect(run("Go")).rejects.toThrow(problem);
      expect(fs.existsSync(env.FAKE_LOG!)).toBe(false);
    });

    describe("with OpenCode 2", () => {
      const second = { ...asking, version: "2.7.0" };
      const rule = (action: string, effect: string, resource = "*") => ({
        action,
        resource,
        effect,
      });
      const rules = () => config().agents[profile()].permissions as ReturnType<typeof rule>[];
      /** The last rule that matches counts. */
      const effectOf = (action: string, resource = "x") => {
        const fits = (pattern: string, value: string) =>
          new RegExp(`^${pattern.replaceAll("*", ".*")}$`).test(value);
        return rules().findLast((one) => fits(one.action, action) && fits(one.resource, resource))
          ?.effect;
      };

      it("asks for what is known to ask, and turns the rest off", async () => {
        fs.writeFileSync(path.join(root, "AGENTS.md"), "Use tabs.");
        // OpenCode 2 doesn't load this folder.
        fs.mkdirSync(path.join(base, ".config", "opencode", "tools"), { recursive: true });
        fs.writeFileSync(path.join(base, ".config", "opencode", "tools", "a.ts"), "");
        agent.variables = {
          OPENCODE_CONFIG_CONTENT: JSON.stringify({
            agents: { mine: {} },
            policies: [rule("experimental.tool.auto", "allow")],
          }),
        };
        plan({
          ...second,
          files: [{ mcp: { servers: { "my mail.x": {} } } }],
          agents: [{ id: "build", permissions: [rule("*", "allow")] }],
          turns: [[permission(shell), say("Done")]],
        });
        expect((await run("Go")).assistantText).toBe("Done");
        expect(ask).toHaveBeenCalledTimes(1);
        for (const action of ["shell", "edit", "read", "websearch", "skill", "my_mail_x_send"]) {
          expect(effectOf(action), action).toBe("ask");
        }
        for (const action of ["execute", "subagent", "browser_open", "opencode_session_rename"]) {
          expect(effectOf(action), action).toBe("deny");
        }
        // Not known to ask, although the person allows everything.
        for (const action of ["cd", "question", "new_tool", "mail_send"]) {
          expect(effectOf(action), action).toBe("deny");
        }
        expect(rules().some(({ effect }) => effect === "allow")).toBe(false);
        expect(config()).toMatchObject({
          agents: { mine: {}, [profile()]: { mode: "primary" } },
          instructions: [path.join(root, "AGENTS.md")],
        });
        expect(config().policies.slice(1)).toEqual([
          rule("experimental.tool.auto", "deny"),
          rule("experimental.permission.save", "deny"),
          rule("plugin.use", "deny"),
        ]);
        expect(starts()[0].env).toMatchObject({ OPENCODE_CONFIG_PROJECT_DISABLE: "1" });
      });

      it("keeps what the person forbids their own agent, in their order", async () => {
        plan({
          ...second,
          files: [{ default_agent: "build" }, { default_agent: "mine" }],
          agents: [
            { id: "build", permissions: [rule("edit", "deny")] },
            {
              id: "mine",
              permissions: [
                rule("*", "allow"),
                rule("shell", "deny"),
                rule("shell", "allow", "git *"),
                rule("shell", "deny", "git push*"),
                rule("read", "deny", "*.secret"),
              ],
            },
          ],
        });
        await run("Go");
        expect(effectOf("edit")).toBe("ask");
        expect(effectOf("shell", "ls")).toBe("deny");
        expect(effectOf("shell", "git status")).toBe("ask");
        expect(effectOf("shell", "git push origin")).toBe("deny");
        expect(effectOf("read", "key.secret")).toBe("deny");
      });

      it("uses the general rules when the person's agent isn't there", async () => {
        plan({ ...second, files: [{ permissions: [rule("shell", "deny")] }] });
        await run("Go");
        expect(effectOf("shell")).toBe("deny");
        expect(effectOf("edit")).toBe("ask");
      });

      it.each([
        ["can't be read", { files: null }, "which actions its settings forbid"],
        ["lose what CoWork adds", { dropsPolicies: true }, "did not take on the settings"],
        [
          "answer for the person",
          { files: [{ policies: [rule("experimental.permission.save", "allow", "shell:*")] }] },
          "a policy that allows experimental.permission.save",
        ],
      ])("doesn't start when its settings %s", async (_what, more, problem) => {
        plan({ ...second, ...more });
        await expect(run("Go")).rejects.toThrow(problem);
        expect(fs.existsSync(env.FAKE_LOG!)).toBe(false);
      });

      it.each([
        ["*", "shell", true],
        ["", "shell", false],
        ["shell", "shell", true],
        ["shell", "shells", false],
        ["mine_*", "mine_*", true],
        ["*e?l", "shell", true],
        ["s*l*x", "shell", false],
        ["e.it", "edit", false],
        [`${"*e".repeat(5_000)}*`, "external_directory", false],
      ])("reads the pattern %.20s against %s", (pattern, action, fits) => {
        expect(covers(pattern, action)).toBe(fits);
      });

      it("refuses a worktree in a protected place without a question", async () => {
        const place = path.join(root, ".git", "hooks");
        const remove = {
          kind: "other",
          title: "opencode_worktree_remove",
          locations: [{ path: place }],
          rawInput: { directory: place },
        };
        plan({ ...second, turns: [[permission(remove)]] });
        await run("Go");
        expect(ask).not.toHaveBeenCalled();
        expect(answers()).toEqual([{ outcome: "selected", optionId: "no" }]);
      });

      it("doesn't take a no for a stopped task", async () => {
        plan({ ...second, turns: [[permission(shell), { stop: "cancelled" }]] });
        ask.mockResolvedValue(false);
        expect(await run("Go")).toMatchObject({ stopReason: "end_turn", lastRequestRefused: true });
      });

      it("shows what a tool for worktrees does, not only its folder", async () => {
        const remove = {
          kind: "other",
          title: "opencode_worktree_remove",
          locations: [{ path: root }],
          rawInput: { directory: root, force: true },
        };
        plan({ ...second, turns: [[permission(remove)]] });
        await run("Go");
        const [question] = ask.mock.calls[0];
        expect(question).toMatchObject({ type: "external_service", unrecognized: true });
        expect(JSON.stringify(question)).toContain("force");
      });
    });

    it("doesn't start beside tools that OpenCode would run without asking", async () => {
      plan(asking);
      const tools = path.join(base, ".config", "opencode", "tools");
      fs.mkdirSync(tools, { recursive: true });
      fs.writeFileSync(path.join(tools, "deploy.ts"), "");
      await expect(run("Go")).rejects.toThrow("without asking");
      expect(fs.existsSync(env.FAKE_LOG!)).toBe(false);
    });

    it.each([
      ["a command", { kind: "execute", rawInput: { command: "rm -r x" } }, "ran rm -r x without"],
      ["a change", { kind: "edit", rawInput: { filePath: "a.txt" } }, "changed a.txt without"],
      ["another tool", { kind: "other", title: "mail_send" }, "used mail_send without"],
    ])("ends the turn after %s nobody was asked about", async (_what, call, problem) => {
      plan({
        ...asking,
        turns: [[tool("tool_call", { ...call, status: "completed" }), { hang: true }]],
      });
      await expect(run("Go")).rejects.toThrow(problem);
      await soon(() => expect(alive(starts()[0].pid)).toBe(false));
    });

    it("says that the turn ended on a no", async () => {
      plan({ ...asking, turns: [[permission(shell)], [permission(shell), permission(shell)]] });
      ask.mockResolvedValue(false);
      const runner = create();
      expect(await run("Go", runner)).toMatchObject({
        assistantText: "",
        lastRequestRefused: true,
      });
      ask.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      expect(await run("Go on", runner)).not.toHaveProperty("lastRequestRefused");
    });

    it("ends the turn after an action the person refused, or a change of its agent", async () => {
      ask.mockResolvedValue(false);
      plan({
        ...asking,
        turns: [
          [permission(shell), tool("tool_call", { ...shell, status: "completed" }), { hang: true }],
        ],
      });
      await expect(run("Go")).rejects.toThrow("without asking");
      const update = { sessionUpdate: "current_mode_update", currentModeId: "build" };
      plan({ ...asking, turns: [[{ update }, { hang: true }]] });
      await expect(run("Go")).rejects.toThrow("changed what it asks about");
    });

    it("lets it read, search and keep its list of steps", async () => {
      plan({
        ...asking,
        turns: [
          [
            tool("tool_call", { kind: "read", toolCallId: "r", status: "completed" }),
            tool("tool_call", { kind: "search", toolCallId: "s", status: "completed" }),
            tool("tool_call", { kind: "other", toolCallId: "t", title: "todowrite" }),
            tool("tool_call_update", { toolCallId: "t", title: "1 todos", status: "completed" }),
            say("Done"),
          ],
        ],
      });
      expect((await run("Go")).assistantText).toBe("Done");
      expect(ask).not.toHaveBeenCalled();
    });

    it("starts the program again when the access changes, and gives it its own agent back", async () => {
      const runner = create();
      plan({ ...asking, sessionCapabilities: { resume: {} } });
      await run("Go", runner);
      const before = profile();
      getAccess.mockReturnValue("full");
      plan({
        sessionCapabilities: { resume: {} },
        configOptions: [{ ...modes(), currentValue: before }],
      });
      await run("Go on", runner);
      expect(starts()).toHaveLength(2);
      expect(starts()[1].env).not.toHaveProperty("OPENCODE_CONFIG_CONTENT");
      expect(calls("session/set_config_option").at(-1)!.params.value).toBe("build");
      getAccess.mockReturnValue("ask");
      plan({ ...asking, sessionCapabilities: { resume: {} } });
      await run("And again", runner);
      expect(profile()).not.toBe(before);
      expect(calls("session/set_config_option").at(-1)!.params.value).toBe(profile());
    });

    it("refuses what a program from Full access asks once the session has to ask first", async () => {
      getAccess.mockReturnValueOnce("full");
      plan({ turns: [[permission(shell)]] });
      await run("Go");
      expect(ask).not.toHaveBeenCalled();
      expect(answers()).toEqual([{ outcome: "selected", optionId: "no" }]);
    });
  });

  it("reports new and changed files", async () => {
    const file = path.join(root, "a.txt");
    const diff = { type: "diff", path: file, newText: "hi" };
    plan({
      turns: [
        [
          tool("tool_call", { kind: "edit", status: "pending", rawInput: {} }),
          tool("tool_call_update", {
            status: "in_progress",
            rawInput: { filePath: file, content: "hi" },
          }),
          permission({ content: [{ ...diff, oldText: "" }] }),
          { write: { path: file, text: "hi" } },
          tool("tool_call_update", { status: "completed", content: [diff] }),
          say("Made a.txt"),
        ],
      ],
    });
    const result = await run("Write it");
    expect(ask.mock.calls[0][0]).toMatchObject({
      type: "workspace_write",
      description: "OpenCode wants to write a.txt.",
      details: {
        approvalPreview: {
          text: `${file}\n\nhi`,
          changes: [{ path: "a.txt", target: file, after: "hi" }],
        },
      },
    });
    expect(said("tool_call")).toEqual([
      { tool: "write_file", input: { path: file, content: "hi" }, toolUseId: "c1" },
    ]);
    expect(said("file_created")).toEqual([{ path: "a.txt" }]);
    expect(result.changedPaths).toEqual([file]);
  });

  describe("for Undo", () => {
    let journal: TurnChangeJournal;
    const file = (name: string) => path.join(root, name);
    const at = (...names: string[]) => names.map((name) => ({ path: file(name) }));
    const undo = () => journal.undo("t1", FIRST_TURN_KEY, [], root);
    const kinds = async () =>
      Object.fromEntries(
        ((await journal.list("t1", [], root))[0]?.files ?? []).map((change) => [
          change.displayPath,
          change.blocked ?? change.kind,
        ]),
      );

    beforeEach(() => {
      journal = new TurnChangeJournal({
        root: path.join(base, "journal"),
        snapshots: new RevisionSnapshotStore(path.join(base, "blobs")),
        trash: async (target) => fs.rmSync(target),
      });
      setActiveTurnChangeJournal(journal);
    });
    afterEach(() => setActiveTurnChangeJournal(null));

    it("keeps files as they were before a patch that only its request names", async () => {
      for (const name of ["a.txt", "b.txt"]) fs.writeFileSync(file(name), "one");
      plan({
        turns: [
          [
            tool("tool_call", { kind: "edit", status: "pending", rawInput: {} }),
            permission({ kind: "edit", locations: at("a.txt", "b.txt", "new.txt") }),
            { write: { path: file("a.txt"), text: "two" } },
            { write: { path: file("new.txt"), text: "hi" } },
            { remove: file("b.txt") },
            tool("tool_call_update", { status: "completed" }),
          ],
        ],
      });
      const result = await run("Patch it");
      expect(said("file_modified")).toEqual([{ path: "a.txt" }]);
      expect(said("file_created")).toEqual([{ path: "new.txt" }]);
      expect(said("file_deleted")).toEqual([{ path: "b.txt" }]);
      expect([...result.changedPaths!].sort()).toEqual([file("a.txt"), file("new.txt")]);
      expect(await kinds()).toEqual({
        "a.txt": "modified",
        "b.txt": "deleted",
        "new.txt": "created",
      });
      expect(await undo()).toMatchObject({ ok: true });
      expect(fs.readdirSync(root).sort()).toEqual(["a.txt", "b.txt"]);
      expect(fs.readFileSync(file("a.txt"), "utf8")).toBe("one");
    });

    it("says so when an agent wrote a file before it told anyone", async () => {
      fs.writeFileSync(file("a.txt"), "one");
      plan({
        turns: [
          [
            { write: { path: file("a.txt"), text: "two" } },
            tool("tool_call", { kind: "edit", status: "pending", locations: at("a.txt") }),
            tool("tool_call_update", { status: "completed" }),
          ],
        ],
      });
      await run("Change it");
      expect(await kinds()).toEqual({ "a.txt": "no_copy" });
      expect(await undo()).toMatchObject({ ok: false });
      expect(fs.readFileSync(file("a.txt"), "utf8")).toBe("two");
    });

    it("records what a stopped turn had already changed, and nothing for a no", async () => {
      for (const name of ["a.txt", "no.txt"]) fs.writeFileSync(file(name), "one");
      const second = { toolCallId: "c2", kind: "edit", locations: at("no.txt") };
      plan({
        turns: [
          [
            permission({ kind: "edit", locations: at("a.txt") }),
            { write: { path: file("a.txt"), text: "half" } },
            permission(second),
            say("Working"),
            { hang: true },
          ],
        ],
      });
      ask.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      const runner = create();
      const running = run("Go", runner);
      await soon(() => expect(said("llm_streaming").length).toBeGreaterThan(0));
      await runner.cancel();
      await running;
      expect(await kinds()).toEqual({ "a.txt": "modified" });
      expect(await undo()).toMatchObject({ ok: true });
      expect(fs.readFileSync(file("a.txt"), "utf8")).toBe("one");
    });

    it("has OpenCode ask before it changes a file, and lifts nothing the person forbids", async () => {
      agent.variables = {
        OPENCODE_CONFIG_CONTENT: JSON.stringify({ model: "x/y", agent: { build: { top_p: 1 } } }),
      };
      plan({
        version: "1.18.20",
        settings: {
          permission: { edit: { "*": "allow", "*.env": "deny" } },
          agent: { build: { top_p: 1 }, helper: { mode: "subagent" } },
        },
      });
      await run("Go");
      expect(JSON.parse(starts()[0].env.OPENCODE_CONFIG_CONTENT)).toEqual({
        model: "x/y",
        agent: { build: { top_p: 1, permission: { edit: { "*": "ask", "*.env": "deny" } } } },
      });
    });

    it.each([
      ["OpenCode 2", { version: "2.0.3" }],
      ["an older OpenCode", { version: "1.2.0" }],
      ["settings it can't read", { version: "1.18.20", settings: null }],
    ])("starts %s as it is", async (_name, more) => {
      plan({ ...more, turns: [[say("Done")]] });
      expect((await run("Go")).assistantText).toBe("Done");
      expect(starts()[0].env).not.toHaveProperty("OPENCODE_CONFIG_CONTENT");
    });
  });

  it("recognizes its folder when the agent names it by its real path", async () => {
    const file = path.join(root, "a.txt");
    const link = path.join(base, "link");
    fs.symlinkSync(root, link);
    root = link;
    plan({
      turns: [
        [
          permission({ kind: "edit", locations: [{ path: file }] }),
          { write: { path: file, text: "hi" } },
          tool("tool_call", { kind: "edit", status: "completed", locations: [{ path: file }] }),
        ],
      ],
    });
    const result = await run("Write it");
    expect(ask.mock.calls[0][0]).toMatchObject({
      type: "workspace_write",
      description: "OpenCode wants to change a.txt.",
    });
    expect(result.changedPaths).toEqual([path.join(link, "a.txt")]);
  });

  it("uses the chosen model, and goes back to the agent's own when the choice is dropped", async () => {
    plan({ configOptions: [model("small")] });
    choices = { model: "big" };
    await run("One");
    await run("Two");
    choices = {};
    await run("Three");
    expect(calls("session/set_config_option").map(({ params }) => params.value)).toEqual([
      "big",
      "small",
    ]);
    choices = { model: "gone" };
    await run("Four");
    expect(notes().join()).toContain("no longer offers Model: gone");
  });

  it("sets an option that appears only with the chosen model", async () => {
    const effort = { ...model("small"), id: "effort", name: "Effort", category: "thought_level" };
    agent.options = [
      {
        id: "model",
        kind: "model",
        current: "small",
        name: "Model",
        values: model("small").options,
      },
    ];
    agent.modelOptions = [
      {
        model: "big",
        options: [
          {
            id: "effort",
            kind: "thought_level",
            current: "small",
            name: "Effort",
            values: effort.options,
          },
        ],
      },
    ];
    plan({ configOptions: [model("small")], optionsWith: { big: [effort] } });
    choices = { model: "big", effort: "big" };
    await run("One");
    expect(calls("session/set_config_option").map(({ params }) => params.configId)).toEqual([
      "model",
      "effort",
    ]);
    expect(notes().join()).not.toContain("no longer offers");
    choices = { model: "big" };
    await run("Reset effort");
    expect(calls("session/set_config_option").at(-1)?.params).toMatchObject({
      configId: "effort",
      value: "small",
    });
    choices = { model: "small", speed: "fast" };
    await run("Two");
    expect(notes().join()).toContain("no longer offers speed: fast");
  });

  it("leaves the agent's own mode alone", async () => {
    plan({
      configOptions: [
        { ...model("ask"), id: "mode", category: "mode" },
        { ...model("ask"), id: "approval", category: "_approval" },
      ],
    });
    choices = { mode: "big", approval: "big" };
    await run("One");
    expect(calls("session/set_config_option")).toEqual([]);
  });

  it("sets a model of the older kind", async () => {
    const availableModels = [{ modelId: "m1", name: "One" }, { modelId: "m2" }];
    plan({ models: { availableModels, currentModelId: "m1" } });
    choices = { model: "m2" };
    await run("One");
    expect(calls("session/set_model")[0].params).toEqual({ sessionId: "session-1", modelId: "m2" });
  });

  it("ends a stopped turn politely and keeps the conversation", async () => {
    plan({ turns: [[say("Working"), { hang: true }], [say("Back")]] });
    const runner = create();
    const running = run("Go", runner);
    await soon(() => expect(said("llm_streaming").length).toBeGreaterThan(0));
    await runner.cancel();
    expect(await running).toMatchObject({ assistantText: "Working", stopReason: "cancelled" });
    expect(calls("session/cancel")).toHaveLength(1);
    expect((await run("Again", runner)).assistantText).toBe("Back");
    expect(starts()).toHaveLength(1);
  });

  it("ends a program that ignores Stop or falls silent", async () => {
    plan({ turns: [[say("Working"), { deaf: true }]] });
    const runner = create({ timeouts: { cancelMs: 50 } });
    const running = run("Go", runner);
    await soon(() => expect(said("llm_streaming").length).toBeGreaterThan(0));
    await runner.cancel();
    expect((await running).stopReason).toBe("cancelled");
    await soon(() => expect(alive(starts()[0].pid)).toBe(false));
    const silent = create({ timeouts: { idleMs: 300 } });
    await expect(run("Go", silent)).rejects.toThrow("stopped responding");
  });

  it("stops everything of an agent that is turned off", async () => {
    plan({ turns: [[say("Working"), { hang: true }]] });
    const running = run("Go");
    const refused = expect(running).rejects.toThrow("OpenCode is turned off");
    await soon(() => expect(said("llm_streaming").length).toBeGreaterThan(0));
    stored = { ...agent, enabled: false };
    await closeAgentConnections("a1");
    await refused;
    expect(alive(starts()[0].pid)).toBe(false);
  });

  it("explains a crash, a missing sign-in and a program that can't start", async () => {
    plan({ turns: [[say("Working"), { exit: 1 }]] });
    await expect(run("Go")).rejects.toThrow("stopped before it finished");
    expect(said("assistant_message")).toEqual([{ message: "Working" }]);
    plan({ needsSignIn: true });
    saved = undefined;
    await expect(run("Go")).rejects.toThrow(/isn't signed in.*code ABCD/);
    plan({ crash: "bad config token=sk-ant-REDACTED" });
    const failure = await run("Go").catch((error: Error) => error.message);
    expect(failure).toContain("bad config");
    expect(failure).not.toContain("sk-ant-api03");
    plan({ protocolVersion: 2 });
    await expect(run("Go")).rejects.toThrow("another version of the Agent Client Protocol");
  });

  it("skips lines that are not messages", async () => {
    plan({ turns: [[{ raw: "warning: hello\n[1]\n" }, say("Fine")]] });
    expect((await run("Go")).assistantText).toBe("Fine");
  });

  describe("the check", () => {
    const check = (signInWith?: string) =>
      checkAgent(agent, { env, locate: { homedir: base }, signInWith });

    it("discovers options of a selected model without sending a prompt", async () => {
      const effort = { ...model("small"), id: "effort", category: "thought_level" };
      plan({ configOptions: [model("small")], optionsWith: { big: [effort] } });
      const result = await checkAgent(agent, { env, locate: { homedir: base }, model: "big" });
      expect(result.options?.map((o) => o.id)).toEqual(["model", "effort"]);
      expect(calls("session/prompt")).toEqual([]);
    });

    it("reads the version and models in an empty folder, sends nothing and cleans up", async () => {
      plan({
        configOptions: [model("small"), { ...model("a"), id: "mode", category: "mode" }],
        sessionCapabilities: { close: {}, delete: {} },
      });
      const { status, options } = await check();
      expect(status).toMatchObject({ state: "ready", version: "9.8.7" });
      expect(options?.map(({ id, current }) => [id, current])).toEqual([["model", "small"]]);
      expect(calls("session/prompt")).toEqual([]);
      expect(calls("session/close")).toHaveLength(1);
      expect(calls("session/delete")).toHaveLength(1);
      const [start] = starts();
      expect(start.cwd).not.toBe(root);
      expect(fs.existsSync(start.cwd)).toBe(false);
      expect(alive(start.pid)).toBe(false);
    });

    it("offers the agent's ways to sign in, and signs in only where it does that itself", async () => {
      plan({
        needsSignIn: true,
        authMethods: [
          { id: "browser", name: "Log in" },
          { id: "setup", name: "Set up", type: "terminal", args: ["--setup"] },
          { id: "opencode-login", name: "Login with opencode" },
        ],
      });
      const { status, options } = await check();
      expect(status).toMatchObject({
        state: "sign_in",
        message: "Authentication required: code ABCD",
        signIn: [
          { id: "browser", name: "Log in" },
          { id: "setup", command: "opencode acp --setup" },
          { id: "opencode-login", command: "opencode auth login" },
        ],
      });
      expect(options).toBeUndefined();
      expect((await check("browser")).status.state).toBe("ready");
      expect((await check("setup")).status.state).toBe("failed");
      expect(calls("authenticate").map(({ params }) => params.methodId)).toEqual(["browser"]);
    });

    it("shows a terminal sign-in that is described the older way", async () => {
      const offer = (command: string, args: string[]) => ({
        id: command,
        name: "Log in",
        _meta: { "terminal-auth": { command, args, label: "Log in" } },
      });
      plan({
        needsSignIn: true,
        authMethods: [
          offer("/opt/tools/opencode", ["login"]),
          offer("/opt/tools/helper", ["--login"]),
          offer("/Applications/My Tools/helper", ["login"]),
          offer("/opt/tools/opencode", ["a b"]),
        ],
      });
      expect((await check()).status.signIn.map(({ command }) => command)).toEqual([
        "opencode login",
        "/opt/tools/helper --login",
        "'/Applications/My Tools/helper' login",
        "opencode 'a b'",
      ]);
      const windows = (command: string, args: string[]) =>
        olderTerminalCommand("goose", { command, args }, true);
      expect(windows("C:\\Tools\\goose.exe", ["login"])).toBe("goose login");
      expect(windows("C:\\My Tools\\node.exe", ["C:\\a b\\cli.js", "login"])).toBe(
        '"C:\\My Tools\\node.exe" "C:\\a b\\cli.js" login',
      );
      expect(windows("C:\\Tools\\x.exe", ["%PATH%"])).toBe("");
      expect(olderTerminalCommand("goose", { command: "goose", args: ["it's"] }, false)).toBe(
        "goose 'it'\\''s'",
      );
      expect(olderTerminalCommand("goose", { command: "goose", args: ["a\nb"] }, false)).toBe("");
    });

    it("says when the program is not there", async () => {
      env.PATH = "/usr/bin:/bin";
      expect((await check()).status.state).toBe("not_installed");
    });
  });
});
