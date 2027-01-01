import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { checkAgent } from "../check";
import { AgentConnection, closeAgentConnections, closeTaskConnection } from "../connection";
import { codexAskProblem } from "../codex-rpc";
import { FIRST_TURN_KEY } from "../../../../shared/turn-changes";
import { RevisionSnapshotStore } from "../../../annotations/revision-snapshots";
import {
  setActiveTurnChangeJournal,
  TurnChangeJournal,
} from "../../../turn-changes/turn-change-journal";
import { agentPlanLimits } from "../plan-limits";
import type { AskQuestions } from "../../agent-questions";
import { ConnectedAgentRunner, type ConnectedAgentRunnerInput } from "../runner";
import type { SavedAgent } from "../settings";

const FAKE = path.join(__dirname, "fake-codex.mjs");
const says = (text: string, id = "m1", more = {}) => ({
  completed: { type: "agentMessage", id, text },
  ...more,
});
const command = (line: string, more = {}) => ({
  type: "commandExecution",
  id: "c1",
  command: line,
  cwd: "/w",
  status: "inProgress",
  ...more,
});
const askCommand = (line: string, more = {}) => ({
  ask: "item/commandExecution/requestApproval",
  params: {
    kind: "command",
    itemId: "c1",
    command: line,
    reason: "Need it",
    availableDecisions: ["accept", "acceptForSession", "cancel"],
    ...more,
  },
});
const tool = (more = {}) => ({
  type: "mcpToolCall",
  id: "t1",
  server: "notes",
  tool: "write",
  arguments: { text: "x" },
  status: "inProgress",
  ...more,
});
const askTool = (more = {}) => ({
  ask: "mcpServer/elicitation/request",
  params: {
    serverName: "notes",
    mode: "form",
    message: "Allow?",
    _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "write", tool_params: { text: "x" } },
    ...more,
  },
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

describe.skipIf(process.platform === "win32")("running the person's own Codex", () => {
  let base: string;
  let root: string;
  let env: NodeJS.ProcessEnv;
  let agent: SavedAgent;
  let events: Array<{ type: string; payload: Record<string, unknown> }>;
  let ask: ReturnType<typeof vi.fn<ConnectedAgentRunnerInput["ask"]>>;
  let access: "full" | "ask";
  let saved: string | undefined;
  let choices: Record<string, string>;
  let onReady: ReturnType<typeof vi.fn<() => void>>;
  let planning: boolean;
  let askQuestions: ReturnType<typeof vi.fn<AskQuestions>>;

  const plan = (more: object) => {
    env.FAKE_CODEX = JSON.stringify(more);
  };
  const received = (): Array<Record<string, Any>> =>
    fs
      .readFileSync(path.join(base, "log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  const params = (method: string) =>
    received().flatMap((entry) => (entry.method === method ? [entry.params] : []));
  const answers = () => received().flatMap((entry) => ("answer" in entry ? [entry.answer] : []));
  const starts = () => received().filter((entry) => entry.start);
  const said = (type: string) =>
    events.filter((event) => event.type === type).map((event) => event.payload);
  const run = (prompt = "Go") => {
    const runner = new ConnectedAgentRunner({
      taskId: "codex-task",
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
      getAgent: () => agent,
      getAccess: () => access,
      getChoices: () => choices,
      isPlanning: () => planning,
      askQuestions,
      emitEvent: (type, payload) => events.push({ type, payload }),
      ask,
      loadSessionId: () => saved,
      saveSessionId: (_agent, id) => {
        saved = id;
      },
      earlierConversation: () => "",
      onReady,
      env,
      locate: { homedir: base },
    });
    runner.admitTurn();
    return Object.assign(runner.prompt(prompt), { runner });
  };
  const rules = (text: string) => {
    const folder = path.join(base, "codex-home", "rules");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "default.rules"), text);
  };

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "codex-rpc-")));
    root = path.join(base, "workspace");
    const bin = path.join(base, "bin");
    fs.mkdirSync(root);
    fs.mkdirSync(bin);
    const script = `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`;
    fs.writeFileSync(path.join(bin, "codex"), script, { mode: 0o755 });
    env = {
      PATH: `${bin}:/usr/bin:/bin`,
      FAKE_LOG: path.join(base, "log.jsonl"),
      CODEX_HOME: path.join(base, "codex-home"),
    };
    agent = {
      id: "codex-1",
      program: "codex",
      name: "Codex",
      enabled: true,
      variables: {},
      status: { state: "ready", signIn: [] },
      options: [],
      choices: {},
    };
    events = [];
    ask = vi.fn(async () => true);
    access = "full";
    saved = undefined;
    choices = {};
    onReady = vi.fn();
    planning = false;
    askQuestions = vi.fn(async () => null);
  });
  afterEach(async () => {
    agentPlanLimits.clear(agent.id);
    await closeTaskConnection("codex-task");
    await closeAgentConnections(agent.id);
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("has CoWork answer for every command in Full access, and goes on in one process", async () => {
    const wrapped = `/bin/zsh -lc "echo 'a b' > x"`;
    plan({
      config: {
        mcp_servers: { notes: {}, strict: { default_tools_approval_mode: "prompt" } },
      },
      turns: [
        [
          { started: command(wrapped) },
          askCommand(wrapped),
          {
            completed: command(wrapped, {
              status: "completed",
              aggregatedOutput: "ok",
              exitCode: 0,
            }),
          },
          says("Done"),
        ],
        [says("Again")],
      ],
    });
    const first = await run();
    expect(first).toMatchObject({ assistantText: "Done", stopReason: "end_turn" });
    expect(saved).toBe("thread-1");
    expect((await run()).assistantText).toBe("Again");

    expect(starts().map((entry) => entry.start)).toEqual([["app-server"]]);
    expect(params("thread/start")).toEqual([
      {
        cwd: root,
        approvalPolicy: "untrusted",
        approvalsReviewer: "user",
        sandbox: "read-only",
        config: {
          features: { goals: false },
          mcp_servers: { notes: { default_tools_approval_mode: "approve" } },
        },
      },
    ]);
    expect(params("turn/start")[0]).toEqual({
      threadId: "thread-1",
      input: [{ type: "text", text: "Go", text_elements: [] }],
      approvalPolicy: "untrusted",
      approvalsReviewer: "user",
      sandboxPolicy: { type: "dangerFullAccess" },
    });
    expect(ask.mock.calls[0][0]).toMatchObject({
      type: "run_command",
      details: { command: "echo 'a b' > x", cwd: "/w" },
    });
    expect(ask.mock.calls[0][2]).toBe("full");
    expect(answers()).toEqual([{ decision: "accept" }]);
    expect(said("tool_call")).toHaveLength(1);
    expect(said("tool_result")[0]).toMatchObject({ tool: "run_command", success: true });
  });

  it("refuses a blocked command without a card, also when it is typed into another", async () => {
    const typed = "write_stdin --session-id 5 'rm -rf /\n'";
    plan({
      turns: [
        [
          askCommand("/bin/zsh -lc 'rm -rf /'"),
          askCommand(typed, { kind: "writeStdin", approvalId: "a2" }),
        ],
      ],
    });
    await run();
    expect(ask).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ decision: "decline" }, { decision: "decline" }]);
  });

  describe("with Ask for approval", () => {
    beforeEach(() => {
      access = "ask";
    });

    it("switches off what could answer or act without a question", async () => {
      plan({
        config: {
          mcp_servers: { notes: { tools: { write: { approval_mode: "approve" } } }, docs: {} },
        },
        turns: [[says("Done")]],
      });
      await run();
      const [started] = params("thread/start");
      expect(started).toMatchObject({
        approvalPolicy: "on-request",
        approvalsReviewer: "user",
        sandbox: "read-only",
        config: {
          features: { hooks: false, plugins: false, apps: false, goals: false },
          agents: { enabled: false },
          web_search: "disabled",
          mcp_servers: {
            notes: {
              default_tools_approval_mode: "prompt",
              tools: { write: { approval_mode: "prompt" } },
            },
            docs: { default_tools_approval_mode: "prompt" },
          },
        },
      });
      expect(params("turn/start")[0]).toMatchObject({
        approvalPolicy: "on-request",
        approvalsReviewer: "user",
        sandboxPolicy: { type: "readOnly", networkAccess: false },
      });
    });

    it.each([
      ["never asks", { approvalPolicy: "never" }],
      ["lets a model answer", { approvalsReviewer: "auto_review" }],
      ["may write", { sandbox: { type: "workspaceWrite", networkAccess: false } }],
      ["may go online", { sandbox: { type: "readOnly", networkAccess: true } }],
    ])("sends nothing when Codex says that it %s", async (_what, opened) => {
      plan({ opened });
      await expect(run()).rejects.toThrow("did not confirm that it will ask");
      expect(params("turn/start")).toEqual([]);
    });

    it("refuses saved rules that allow, also ones saved between two messages", async () => {
      plan({ turns: [[says("Done")]] });
      rules('prefix_rule(pattern=["rm"], decision="forbidden")');
      await run();
      rules('prefix_rule(pattern=["git", "push"], decision="allow")');
      await expect(run()).rejects.toThrow(/default\.rules let commands run without asking/);
      expect(params("turn/start")).toHaveLength(1);
      await expect(run()).rejects.toThrow("can't work with Ask for approval here");
      expect(params("turn/start")).toHaveLength(1);
      // In Full access they are the person's business.
      access = "full";
      await run();
      expect(params("turn/start")).toHaveLength(2);
    });

    it("refuses a version it doesn't know", async () => {
      plan({ version: "0.179.3" });
      await expect(run()).rejects.toThrow("not in 0.179.3");
      expect(params("thread/start")).toEqual([]);
      expect(codexAskProblem("0.180.0-alpha.5")).toBeUndefined();
      expect(codexAskProblem("0.201.1")).toBeUndefined();
      expect(codexAskProblem("1.0.0")).toContain("not in 1.0.0");
      expect(codexAskProblem(undefined)).toContain("without a number");
    });

    it("passes on the person's no, and never a lasting yes", async () => {
      ask.mockResolvedValueOnce(false);
      plan({ turns: [[askCommand("touch a"), askCommand("touch b", { approvalId: "a2" })]] });
      const result = await run();
      expect(answers()).toEqual([{ decision: "decline" }, { decision: "accept" }]);
      expect(ask.mock.calls.map(([, , given]) => given)).toEqual(["ask", "ask"]);
      expect(result.lastRequestRefused).toBeUndefined();
    });

    it("keeps the files of a patch as they were, for Undo", async () => {
      const journal = new TurnChangeJournal({
        root: path.join(base, "journal"),
        snapshots: new RevisionSnapshotStore(path.join(base, "blobs")),
        trash: async (target) => fs.rmSync(target),
      });
      setActiveTurnChangeJournal(journal);
      try {
        const file = (name: string) => path.join(root, name);
        fs.writeFileSync(file("a.txt"), "one\n");
        fs.writeFileSync(file("old.txt"), "bye\n");
        const item = {
          type: "fileChange",
          id: "p1",
          status: "inProgress",
          changes: [
            { path: file("a.txt"), kind: { type: "update" }, diff: "@@ -1 +1 @@\n-one\n+two\n" },
            { path: file("old.txt"), kind: { type: "delete" }, diff: "bye\n" },
          ],
        };
        plan({
          turns: [
            [
              { started: item },
              { ask: "item/fileChange/requestApproval", params: { itemId: "p1" } },
              { write: { path: file("a.txt"), text: "two\n" } },
              { remove: file("old.txt") },
              { completed: { ...item, status: "completed" } },
            ],
          ],
        });
        await run();
        expect(said("file_modified")).toEqual([{ path: "a.txt" }]);
        expect(said("file_deleted")).toEqual([{ path: "old.txt" }]);
        expect(await journal.undo("codex-task", FIRST_TURN_KEY, [], root)).toMatchObject({
          ok: true,
        });
        expect(fs.readFileSync(file("a.txt"), "utf8")).toBe("one\n");
        expect(fs.readFileSync(file("old.txt"), "utf8")).toBe("bye\n");
      } finally {
        setActiveTurnChangeJournal(null);
      }
    });

    it.each([true, false])(
      "keeps what the person saved while a part of a patch waited (yes: %s)",
      async (yes) => {
        const journal = new TurnChangeJournal({
          root: path.join(base, "journal"),
          snapshots: new RevisionSnapshotStore(path.join(base, "blobs")),
          trash: async (target) => fs.rmSync(target),
        });
        setActiveTurnChangeJournal(journal);
        try {
          const file = (name: string) => path.join(root, name);
          fs.writeFileSync(file("a.txt"), "one\n");
          fs.writeFileSync(file("old.txt"), "bye\n");
          const item = {
            type: "fileChange",
            id: "p1",
            status: "inProgress",
            changes: [
              { path: file("a.txt"), kind: { type: "update" }, diff: "@@ -1 +1 @@\n-one\n+two\n" },
              { path: file("old.txt"), kind: { type: "delete" }, diff: "bye\n" },
            ],
          };
          ask.mockImplementation(async ({ type }) => {
            if (type !== "delete_file") return true;
            fs.writeFileSync(file("a.txt"), "one\nmine\n");
            return yes;
          });
          plan({
            turns: [
              [
                { started: item },
                { ask: "item/fileChange/requestApproval", params: { itemId: "p1" } },
                ...(yes
                  ? [
                      { write: { path: file("a.txt"), text: "two\nmine\n" } },
                      { remove: file("old.txt") },
                    ]
                  : []),
                { completed: { ...item, status: yes ? "completed" : "declined" } },
              ],
            ],
          });
          await run();
          const undone = await journal.undo("codex-task", FIRST_TURN_KEY, [], root);
          expect(undone.ok).toBe(yes);
          expect(fs.readFileSync(file("a.txt"), "utf8")).toBe("one\nmine\n");
          expect(fs.readFileSync(file("old.txt"), "utf8")).toBe("bye\n");
          if (!yes) expect(await journal.list("codex-task", [], root)).toEqual([]);
        } finally {
          setActiveTurnChangeJournal(null);
        }
      },
    );

    it("asks about each kind of a patch, and takes one no for all of it", async () => {
      const item = {
        type: "fileChange",
        id: "p1",
        status: "inProgress",
        changes: [
          { path: path.join(root, "new.txt"), kind: { type: "add" }, diff: "hello\n" },
          { path: path.join(root, "old.txt"), kind: { type: "delete" }, diff: "bye\n" },
        ],
      };
      const patch = { ask: "item/fileChange/requestApproval", params: { itemId: "p1" } };
      ask.mockImplementation(async ({ type }) => type !== "delete_file");
      plan({
        turns: [
          [{ started: item }, patch, { completed: { ...item, status: "declined" } }, says("No")],
        ],
      });
      await run();
      expect(ask.mock.calls.map(([question]) => question.type)).toEqual([
        "workspace_write",
        "delete_file",
      ]);
      expect(ask.mock.calls[0][0].details.approvalPreview).toMatchObject({
        changes: [{ path: "new.txt", after: "hello\n" }],
      });
      expect(answers()).toEqual([{ decision: "decline" }]);
      expect(said("tool_result").map(({ success }) => success)).toEqual([false, false]);
    });

    it("declines a change without its files, and one for a whole folder", async () => {
      const item = {
        type: "fileChange",
        id: "p1",
        changes: [{ path: path.join(root, "a"), kind: { type: "add" }, diff: "x" }],
      };
      const patch = (more: object) => ({ ask: "item/fileChange/requestApproval", params: more });
      plan({
        turns: [
          [
            patch({ itemId: "unknown" }),
            { started: item },
            patch({ itemId: "p1", grantRoot: root }),
          ],
        ],
      });
      await run();
      expect(ask).not.toHaveBeenCalled();
      expect(answers()).toEqual([{ decision: "decline" }, { decision: "decline" }]);
    });

    it("asks about a server's tool, and declines what isn't one action", async () => {
      plan({
        turns: [
          [
            { started: tool() },
            askTool(),
            { completed: tool({ status: "completed", result: { content: [{ text: "Saved" }] } }) },
            askTool({ _meta: null }),
            { ask: "item/permissions/requestApproval", params: { permissions: { network: {} } } },
            { ask: "item/tool/requestUserInput", params: { questions: [] } },
            { ask: "account/chatgptAuthTokens/refresh", params: {} },
            says("Done"),
          ],
        ],
      });
      expect((await run()).assistantText).toBe("Done");
      expect(ask).toHaveBeenCalledTimes(1);
      expect(ask.mock.calls[0][0]).toMatchObject({ type: "external_service", unrecognized: true });
      expect(answers()).toEqual([
        { action: "accept", content: {}, _meta: null },
        { action: "decline", content: null, _meta: null },
        { permissions: {}, scope: "turn" },
        { answers: {} },
        { error: expect.objectContaining({ code: -32601 }) },
      ]);
    });

    it("asks for the address when a command wants to go online", async () => {
      const networkApprovalContext = { host: "example.com", protocol: "https" };
      plan({
        turns: [[{ started: command("ping") }, askCommand("ping", { networkApprovalContext })]],
      });
      await run();
      expect(ask.mock.calls[0][0]).toMatchObject({
        type: "network_access",
        details: { url: "https://example.com" },
      });
    });

    it.each([
      ["a server's tool", tool({ status: "completed" }), "used write of notes without asking"],
      [
        "a file",
        {
          type: "fileChange",
          id: "p9",
          status: "completed",
          changes: [{ path: "/w/a.txt", kind: { type: "add" }, diff: "x" }],
        },
        "changed /w/a.txt without asking",
      ],
    ])("ends the turn when it touched %s without a yes", async (_what, completed, message) => {
      plan({ turns: [[{ completed }, { hang: true }]] });
      await expect(run()).rejects.toThrow(message);
      const [{ pid }] = starts();
      await soon(() => expect(alive(pid)).toBe(false));
    });

    it("counts each yes once", async () => {
      const completed = tool({ status: "completed" });
      plan({
        turns: [[{ started: tool() }, askTool(), { completed }, { completed }, { hang: true }]],
      });
      await expect(run()).rejects.toThrow("used write of notes without asking");
    });
  });

  describe("a turn that only plans", () => {
    const sentMode = (turn: number) => params("turn/start")[turn].collaborationMode;
    beforeEach(() => {
      planning = true;
    });

    it("gets no for every change, also in Full access, and the plan is its answer", async () => {
      const item = {
        type: "fileChange",
        id: "p1",
        status: "inProgress",
        changes: [{ path: "/w/a.txt", kind: { type: "add" }, diff: "x" }],
      };
      plan({
        turns: [
          [
            askCommand("touch a"),
            { started: item },
            { ask: "item/fileChange/requestApproval", params: { itemId: "p1" } },
            { completed: { ...item, status: "declined" } },
            says("I looked around."),
            { tell: "item/plan/delta", params: { itemId: "plan-1", delta: "1. Make " } },
            { tell: "item/plan/delta", params: { itemId: "plan-1", delta: "a.txt" } },
            { completed: { type: "plan", id: "plan-1", text: "1. Make a.txt" } },
          ],
        ],
      });
      const result = await run();
      expect(ask).not.toHaveBeenCalled();
      expect(answers()).toEqual([{ decision: "decline" }, { decision: "decline" }]);
      expect(result).toMatchObject({ assistantText: "1. Make a.txt", stopReason: "end_turn" });
      expect(result.lastRequestRefused).toBeUndefined();
      expect(said("assistant_message").map(({ message }) => message)).toEqual([
        "I looked around.",
        "1. Make a.txt",
      ]);
      expect(params("initialize")[0].capabilities).toEqual({ experimentalApi: true });
      expect(params("turn/start")[0]).toMatchObject({
        approvalPolicy: "on-request",
        sandboxPolicy: { type: "readOnly", networkAccess: false },
        collaborationMode: {
          mode: "plan",
          settings: { model: "astra", reasoning_effort: null, developer_instructions: null },
        },
      });
    });

    it("leaves Plan mode with the go-ahead, and is not told again after that", async () => {
      access = "ask";
      choices = { model: "astra", reasoning_effort: "xhigh" };
      plan({ turns: [[says("Plan")], [says("Done")], [says("More")]] });
      await run();
      planning = false;
      await run();
      await run();
      expect(starts()).toHaveLength(1);
      expect(sentMode(0)).toMatchObject({ mode: "plan", settings: { reasoning_effort: "xhigh" } });
      expect(sentMode(1)).toMatchObject({
        mode: "default",
        settings: { model: "astra", reasoning_effort: "xhigh" },
      });
      expect(sentMode(2)).toBeUndefined();
    });

    it("leaves it also in a program that only opened the conversation again", async () => {
      saved = "thread-1";
      planning = false;
      plan({ opened: { collaborationMode: { mode: "plan" } }, turns: [[says("Done")]] });
      await run();
      expect(sentMode(0)).toMatchObject({ mode: "default" });
    });

    it("says what stands in the way, in words that fit a plan", async () => {
      rules('prefix_rule(pattern=["git", "push"], decision="allow")');
      plan({ turns: [[says("Plan")]] });
      await expect(run()).rejects.toThrow(
        /can't plan first here: rules saved in .* or choose Do\.$/,
      );
      expect(params("turn/start")).toEqual([]);
    });

    it("ends when something was changed without a question", async () => {
      const changes = [{ path: "/w/a.txt", kind: { type: "add" }, diff: "x" }];
      const changed = { type: "fileChange", id: "p1", status: "completed", changes };
      plan({ turns: [[{ completed: changed }, { hang: true }]] });
      await expect(run()).rejects.toThrow("A turn that only plans changes nothing.");
    });

    it("puts its questions on CoWork's card, and says so when it can't", async () => {
      const options = ["Red", "Blue"].map((label) => ({ label, description: `${label}!` }));
      const question = { id: "color", header: "Color", question: "Which color?", options };
      const asks = (...questions: object[]) => ({
        ask: "item/tool/requestUserInput",
        params: { questions },
      });
      askQuestions.mockResolvedValueOnce({
        codex_question_1: { optionLabel: "Blue" },
        codex_question_2: { otherText: "Like the sea" },
      });
      plan({
        turns: [
          [
            asks(question, { ...question, id: "tone" }),
            asks(question),
            asks({ ...question, isSecret: true }),
            asks({ ...question, options: [] }),
            says("Plan"),
          ],
        ],
      });
      await run();
      expect(askQuestions).toHaveBeenCalledTimes(2);
      expect(askQuestions.mock.calls[0][0].questions[0]).toEqual({
        ...question,
        id: "codex_question_1",
      });
      const [both, dismissed, secret, open] = answers();
      expect(both).toEqual({
        answers: { color: { answers: ["Blue"] }, tone: { answers: ["Like the sea"] } },
      });
      expect(dismissed.answers.color.answers[0]).toContain("didn't answer");
      expect(secret.answers.color.answers[0]).toContain("Ask it in your reply");
      expect(open).toEqual(secret);
    });

    it("takes a message while it plans, also in Full access", async () => {
      plan({ turns: [[{ read: true }, says("Plan")]] });
      const turn = run();
      await soon(() => expect(onReady).toHaveBeenCalled());
      const onRead = vi.fn();
      expect(turn.runner.addMessage("Keep it small", [], onRead)).toBe(true);
      await turn;
      expect(onRead).toHaveBeenCalledWith(true);
    });
  });

  describe("a message sent while it works", () => {
    const picture = { type: "image" as const, mimeType: "image/png" as const, data: "AAAA" };

    it("joins the turn, and stands where Codex read it", async () => {
      plan({ turns: [[says("I look first"), { read: true }, says("Both done", "m2")]] });
      const turn = run();
      await soon(() => expect(onReady).toHaveBeenCalledTimes(1));
      const onRead = vi.fn((read: boolean) => events.push({ type: "read", payload: { read } }));
      expect(turn.runner.addMessage("And the title", [picture], onRead)).toBe(true);
      expect(await turn).toMatchObject({ assistantText: "Both done" });

      const [sent] = params("turn/steer");
      expect(sent).toMatchObject({
        threadId: "thread-1",
        expectedTurnId: "turn-1",
        input: [
          { type: "text", text: "And the title" },
          { type: "image", url: "data:image/png;base64,AAAA" },
        ],
      });
      expect(params("turn/start")).toHaveLength(1);
      expect(
        events
          .filter(({ type }) => type === "assistant_message" || type === "read")
          .map(({ payload }) => payload.message ?? payload.read),
      ).toEqual(["I look first", true, "Both done"]);
      expect(turn.runner.addMessage("Too late", [], vi.fn())).toBe(false);
    });

    it("goes back to the queue when the turn ends before it was read", async () => {
      plan({ turns: [[{ hang: true }]] });
      const turn = run();
      await soon(() => expect(onReady).toHaveBeenCalled());
      const onRead = vi.fn();
      expect(turn.runner.addMessage("Never read", [], onRead)).toBe(true);
      await soon(() => expect(params("turn/steer")).toHaveLength(1));
      expect(onRead).not.toHaveBeenCalled();
      await turn.runner.cancel();
      expect(turn.runner.addMessage("Stopped", [], vi.fn())).toBe(false);
      await turn;
      expect(onRead.mock.calls).toEqual([[false]]);
    });

    it("goes back to the queue when Codex refuses it", async () => {
      plan({ refuseSteer: true, turns: [[{ hang: true }]] });
      const turn = run();
      await soon(() => expect(onReady).toHaveBeenCalled());
      const onRead = vi.fn();
      turn.runner.addMessage("Refused", [], onRead);
      await soon(() => expect(onRead.mock.calls).toEqual([[false]]));
      await turn.runner.cancel();
      await turn;
      expect(onRead).toHaveBeenCalledTimes(1);
    });

    it("waits for the next turn when the access or model changed, or the agent takes none", async () => {
      plan({ turns: [[{ hang: true }]] });
      const turn = run();
      await soon(() => expect(onReady).toHaveBeenCalled());
      access = "ask";
      expect(turn.runner.addMessage("For the next one", [], vi.fn())).toBe(false);
      access = "full";
      choices = { model: "astra-mini" };
      expect(turn.runner.addMessage("For the other model", [], vi.fn())).toBe(false);
      choices = {};
      agent.enabled = false;
      expect(turn.runner.addMessage("Turned off", [], vi.fn())).toBe(false);
      agent.enabled = true;
      expect(params("turn/steer")).toEqual([]);
      expect(turn.runner.takesMessages).toBe(true);
      await turn.runner.cancel();
      await turn;
      agent = { ...agent, program: "opencode" };
      expect(turn.runner.takesMessages).toBe(false);
    });
  });

  describe("what it reports about itself", () => {
    const size = (totalTokens: number, more = {}) => ({
      tell: "thread/tokenUsage/updated",
      params: {
        tokenUsage: { total: { totalTokens: 9e6 }, last: { totalTokens }, modelContextWindow: 100 },
      },
      ...more,
    });
    const limit = (usedPercent: number, windowDurationMins: number, resetsAt = 4_000_000_000) => ({
      usedPercent,
      windowDurationMins,
      resetsAt,
    });
    const shown = () =>
      agentPlanLimits.get("codex-1")?.windows.map(({ scope, percent }) => [scope, percent]);

    it("keeps the last size of its own conversation, once for a turn", async () => {
      plan({ turns: [[size(20), size(42), size(90, { thread: "helper" }), says("Done")]] });
      await run();
      expect(said("log").flatMap(({ agentId, context }) => (context ? [agentId, context] : [])))
        // A helper has a conversation of its own.
        .toEqual(["codex-1", { promptTokens: 42, windowTokens: 100 }]);
    });

    it("reads the plan limits and follows what changes", async () => {
      const update = (rateLimits: object) => ({
        tell: "account/rateLimits/updated",
        params: { rateLimits },
      });
      plan({
        limits: {
          rateLimits: { limitId: "codex", primary: limit(10, 300), secondary: limit(50, 10_080) },
          rateLimitsByLimitId: {
            codex: { limitId: "codex", primary: limit(10, 300), secondary: limit(50, 10_080) },
            mini: { limitId: "mini", limitName: "Mini", primary: limit(5, 1_440), secondary: null },
          },
        },
        turns: [
          [says("Hello")],
          [
            update({ limitId: "codex", primary: limit(100, 300), secondary: null }),
            update({ limitId: "codex", primary: null, secondary: null }),
            says("Bye"),
          ],
        ],
      });
      await run();
      await soon(() =>
        expect(shown()).toEqual([
          ["5-hour limit", 10],
          ["Weekly limit", 50],
          ["1-day limit (Mini)", 5],
        ]),
      );
      expect(params("account/rateLimits/read")).toEqual([{ threadId: "thread-1" }]);
      expect(agentPlanLimits.resetsAt("codex-1")).toBeUndefined();
      await run();
      expect(shown()?.slice(0, 2)).toEqual([
        ["5-hour limit", 100],
        ["Weekly limit", 50],
      ]);
      expect(agentPlanLimits.resetsAt("codex-1")).toBe(4_000_000_000_000);
    });

    it("shows none for an API key, also after a plan was used before", async () => {
      agentPlanLimits.reporter("codex-1").merge({ primary: limit(5, 300) });
      expect(shown()).toHaveLength(1);
      plan({ accountType: "apiKey", turns: [[says("Hello")]] });
      await run();
      expect(agentPlanLimits.get("codex-1")).toBeUndefined();
      expect(params("account/rateLimits/read")).toEqual([]);
    });

    it("keeps what another session of the agent reported", () => {
      const main = { limitId: "codex", primary: limit(10, 300) };
      const mini = (used: number) => ({ limitId: "mini", primary: limit(used, 1_440) });
      const first = agentPlanLimits.reporter("codex-1");
      first.replace({ rateLimits: main, rateLimitsByLimitId: { mini: mini(10) } });
      agentPlanLimits.reporter("codex-1").merge(mini(95));
      first.merge({ ...main, primary: limit(12, 300) });
      expect(shown()).toEqual([
        ["5-hour limit", 12],
        ["1-day limit (mini)", 95],
      ]);
    });

    it("ignores a program that still runs with the account from before", () => {
      const before = agentPlanLimits.reporter("codex-1");
      before.merge({ primary: limit(100, 300) });
      agentPlanLimits.clear("codex-1");
      before.merge({ primary: limit(100, 300) });
      expect(shown()).toBeUndefined();
      agentPlanLimits.reporter("codex-1").merge({ primary: limit(3, 300) });
      before.replace(undefined);
      expect(shown()).toEqual([["5-hour limit", 3]]);
    });

    it("names a reset only when it is clear which limit stopped the work", () => {
      const resets = (...allowances: object[]) => {
        agentPlanLimits.clear("codex-1");
        const reporter = agentPlanLimits.reporter("codex-1");
        for (const allowance of allowances) reporter.merge(allowance);
        return agentPlanLimits.resetsAt("codex-1");
      };
      const main = { primary: limit(100, 300, 4e9), secondary: limit(100, 10_080, 5e9) };
      expect(resets(main)).toBe(5e12);
      expect(resets(main, { limitId: "mini", primary: limit(100, 1_440, 6e9) })).toBeUndefined();
      expect(resets({ ...main, secondary: { usedPercent: 100 } })).toBeUndefined();
    });

    it("works without them, and a check waits for them", async () => {
      plan({ turns: [[says("Hello")]] });
      expect(await run()).toMatchObject({ assistantText: "Hello" });
      expect(agentPlanLimits.get("codex-1")).toBeUndefined();
      await closeTaskConnection("codex-task");
      plan({ limits: { rateLimits: { primary: limit(7, 300) } } });
      await checkAgent(agent, { env, locate: { homedir: base } });
      expect(shown()).toEqual([["5-hour limit", 7]]);
    });
  });

  it("stops the turn and the program, whose commands would go on", async () => {
    plan({
      turns: [
        [{ tell: "item/agentMessage/delta", params: { itemId: "m", delta: "Hi" } }, { hang: true }],
      ],
    });
    const turn = run();
    await soon(() => expect(saved).toBe("thread-1"));
    await turn.runner.cancel();
    expect(await turn).toMatchObject({ stopReason: "cancelled", assistantText: "Hi" });
    expect(params("turn/interrupt")).toEqual([{ threadId: "thread-1", turnId: "turn-1" }]);
    const [{ pid }] = starts();
    await soon(() => expect(alive(pid)).toBe(false));
    plan({ turns: [[says("Back")]] });
    expect((await run()).assistantText).toBe("Back");
    expect(params("thread/resume")[0]).toMatchObject({ threadId: "thread-1", excludeTurns: true });
  });

  it("refuses what Codex still asks for after its turn", async () => {
    plan({ turns: [[says("Done")]], asksLater: askCommand("rm -r build") });
    await run();
    expect(answers()).toEqual([]);
    await soon(() => expect(answers()).toEqual([{ decision: "decline" }]));
    expect(ask).not.toHaveBeenCalled();
  });

  it("says why a turn failed", async () => {
    const fail = (error: object) => plan({ turns: [[{ fail: error }]] });
    fail({ message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded" });
    await expect(run()).rejects.toThrow("Codex reported a problem: You've hit your usage limit.");
    fail({ message: "Token expired", codexErrorInfo: "unauthorized" });
    await expect(run()).rejects.toThrow("Codex isn't signed in");
    plan({ refuseTurn: "bad model" });
    await expect(run()).rejects.toThrow("Codex reported a problem: bad model");
    plan({ turns: [[{ exit: true }]] });
    await expect(run()).rejects.toThrow("Codex stopped before it finished");
  });

  it("starts a new conversation when the old one is gone", async () => {
    saved = "lost-thread";
    plan({ lost: true, turns: [[says("Done")]] });
    await run();
    expect(params("thread/resume")).toHaveLength(1);
    expect(saved).toBe("thread-1");
  });

  it("sends the chosen model, reasoning and speed", async () => {
    choices = { model: "astra", reasoning_effort: "xhigh", speed: "priority" };
    plan({ turns: [[says("One")], [says("Two")]] });
    await run();
    expect(params("turn/start")[0]).toMatchObject({
      effort: "xhigh",
      serviceTierForTurn: "priority",
    });
    // The other model has neither.
    choices = { model: "mini" };
    await run();
    const [, second] = params("turn/start");
    expect(second).toMatchObject({ model: "mini", effort: "low" });
    expect(second).not.toHaveProperty("serviceTierForTurn");
  });

  it("shows what a helper does, but not what it says, and ends it with the turn", async () => {
    const thread = "kid";
    plan({
      turns: [
        [
          { thread, tell: "turn/started", params: { turn: { id: "kid-turn" } } },
          { thread, tell: "item/agentMessage/delta", params: { itemId: "k", delta: "Psst" } },
          says("Whisper", "k2", { thread }),
          { thread, started: command("ls", { id: "k3" }) },
          { thread: "other", tell: "turn/started", params: { turn: { id: "other-turn" } } },
          { thread: "other", tell: "turn/completed", params: { turn: { status: "failed" } } },
          says("Main"),
        ],
      ],
    });
    expect((await run()).assistantText).toBe("Main");
    expect(said("assistant_message")).toEqual([{ message: "Main" }]);
    expect(said("tool_call")).toHaveLength(1);
    await soon(() =>
      expect(params("turn/interrupt")).toEqual([{ threadId: thread, turnId: "kid-turn" }]),
    );
  });

  it("checks the sign-in, the models and what stands in the way of asking", async () => {
    plan({ signedOut: true });
    const locate = { homedir: base };
    const signedOut = await checkAgent(agent, { env, locate });
    expect(signedOut.status).toMatchObject({
      state: "sign_in",
      version: "0.180.0",
      signIn: [{ command: "codex login" }],
    });
    // A model server of one's own needs no account.
    plan({ signedOut: true, requiresOpenaiAuth: false });
    const ready = await checkAgent(agent, { env, locate });
    expect(ready.status).toMatchObject({ state: "ready" });
    expect(ready.status.cannotAsk).toBeUndefined();
    expect(ready.options?.map(({ id, kind, current }) => [id, kind, current])).toEqual([
      ["model", "model", "astra"],
      ["speed", "speed", "default"],
      ["reasoning_effort", "thought_level", "low"],
    ]);
    expect(ready.options?.[0].values.map(({ name }) => name)).toEqual(["Astra", "Mini"]);
    expect(ready.options?.[2].values.map(({ name }) => name)).toEqual(["Low", "Extra high"]);
    rules('prefix_rule(pattern=["ls"])');
    const limited = await checkAgent(agent, { env, locate });
    expect(limited.status).toMatchObject({ state: "ready" });
    expect(limited.status.cannotAsk).toContain("default.rules");
  });

  it("lists the person's chats and repeats one", async () => {
    plan({
      earlier: [
        { items: [{ type: "userMessage", id: "u", content: [{ type: "text", text: "Hello" }] }] },
      ],
    });
    const connection = await AgentConnection.start(agent, root, {
      source: env,
      locate: { homedir: base },
    });
    expect(connection.listsSessions).toBe(true);
    expect(await connection.listSessions(10)).toEqual({
      sessions: [
        { id: "old-1", cwd: "/a", title: "First", updatedAt: 1_700_000_000_000 },
        { id: "old-2", cwd: "/b", title: "Second", updatedAt: 1_000 },
      ],
      more: false,
    });
    const heard: unknown[] = [];
    expect(await connection.replaySession("old-1", (update) => heard.push(update))).toBe(true);
    expect(heard).toEqual([expect.objectContaining({ sessionUpdate: "user_message_chunk" })]);
    expect(params("thread/resume")).toEqual([]);
    await connection.stop();
  });

  it("gives Codex the tools CoWork offers, and hears of every call", async () => {
    plan({});
    const studio = {
      name: "cowork-1",
      http: { url: "http://127.0.0.1:1/x", token: "test-token" },
      stdio: { command: "", args: [], env: {} },
    };
    const connection = await AgentConnection.start(agent, root, {
      source: env,
      locate: { homedir: base },
      studio,
    });
    await connection.newSession();
    expect(params("thread/start")[0].config.mcp_servers).toEqual({
      "cowork-1": {
        url: "http://127.0.0.1:1/x",
        http_headers: { Authorization: "Bearer test-token" },
        default_tools_approval_mode: "prompt",
      },
    });
    await connection.stop();
  });
});
