import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { zstdCompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentUsageTokens, type AgentUsageReport } from "../../../shared/agent-usage";
import type { HistoryAgent } from "../../../shared/onboarding";
import { AgentUsageReader, type AgentUsageReadOptions } from "../AgentUsageReader";

const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SECRET = "what the person wrote";

let home: string;
let reader: AgentUsageReader;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "agent-usage-"));
  reader = new AgentUsageReader();
});
afterEach(() => fs.rm(home, { recursive: true, force: true }));

const iso = (at: number) => new Date(at).toISOString();
const jsonl = (lines: unknown[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

async function put(file: string, content: string | Buffer, at = NOW - HOUR): Promise<string> {
  const full = path.join(home, file);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content);
  await fs.utimes(full, at / 1000, at / 1000);
  return full;
}

interface Answer {
  id: string;
  at?: number;
  session?: string;
  folder?: string;
  model?: string;
  usage?: Record<string, unknown>;
}

const answer = ({
  id,
  at = NOW - HOUR,
  session = "s1",
  folder = "/work/app",
  ...rest
}: Answer) => ({
  parentUuid: "p",
  isSidechain: false,
  message: {
    model: rest.model ?? "claude-opus-4-8",
    id,
    role: "assistant",
    content: [{ type: "text", text: SECRET }],
    usage: rest.usage ?? {
      input_tokens: 10,
      cache_read_input_tokens: 900,
      cache_creation_input_tokens: 90,
      output_tokens: 50,
    },
  },
  type: "assistant",
  timestamp: iso(at),
  cwd: folder,
  sessionId: session,
});

const meta = (id: string, extra: Record<string, unknown> = {}) => ({
  timestamp: iso(NOW - 2 * HOUR),
  type: "session_meta",
  payload: { id, cwd: "/work/app", ...extra },
});
const context = (model: string) => ({
  timestamp: iso(NOW - 2 * HOUR),
  type: "turn_context",
  payload: { cwd: "/work/app", model },
});
const usage = (input: number, cached: number, output: number) => ({
  input_tokens: input,
  cached_input_tokens: cached,
  output_tokens: output,
  total_tokens: input + output,
});
const tokenCount = (last: ReturnType<typeof usage>, total: number, at = NOW - HOUR) => ({
  timestamp: iso(at),
  type: "event_msg",
  payload: {
    type: "token_count",
    info: { total_token_usage: { total_tokens: total }, last_token_usage: last },
  },
});
const tokenRecord = (id: string, used: ReturnType<typeof usage>, at = NOW - HOUR) => ({
  timestamp: iso(at),
  type: "token_usage_record",
  payload: { response_id: id, usage: used },
});

const read = (options: Partial<AgentUsageReadOptions> = {}) =>
  reader.read({
    claudeDir: path.join(home, "claude"),
    codexHome: path.join(home, "codex"),
    startMs: NOW - 7 * DAY,
    endMs: NOW,
    ownSessions: [],
    ...options,
  });
const rowOf = (report: AgentUsageReport, agent: HistoryAgent) =>
  report.agents.find((row) => row.agent === agent)!;

describe("Claude Code's records", () => {
  it("counts an answer once, though it is written once per part and copied to other files", async () => {
    const first = answer({ id: "m1" });
    const grown = answer({
      id: "m1",
      usage: { ...first.message.usage, output_tokens: 80 },
    });
    await put("claude/projects/-work-app/s1.jsonl", jsonl([first, grown, first]), NOW - 2 * HOUR);
    await put(
      "claude/projects/-work-app/s2.jsonl",
      jsonl([answer({ id: "m1", session: "s2" }), answer({ id: "m2", session: "s2" })]),
    );
    const { outside, models } = rowOf(await read(), "claude");
    expect(outside).toMatchObject({
      sessions: 2,
      inputTokens: 2000,
      cachedTokens: 1800,
      outputTokens: 130,
      unpricedTokens: 0,
    });
    expect(models).toEqual([{ model: "claude-opus-4-8", tokens: 2130, cost: outside.cost }]);
  });

  it("counts sub-agents with the session that started them", async () => {
    await put("claude/projects/-work-app/s1.jsonl", jsonl([answer({ id: "m1" })]));
    await put(
      "claude/projects/-work-app/s1/subagents/workflows/w1/agent-a.jsonl",
      jsonl([answer({ id: "m2" })]),
    );
    await put("claude/projects/-work-app/s1/tool-results/x.jsonl", jsonl([answer({ id: "m3" })]));
    const { outside } = rowOf(await read(), "claude");
    expect(outside.sessions).toBe(1);
    expect(agentUsageTokens(outside)).toBe(2 * 1050);
  });

  it("prices cached tokens and one-hour cache writes at their own rates", async () => {
    const million = 1_000_000;
    const at = (fields: Record<string, unknown>) =>
      answer({ id: JSON.stringify(fields), usage: { output_tokens: 0, ...fields } });
    const costOf = async (fields: Record<string, unknown>) => {
      await put(
        "claude/projects/-work-app/s1.jsonl",
        jsonl([at(fields)]),
        NOW - Math.random() * HOUR,
      );
      reader = new AgentUsageReader();
      return rowOf(await read(), "claude").outside.cost;
    };
    const input = await costOf({ input_tokens: million });
    expect(input).toBeGreaterThan(0);
    expect(await costOf({ cache_read_input_tokens: million })).toBeCloseTo(input * 0.1);
    expect(await costOf({ cache_creation_input_tokens: million })).toBeCloseTo(input * 1.25);
    expect(
      await costOf({
        cache_creation_input_tokens: million,
        cache_creation: { ephemeral_1h_input_tokens: million },
      }),
    ).toBeCloseTo(input * 2);
  });

  it("says that a price is unknown instead of guessing it", async () => {
    const fast = { input_tokens: 100, output_tokens: 10, speed: "fast" };
    await put(
      "claude/projects/-work-app/s1.jsonl",
      jsonl([
        answer({ id: "m1", model: "somebody-elses-model" }),
        answer({ id: "m2", usage: fast }),
        answer({ id: "m3", model: "<synthetic>", usage: { input_tokens: 0, output_tokens: 0 } }),
      ]),
    );
    const { outside, models } = rowOf(await read(), "claude");
    expect(outside).toMatchObject({ cost: 0, unpricedTokens: 1050 + 110 });
    expect(models.map(({ model, cost }) => [model, cost])).toEqual([
      ["somebody-elses-model", null],
      ["claude-opus-4-8", null],
    ]);
  });

  it("ignores usage that only appears inside a message or a tool's result", async () => {
    const talk = { type: "user", message: { content: JSON.stringify(answer({ id: "m9" })) } };
    const result = {
      type: "user",
      toolUseResult: { usage: { input_tokens: 5 }, type: "assistant" },
    };
    await put(
      "claude/projects/-work-app/s1.jsonl",
      `${jsonl([talk, result])}{"type":"assistant","message":{"usage": broken\n${jsonl([answer({ id: "m1" })])}`,
    );
    expect(agentUsageTokens(rowOf(await read(), "claude").outside)).toBe(1050);
  });
});

describe("Codex's records", () => {
  const file = (name: string) => `codex/sessions/2026/12/29/rollout-${name}.jsonl`;

  it("adds up the reports of older versions, without repeats", async () => {
    const first = tokenCount(usage(100, 60, 10), 110);
    await put(
      file("a"),
      jsonl([
        meta("a"),
        context("gpt-5.5"),
        first,
        first,
        tokenCount(usage(200, 150, 20), 330),
        { timestamp: iso(NOW), type: "event_msg", payload: { type: "token_count", info: null } },
      ]),
    );
    const { outside, models } = rowOf(await read(), "codex");
    expect(outside).toMatchObject({
      sessions: 1,
      inputTokens: 300,
      cachedTokens: 210,
      outputTokens: 30,
      unpricedTokens: 0,
    });
    expect(models).toEqual([{ model: "gpt-5.5", tokens: 330, cost: outside.cost }]);
  });

  it("does not count an answer's own record and its report twice", async () => {
    await put(
      file("a"),
      jsonl([
        meta("a"),
        context("gpt-5.5"),
        // Written by an older version, before there were records.
        tokenCount(usage(100, 0, 10), 110),
        tokenRecord("r1", usage(200, 0, 20)),
        tokenCount(usage(200, 0, 20), 330),
        // A summary of the conversation: a record without a report of its own.
        tokenRecord("r2", usage(300, 0, 30)),
        tokenCount(usage(200, 0, 20), 330),
      ]),
    );
    expect(agentUsageTokens(rowOf(await read(), "codex").outside)).toBe(110 + 220 + 330);
  });

  it("leaves out what a forked session took over, and counts sub-agents with their session", async () => {
    await put(
      file("fork"),
      jsonl([
        meta("fork", { session_id: "root", parent_thread_id: "root" }),
        meta("root"),
        context("gpt-5.5"),
        tokenCount(usage(500, 0, 50), 9_000_000),
        tokenCount(usage(10, 0, 1), 9_000_011),
      ]),
    );
    await put(file("root"), jsonl([meta("root"), tokenRecord("r1", usage(20, 0, 2))]));
    const { outside } = rowOf(await read(), "codex");
    expect(outside.sessions).toBe(1);
    expect(agentUsageTokens(outside)).toBe(11 + 22);
  });

  it("reads packed and archived sessions, and one that exists twice only once", async () => {
    const lines = (id: string) =>
      jsonl([meta(id), context("gpt-5.5"), tokenCount(usage(100, 0, 10), 110)]);
    await put(`${file("packed")}.zst`, zstdCompressSync(Buffer.from(lines("packed"))));
    await put("codex/archived_sessions/rollout-old.jsonl", lines("old"));
    await put(file("both"), lines("both"));
    await put(`${file("both")}.zst`, zstdCompressSync(Buffer.from(lines("both"))));
    await put(`${file("damaged")}.zst`, "not packed at all");
    const report = await read();
    expect(rowOf(report, "codex").outside).toMatchObject({ sessions: 3, inputTokens: 300 });
    expect(report.unreadFiles).toBe(1);
  });
});

describe("the report", () => {
  it("keeps CoWork's own sessions apart, and gives them the answers they share", async () => {
    await put("claude/projects/-work-app/own.jsonl", jsonl([answer({ id: "m1", session: "own" })]));
    // Continued in a terminal: it starts with a copy of CoWork's session.
    await put(
      "claude/projects/-work-app/later.jsonl",
      jsonl([answer({ id: "m1", session: "later" }), answer({ id: "m2", session: "later" })]),
      NOW - 2 * HOUR,
    );
    await put(
      "codex/sessions/2026/12/29/rollout-x.jsonl",
      jsonl([meta("child", { session_id: "own-codex" }), tokenRecord("r1", usage(20, 0, 2))]),
    );
    const report = await read({
      ownSessions: ["own", "own-codex"].map((id) => ({ id, since: 0 })),
    });
    const claude = rowOf(report, "claude");
    expect([claude.inCowork.sessions, agentUsageTokens(claude.inCowork)]).toEqual([1, 1050]);
    expect([claude.outside.sessions, agentUsageTokens(claude.outside)]).toEqual([1, 1050]);
    const codex = rowOf(report, "codex");
    expect(agentUsageTokens(codex.inCowork)).toBe(22);
    expect(codex.outside.sessions).toBe(0);
    expect(codex.models).toEqual([]);
  });

  it("counts a chat from outside as CoWork's from when the person went on with it there", async () => {
    await put(
      "claude/projects/-work-app/chat.jsonl",
      jsonl([
        answer({ id: "m1", session: "chat", at: NOW - 3 * HOUR }),
        answer({ id: "m2", session: "chat", at: NOW - HOUR }),
      ]),
    );
    const report = await read({ ownSessions: [{ id: "chat", since: NOW - 2 * HOUR }] });
    const { inCowork, outside } = rowOf(report, "claude");
    expect([outside.sessions, agentUsageTokens(outside)]).toEqual([1, 1050]);
    expect([inCowork.sessions, agentUsageTokens(inCowork)]).toEqual([1, 1050]);
  });

  it("counts by when the answer came, not by the file", async () => {
    await put(
      "claude/projects/-work-app/s1.jsonl",
      jsonl([
        answer({ id: "old", at: NOW - 8 * DAY }),
        answer({ id: "in", at: NOW - 6 * DAY }),
        answer({ id: "future", at: NOW + HOUR }),
      ]),
    );
    expect(agentUsageTokens(rowOf(await read(), "claude").outside)).toBe(1050);
  });

  it("counts only the chosen folder", async () => {
    await put("claude/projects/a/s1.jsonl", jsonl([answer({ id: "m1", folder: "/work/app/web" })]));
    await put(
      "claude/projects/b/s2.jsonl",
      jsonl([answer({ id: "m2", session: "s2", folder: "/work/app-old" })]),
    );
    const { outside } = rowOf(await read({ folders: ["/work/app"] }), "claude");
    expect(outside.sessions).toBe(1);
  });

  it("says where the records begin, unless there are older ones", async () => {
    const file = "claude/projects/-work-app/s1.jsonl";
    await put(file, jsonl([answer({ id: "m1", at: NOW - 3 * DAY })]));
    expect(rowOf(await read(), "claude").recordsSince).toBe(NOW - 3 * DAY);
    expect(rowOf(await read({ startMs: NOW - 3.5 * DAY }), "claude").recordsSince).toBeUndefined();
    await put("claude/projects/-work-app/s0.jsonl", jsonl([answer({ id: "m0" })]), NOW - 30 * DAY);
    expect(rowOf(await read(), "claude").recordsSince).toBeUndefined();
  });

  it("reads on from where it was, and starts again when a file was replaced or is gone", async () => {
    const file = await put("claude/projects/-work-app/s1.jsonl", jsonl([answer({ id: "m1" })]));
    const total = async () => agentUsageTokens(rowOf(await read(), "claude").outside);
    expect(await total()).toBe(1050);
    const half = jsonl([answer({ id: "m2" })]);
    await fs.appendFile(file, half.slice(0, 40));
    expect(await total()).toBe(1050);
    await fs.appendFile(file, half.slice(40));
    expect(await total()).toBe(2100);
    await fs.writeFile(file, jsonl([answer({ id: "m3" })]));
    expect(await total()).toBe(1050);
    await fs.rm(file);
    expect(await total()).toBe(0);
  });

  it("stops in time, says so, and finishes the next time", async () => {
    await put("claude/projects/-work-app/s1.jsonl", jsonl([answer({ id: "m1" })]));
    const late = await read({ timeLimitMs: -1 });
    expect(late.partial).toBe("time");
    expect(agentUsageTokens(rowOf(late, "claude").outside)).toBe(0);
    const rest = await read();
    expect(rest.partial).toBeUndefined();
    expect(agentUsageTokens(rowOf(rest, "claude").outside)).toBe(1050);
  });

  it("stops when there is too much to remember", async () => {
    for (const id of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
      await put(`claude/projects/-work-app/${id}.jsonl`, jsonl([answer({ id, session: id })]));
    }
    expect((await read({ maxEntries: 2 })).partial).toBe("size");
  });

  it("makes room for a short period after a long one was too much", async () => {
    for (const id of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
      const at = NOW - 20 * DAY;
      await put(`claude/projects/-work-app/${id}.jsonl`, jsonl([answer({ id, at })]), at);
    }
    expect((await read({ startMs: NOW - 30 * DAY, maxEntries: 2 })).partial).toBe("size");
    await put("claude/projects/-work-app/new.jsonl", jsonl([answer({ id: "new" })]));
    const short = await read({ maxEntries: 2 });
    expect(short.partial).toBeUndefined();
    expect(agentUsageTokens(rowOf(short, "claude").outside)).toBe(1050);
  });

  it("doesn't say where the records begin when it didn't read them all", async () => {
    for (const id of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
      const at = NOW - 3 * DAY;
      await put(`claude/projects/-work-app/${id}.jsonl`, jsonl([answer({ id, at })]));
    }
    const short = await read({ maxEntries: 2 });
    expect(short.partial).toBe("size");
    expect(rowOf(short, "claude").recordsSince).toBeUndefined();
    expect(rowOf(await read(), "claude").recordsSince).toBe(NOW - 3 * DAY);
  });

  it("holds nothing that was said, and leaves out an agent without records", async () => {
    await put("claude/projects/-work-app/s1.jsonl", jsonl([answer({ id: "m1" })]));
    const report = await read({ codexHome: undefined });
    expect(report.agents.map(({ agent }) => agent)).toEqual(["claude"]);
    const text = JSON.stringify(report);
    for (const hidden of [SECRET, "/work/app", "s1", "m1"]) expect(text).not.toContain(hidden);
  });
});
