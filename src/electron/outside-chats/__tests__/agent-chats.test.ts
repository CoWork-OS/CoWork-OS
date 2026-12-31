import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_OUTSIDE_CHAT_MESSAGES, type OutsideChat } from "../../../shared/outside-chats";
import type { SavedAgent } from "../../agent/connected-agents/settings";
import { listAgentChats, readAgentChat, ReplayedMessages } from "../agent-chats";

const FAKE = path.join(__dirname, "../../agent/connected-agents/__tests__/fake-agent.mjs");
const chunk = (sessionUpdate: string, text: string, more = {}) => ({
  sessionUpdate,
  content: { type: "text", text },
  ...more,
});

describe("ReplayedMessages", () => {
  it("joins the pieces of a message, and ends it at the next step or message", () => {
    const messages = new ReplayedMessages();
    for (const update of [
      chunk("user_message_chunk", "Fix "),
      chunk("user_message_chunk", "the build"),
      chunk("agent_thought_chunk", "Hidden"),
      chunk("agent_message_chunk", "Looking."),
      { sessionUpdate: "usage_update", used: 3 },
      chunk("agent_message_chunk", " Found it."),
      { sessionUpdate: "tool_call", toolCallId: "1" },
      chunk("agent_message_chunk", "Done.", { messageId: "m2" }),
      chunk("agent_message_chunk", "One more thing.", { messageId: "m3" }),
      { sessionUpdate: "user_message_chunk", content: { type: "image", data: "…" } },
    ]) {
      messages.observe(update);
    }
    expect(messages.finish(10_000)).toEqual({
      messages: [
        { role: "user", text: "Fix the build", at: 6_000 },
        { role: "assistant", text: "Looking. Found it.", at: 7_000 },
        { role: "assistant", text: "Done.", at: 8_000 },
        { role: "assistant", text: "One more thing.", at: 9_000 },
        { role: "user", text: "[Picture]", at: 10_000 },
      ],
      cut: false,
    });
  });

  it("keeps the newest messages and says that earlier ones are missing", () => {
    const messages = new ReplayedMessages();
    for (let index = 0; index <= MAX_OUTSIDE_CHAT_MESSAGES; index += 1) {
      messages.observe(chunk(index % 2 ? "agent_message_chunk" : "user_message_chunk", `${index}`));
    }
    const { messages: kept, cut } = messages.finish(0);
    expect([kept.length, kept[0].text, cut]).toEqual([MAX_OUTSIDE_CHAT_MESSAGES, "1", true]);
  });
});

describe.skipIf(process.platform === "win32")("the chats of an added agent", () => {
  let base: string;
  let project: string;
  let env: NodeJS.ProcessEnv;
  const agent: SavedAgent = {
    id: "a1",
    program: "opencode",
    name: "OpenCode",
    enabled: true,
    variables: {},
    status: { state: "ready", signIn: [] },
    options: [],
    choices: {},
  };
  const plan = (more: object) => {
    env.FAKE_AGENT = JSON.stringify({ load: true, sessionCapabilities: { list: {} }, ...more });
  };
  const options = () => ({ env, locate: { homedir: base } });
  const received = (): Array<Record<string, Any>> =>
    fs
      .readFileSync(path.join(base, "log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  const chat = (more: Partial<OutsideChat> = {}): OutsideChat => ({
    source: "a1",
    id: "s1",
    title: "Fix the build",
    folder: project,
    updatedAt: 50_000,
    ...more,
  });

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-chats-")));
    project = path.join(base, "project");
    const bin = path.join(base, "bin");
    fs.mkdirSync(project);
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, "opencode"),
      `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`,
      { mode: 0o755 },
    );
    env = { PATH: `${bin}:/usr/bin:/bin`, FAKE_LOG: path.join(base, "log.jsonl") };
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("lists them from every page, newest first, without those that can't go on", async () => {
    const session = (sessionId: string, more = {}) => ({ sessionId, cwd: project, ...more });
    plan({
      sessions: [
        [
          session("old", { title: "Old\n one", updatedAt: "2026-01-01T00:00:00Z" }),
          session("skipped", { title: "Began in CoWork OS" }),
          session("gone", { cwd: path.join(base, "gone") }),
          session("relative", { cwd: "project" }),
          { title: "Without an id" },
        ],
        [session("new", { updatedAt: "2026-02-01T00:00:00Z" })],
      ],
    });
    await expect(
      listAgentChats(agent, { ...options(), skip: new Set(["skipped"]) }),
    ).resolves.toEqual({
      chats: [
        chat({ id: "new", title: "Untitled chat", updatedAt: Date.UTC(2026, 1, 1) }),
        chat({ id: "old", title: "Old one", updatedAt: Date.UTC(2026, 0, 1) }),
      ],
      more: false,
    });

    // The program ran in an empty folder of its own, was sent no message, and has ended.
    const log = received();
    expect(fs.existsSync(log[0].cwd)).toBe(false);
    expect(log.some(({ method }) => /session\/(?:new|prompt)/.test(method))).toBe(false);
    expect(() => process.kill(log[0].pid, 0)).toThrow();
  });

  it("says when an agent can't list its chats, or isn't signed in", async () => {
    plan({ sessionCapabilities: {} });
    await expect(listAgentChats(agent, options())).rejects.toThrow("can't list its earlier chats");
    plan({ needsSignIn: true });
    await expect(listAgentChats(agent, options())).rejects.toThrow(
      "OpenCode isn't signed in. Sign in from Settings > AI & Models > Agents, then try again.",
    );
  });

  it("reads the messages again in the chat's own folder, and allows nothing meanwhile", async () => {
    plan({
      replay: [chunk("user_message_chunk", "Fix it"), chunk("agent_message_chunk", "Fixed.")],
      askWhileLoading: {
        method: "session/request_permission",
        params: {
          toolCall: { toolCallId: "c1", kind: "execute", title: "rm" },
          options: [{ optionId: "once", name: "Once", kind: "allow_once" }],
        },
      },
    });
    await expect(readAgentChat(agent, chat(), options())).resolves.toEqual({
      messages: [
        { role: "user", text: "Fix it", at: 49_000 },
        { role: "assistant", text: "Fixed.", at: 50_000 },
      ],
      cut: false,
    });
    const log = received();
    expect(log[0].cwd).toBe(project);
    expect(log.find(({ method }) => method === "session/load")?.params).toMatchObject({
      sessionId: "s1",
      cwd: project,
    });
    expect(log.find(({ answer }) => answer)?.answer).toEqual({
      outcome: { outcome: "cancelled" },
    });
  });

  it("says that an agent can't repeat a chat that it can go on with", async () => {
    plan({ load: false, sessionCapabilities: { list: {}, resume: {} } });
    await expect(readAgentChat(agent, chat(), options())).resolves.toBeNull();
  });
});
