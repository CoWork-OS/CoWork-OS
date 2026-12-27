import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { GuardrailManager } from "../../../guardrails/guardrail-manager";
import {
  checkHardLimits,
  CLAUDE_CODE_TOOLS,
  decidePermission,
  neutralizeMentions,
  NobodyAnswered,
  type PermissionDeps,
  type PermissionQuestion,
} from "../permission";

describe("Claude Code permission requests", () => {
  let base: string;
  let root: string;
  let workspace: Workspace;
  let ask: ReturnType<typeof vi.fn>;
  let askQuestions: ReturnType<typeof vi.fn>;
  let controller: AbortController;
  const deps = (more: Partial<PermissionDeps> = {}): PermissionDeps => ({
    workspace,
    delegated: false,
    signal: controller.signal,
    ask: ask as unknown as PermissionDeps["ask"],
    askQuestions: askQuestions as unknown as PermissionDeps["askQuestions"],
    ...more,
  });
  const asked = () => ask.mock.calls.map(([question]) => question as PermissionQuestion);

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-permission-")));
    root = path.join(base, "workspace");
    fs.mkdirSync(path.join(root, ".git"), { recursive: true });
    fs.writeFileSync(path.join(root, "notes.txt"), "inside");
    fs.writeFileSync(path.join(base, "outside.txt"), "outside");
    workspace = {
      id: "ws",
      name: "ws",
      path: root,
      createdAt: 0,
      permissions: {
        read: true,
        write: true,
        delete: true,
        network: true,
        shell: true,
        unrestrictedFileAccess: true,
        accessProfileId: "full-access",
        accessSandboxMode: "danger-full-access",
        accessNetworkMode: "enabled",
      },
    } as Workspace;
    ask = vi.fn().mockResolvedValue(true);
    askQuestions = vi.fn();
    controller = new AbortController();
    vi.spyOn(GuardrailManager, "isCommandBlocked").mockImplementation((command) => ({
      blocked: command.includes("BLOCKED"),
    }));
    vi.spyOn(GuardrailManager, "isDomainAllowed").mockImplementation(
      (url) => !url.includes("blocked.example"),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("reads inside the workspace without a card and returns the input unchanged", async () => {
    const input = { file_path: path.join(root, "notes.txt"), limit: 5 };
    expect(await decidePermission("Read", input, deps())).toEqual({
      behavior: "allow",
      updatedInput: input,
    });
    expect((await decidePermission("Grep", { pattern: "x" }, deps())).behavior).toBe("allow");
    expect((await decidePermission("Glob", { pattern: "**/*.ts" }, deps())).behavior).toBe("allow");
    expect(ask).not.toHaveBeenCalled();
  });

  it.each([
    ["Read", () => ({ file_path: path.join(base, "outside.txt") })],
    ["Grep", () => ({ pattern: "x", path: base })],
    ["Glob", () => ({ pattern: `${base}/*` })],
    ["Glob", () => ({ pattern: "../*" })],
  ])("asks before %s goes outside the workspace", async (tool, input) => {
    ask.mockResolvedValue(false);
    expect((await decidePermission(tool, input(), deps())).behavior).toBe("deny");
    expect(asked()).toMatchObject([{ type: "external_file_access" }]);
  });

  it("lets it read the output of its own background command, and nothing in its place", async () => {
    const output = path.join(base, "b1.output");
    fs.writeFileSync(output, "done");
    const commandOutputs = new Set([output]);
    const read = (file: string) =>
      decidePermission("Read", { file_path: file }, deps({ commandOutputs }));
    expect((await read(output)).behavior).toBe("allow");
    expect(ask).not.toHaveBeenCalled();
    ask.mockResolvedValue(false);
    expect((await read(path.join(base, "outside.txt"))).behavior).toBe("deny");
    fs.rmSync(output);
    fs.symlinkSync(path.join(base, "outside.txt"), output);
    expect((await read(output)).behavior).toBe("deny");
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("asks before a background command and says where it runs", async () => {
    await decidePermission("Bash", { command: "npm start", run_in_background: true }, deps());
    expect(asked()[0].description).toContain("in the background");
  });

  it("tells it to go on when nobody answered, and when a decision failed", async () => {
    const run = () => decidePermission("Bash", { command: "rm -rf film" }, deps());
    ask.mockRejectedValue(new NobodyAnswered());
    expect(await run()).toMatchObject({
      behavior: "deny",
      message: expect.stringContaining("Go on with everything that doesn't need it"),
    });
    ask.mockRejectedValue(new Error("no database"));
    expect(await run()).toMatchObject({
      behavior: "deny",
      message: expect.stringContaining("could not get a decision"),
    });
  });

  it("asks when a link inside the workspace points outside", async () => {
    fs.symlinkSync(path.join(base, "outside.txt"), path.join(root, "link.txt"));
    await decidePermission("Read", { file_path: path.join(root, "link.txt") }, deps());
    expect(asked()).toMatchObject([
      { type: "external_file_access", details: { path: path.join(base, "outside.txt") } },
    ]);
  });

  it("maps every action to its own kind of card and shows what it does", async () => {
    const file = path.join(root, "a.txt");
    const outside = path.join(base, "b.txt");
    const cases: Array<[string, Record<string, unknown>, string, string]> = [
      ["Write", { file_path: file, content: "HELLO" }, "workspace_write", "HELLO"],
      [
        "Edit",
        { file_path: file, old_string: "OLD", new_string: "NEW" },
        "workspace_write",
        "- OLD\n+ NEW",
      ],
      [
        "NotebookEdit",
        { notebook_path: file, cell_id: "c1", new_source: "SRC" },
        "workspace_write",
        "SRC",
      ],
      ["Write", { file_path: outside, content: "X" }, "external_file_access", outside],
      ["Bash", { command: "npm test" }, "run_command", "npm test"],
      ["WebFetch", { url: "https://example.org/a" }, "network_access", "https://example.org/a"],
      ["WebSearch", { query: "cats" }, "network_access", "cats"],
    ];
    for (const [tool, input, type, shown] of cases) {
      ask.mockClear();
      expect((await decidePermission(tool, input, deps())).behavior).toBe("allow");
      const [question] = asked();
      expect(question.type).toBe(type);
      expect((question.details.approvalPreview as { text: string }).text).toContain(shown);
    }
  });

  it.each([
    [
      "a write into .git",
      "Write",
      () => ({ file_path: path.join(root, ".git/config"), content: "" }),
    ],
    ["a write into an OS folder", "Write", () => ({ file_path: "/usr/bin/x", content: "" })],
    ["an SSH key", "Read", () => ({ file_path: path.join(os.homedir(), ".ssh/id_rsa") })],
    ["a blocked command", "Bash", () => ({ command: "BLOCKED now" })],
    ["a command too long to review", "Bash", () => ({ command: "x".repeat(30_000) })],
    ["a blocked address", "WebFetch", () => ({ url: "https://blocked.example" })],
    ["an unknown tool", "Agent", () => ({ prompt: "x" })],
    ["another server's tool", "mcp__other__send", () => ({})],
    ["a request without a path", "Write", () => ({ content: "x" })],
  ])("refuses %s without asking", async (_name, tool, input) => {
    expect((await decidePermission(tool, input(), deps())).behavior).toBe("deny");
    expect(ask).not.toHaveBeenCalled();
  });

  it("treats a denial, an error and a stopped task as no", async () => {
    const run = () => decidePermission("Bash", { command: "ls" }, deps());
    ask.mockResolvedValueOnce(false);
    expect((await run()).behavior).toBe("deny");
    ask.mockRejectedValueOnce(new Error("gone"));
    expect((await run()).behavior).toBe("deny");
    ask.mockImplementationOnce(async () => {
      controller.abort();
      return true;
    });
    expect((await run()).behavior).toBe("deny");
    expect((await run()).behavior).toBe("deny");
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("refuses an approved write whose path was swapped for a link meanwhile", async () => {
    const target = path.join(root, "swap.txt");
    ask.mockImplementationOnce(async () => {
      fs.symlinkSync(path.join(base, "outside.txt"), target);
      return true;
    });
    const decision = await decidePermission("Write", { file_path: target, content: "x" }, deps());
    expect(decision).toMatchObject({
      behavior: "deny",
      message: expect.stringContaining("changed"),
    });
  });

  it("limits a delegated run to reading the workspace", async () => {
    const child = deps({ delegated: true });
    const read = { file_path: path.join(root, "notes.txt") };
    expect((await decidePermission("Read", read, child)).behavior).toBe("allow");
    for (const [tool, input] of [
      ["Read", { file_path: path.join(base, "outside.txt") }],
      ["Write", { file_path: path.join(root, "a"), content: "" }],
      ["Bash", { command: "ls" }],
      ["WebSearch", { query: "x" }],
      ["AskUserQuestion", { questions: [] }],
    ] as const) {
      expect((await decidePermission(tool, input, child)).behavior).toBe("deny");
    }
    expect(ask).not.toHaveBeenCalled();
  });

  describe("questions", () => {
    const question = (more = {}) => ({
      question: "Which color?",
      header: "Color",
      options: [{ label: "Red" }, { label: "Blue", description: "calm" }],
      ...more,
    });

    it("shows a simple question and returns the answer under its text", async () => {
      askQuestions.mockResolvedValue({ claude_question_1: { optionLabel: "Blue" } });
      const input = { questions: [question()] };
      expect(await decidePermission("AskUserQuestion", input, deps())).toEqual({
        behavior: "allow",
        updatedInput: { ...input, answers: { "Which color?": "Blue" } },
      });
    });

    it.each([
      ["several answers", [question({ multiSelect: true })]],
      ["one option", [question({ options: [{ label: "Red" }] })]],
      ["four questions", [question(), question(), question(), question()]],
    ])("sends a question with %s back to the reply", async (_name, questions) => {
      const decision = await decidePermission("AskUserQuestion", { questions }, deps());
      expect(decision).toMatchObject({ message: expect.stringContaining("in your reply") });
      expect(askQuestions).not.toHaveBeenCalled();
    });

    it("denies when the person dismisses it", async () => {
      askQuestions.mockResolvedValue(null);
      const decision = await decidePermission(
        "AskUserQuestion",
        { questions: [question()] },
        deps(),
      );
      expect(decision.behavior).toBe("deny");
    });
  });

  it("starts the program with exactly these tools", () => {
    expect([...CLAUDE_CODE_TOOLS]).toEqual([
      "AskUserQuestion",
      "Bash",
      "Edit",
      "Glob",
      "Grep",
      "NotebookEdit",
      "Read",
      "WebFetch",
      "WebSearch",
      "Write",
    ]);
  });

  it("leaves workspace mentions alone and defuses mentions of anything else", () => {
    fs.symlinkSync(path.join(base, "outside.txt"), path.join(root, "link.txt"));
    const clean = (prompt: string) => neutralizeMentions(prompt, workspace);
    for (const kept of ["see @notes.txt.", "ask @someone", "mail me@example.org"]) {
      expect(clean(kept)).toBe(kept);
    }
    expect(clean("read @~/.ssh/id_rsa")).toBe("read @ ~/.ssh/id_rsa");
    expect(clean("@/etc/hosts")).toBe("@ /etc/hosts");
    expect(clean("@../outside.txt")).toBe("@ ../outside.txt");
    expect(clean('@"link.txt"')).toBe('@ "link.txt"');
  });

  it("loads no file that a second opinion's quoted text mentions", () => {
    fs.writeFileSync(path.join(root, ".env"), "x");
    const clean = (prompt: string) => neutralizeMentions(prompt, workspace, true);
    expect(clean("the key is in @.env, see @notes.txt#L1")).toBe(
      "the key is in @ .env, see @ notes.txt#L1",
    );
    expect(clean("@Component stays")).toBe("@Component stays");
  });

  it("asks for a home path or an outer space, and answers with the path it judged", async () => {
    vi.stubEnv("HOME", base);
    vi.stubEnv("USERPROFILE", base);
    const file = path.join(base, "outside.txt");
    for (const [tool, input, field, value] of [
      ["Grep", { pattern: "x", path: "~/outside.txt" }, "path", file],
      ["Glob", { pattern: "*", path: "~" }, "path", base],
      ["Glob", { pattern: "~/*.txt" }, "pattern", path.join(base, "*.txt")],
      ["Read", { file_path: "~/outside.txt" }, "file_path", file],
      ["Read", { file_path: ` ${file}` }, "file_path", file],
      ["Write", { file_path: "~/outside.txt", content: "x" }, "file_path", file],
    ] as const) {
      ask.mockClear();
      const decision = await decidePermission(tool, input, deps());
      expect(asked()).toMatchObject([{ type: "external_file_access" }]);
      expect(decision).toMatchObject({ behavior: "allow", updatedInput: { [field]: value } });
      const delegated = await decidePermission(tool, input, deps({ delegated: true }));
      expect(delegated.behavior).toBe("deny");
    }
  });

  it("refuses a read whose place can't be told from the request", async () => {
    for (const [tool, input] of [
      ["Read", { file_path: "~someone/x" }],
      ["Grep", { pattern: "x", path: "~someone" }],
      ["Glob", { pattern: "*/../../*" }],
      ["Glob", { pattern: "{/etc,src}/*" }],
      ["Glob", { pattern: "{src,~/x}/*" }],
    ] as const) {
      expect((await decidePermission(tool, input, deps())).behavior).toBe("deny");
    }
    expect(ask).not.toHaveBeenCalled();
  });

  it("checks the folder of a command that deletes the session's own files in Full access", async () => {
    fs.mkdirSync(path.join(root, "render"));
    const input = { command: "rm -rf render" };
    const own = { ...workspace, isTemp: true };

    const full = await decidePermission("Bash", input, deps({ workspace: own, unattended: true }));
    expect(full).toMatchObject({
      behavior: "allow",
      updatedInput: {
        command: expect.stringMatching(/pwd -P[\s\S]*exit 1[\s\S]*\nrm -rf render$/),
      },
    });
    expect(ask.mock.calls[0][0]).toMatchObject({
      startsInOwnFolder: true,
      details: { command: "rm -rf render" },
    });
    for (const other of [{ workspace: own }, { unattended: true }]) {
      const answer = await decidePermission("Bash", input, deps(other));
      expect(answer).toMatchObject({ updatedInput: input });
      expect(ask.mock.lastCall![0]).not.toHaveProperty("startsInOwnFolder");
    }
  });

  it("refuses a change too long to show in full", async () => {
    const input = { file_path: path.join(root, "a.txt"), content: "x".repeat(20_001) };
    expect((await decidePermission("Write", input, deps())).behavior).toBe("deny");
    expect(ask).not.toHaveBeenCalled();
    // Nobody has to read it in Full access.
    const unattended = deps({ unattended: true });
    expect((await decidePermission("Write", input, unattended)).behavior).toBe("allow");
  });

  it.each([true, false])("keeps the hard limits in auto mode (Full access: %s)", async (full) => {
    if (!full) {
      Object.assign(workspace.permissions, {
        unrestrictedFileAccess: false,
        accessSandboxMode: "workspace-write",
      });
    }
    const refused = [
      ["Write", { file_path: path.join(root, ".git/config"), content: "x" }],
      ["Edit", { file_path: path.join(root, ".cowork/policy/a.json") }],
      ["Write", { file_path: "/etc/hosts", content: "x" }],
      ["Read", { file_path: path.join(os.homedir(), ".ssh/id_ed25519") }],
      ["Bash", { command: "BLOCKED" }],
      ["Bash", { command: "BLOCKED", run_in_background: true }],
      ["Agent", {}],
    ] as const;
    for (const [tool, input] of refused) {
      expect((await checkHardLimits(tool, input, deps())).refusal).toEqual(expect.any(String));
      const answer = await decidePermission(tool, input, deps({ unattended: true }));
      expect(answer.behavior).toBe("deny");
    }
    for (const [tool, input] of [
      ["Write", { file_path: path.join(root, "a.txt"), content: "x".repeat(20_001) }],
      ["Read", { file_path: path.join(base, "outside.txt") }],
      ["Bash", { command: "npm test" }],
      ["AskUserQuestion", {}],
    ] as const) {
      expect((await checkHardLimits(tool, input, deps())).refusal).toBeNull();
    }
    expect(ask).not.toHaveBeenCalled();
  });

  it("still asks for a place outside the workspace in a profile that is limited to it", async () => {
    workspace.permissions.unrestrictedFileAccess = false;
    workspace.permissions.accessSandboxMode = "workspace-write";
    const outside = path.join(base, "outside.txt");
    await decidePermission("Read", { file_path: outside }, deps());
    await decidePermission("Write", { file_path: outside, content: "x" }, deps());
    expect(asked().map((question) => question.type)).toEqual([
      "external_file_access",
      "external_file_access",
    ]);
  });
});
