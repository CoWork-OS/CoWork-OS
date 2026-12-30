import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MAX_OUTSIDE_CHAT_MESSAGE_CHARS,
  MAX_OUTSIDE_CHAT_MESSAGES,
  MAX_OUTSIDE_CHAT_TITLE,
} from "../../../shared/outside-chats";
import { claudeCodeProjectKey } from "../../agent-import/claude-code-reader";
import { findClaudeChat, listClaudeChats, readClaudeChat } from "../claude-chats";

const NOW = Date.UTC(2027, 0, 10);
const HOUR = 60 * 60 * 1000;
type Json = Record<string, unknown>;
let base: string;
let claudeDir: string;
let app: string;

const chatId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const time = (minute: number) => new Date(NOW + minute * 60_000).toISOString();
const said = (content: unknown, more: Json = {}): Json => ({
  type: "user",
  message: { role: "user", content },
  cwd: app,
  entrypoint: "cli",
  ...more,
});
/** As in real records, the type comes after the message. */
const answer = (text: string, more: Json = {}): Json => ({
  message: { id: `m-${text.slice(0, 20)}`, role: "assistant", content: [{ type: "text", text }] },
  type: "assistant",
  cwd: app,
  entrypoint: "cli",
  ...more,
});
/** Gives records an id and a time, and links each to the one before unless it says otherwise. */
const linked = (records: Json[]): Json[] =>
  records.map((record, index) => ({
    parentUuid: index ? `u${index - 1}` : null,
    uuid: `u${index}`,
    timestamp: time(index),
    ...record,
  }));

async function write(
  n: number,
  records: (Json | string)[],
  {
    folder = app,
    age = n,
    name = chatId(n),
  }: { folder?: string; age?: number; name?: string } = {},
) {
  const file = path.join(claudeDir, "projects", claudeCodeProjectKey(folder), `${name}.jsonl`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const lines = records.map((record) =>
    typeof record === "string" ? record : JSON.stringify(record),
  );
  await fs.writeFile(file, `${lines.join("\n")}\n`);
  const at = new Date(NOW - age * HOUR);
  await fs.utimes(file, at, at);
  return file;
}
const options = () => ({ claudeDir, tmpdir: path.join(base, "tmp") });
const list = (more: Partial<Parameters<typeof listClaudeChats>[0]> = {}) =>
  listClaudeChats({ ...options(), ...more });
const titles = async () => (await list()).chats.map(({ title }) => title);
const texts = async (records: Json[], n = 1) =>
  (await readClaudeChat(await write(n, linked(records)))).messages.map(({ text }) => text);

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "cowork-chats-")));
  claudeDir = path.join(base, ".claude");
  app = path.join(base, "home/app");
  await fs.mkdir(app, { recursive: true });
  await fs.mkdir(path.join(base, "tmp/scratch"), { recursive: true });
});
afterEach(() => fs.rm(base, { recursive: true, force: true }));

describe("the list of Claude Code chats", () => {
  it("lists chats newest first and finds one again by its id", async () => {
    const older = await write(2, [said("Older"), answer("Yes")]);
    await write(1, [said("Newer"), answer("Yes")]);
    const chat = { source: "claude", folder: app };
    const first = { ...chat, id: chatId(1), title: "Newer", updatedAt: NOW - HOUR };
    const second = { ...chat, id: chatId(2), title: "Older", updatedAt: NOW - 2 * HOUR };
    expect(await list()).toEqual({ chats: [first, second], more: false });
    expect(await findClaudeChat(chatId(2), options())).toEqual({ ...second, file: older });
    expect(await findClaudeChat(chatId(3), options())).toBeNull();
    expect(await findClaudeChat(`../${path.basename(app)}`, options())).toBeNull();
    expect(await list({ claudeDir: path.join(base, "none") })).toEqual({ chats: [], more: false });
  });

  it("takes the best title there is", async () => {
    const talk = [said("First words"), answer("Yes"), said("More words")];
    const prompt = { type: "last-prompt", lastPrompt: "Last prompt" };
    const summary = { type: "summary", summary: "Summary" };
    const ai = [
      { type: "ai-title", aiTitle: "Old AI title" },
      { type: "ai-title", aiTitle: "AI title" },
    ];
    const custom = { type: "custom-title", customTitle: "Own title" };
    await write(1, [custom, ...talk, ...ai, summary, prompt]);
    await write(2, [...talk, ...ai, summary, prompt]);
    await write(3, [summary, ...talk, prompt]);
    await write(4, [said("<system-reminder>x</system-reminder>"), ...talk, prompt]);
    await write(5, [said("/clear"), said([{ type: "image" }]), answer("Yes"), prompt]);
    await write(6, [said("<command-name>/init</command-name>"), answer("Yes")]);
    // Nobody wrote anything here: another program began it.
    await write(7, linked([said("Caveat", { isMeta: true }), answer("Yes")]));
    expect(await titles()).toEqual([
      "Own title",
      "AI title",
      "Summary",
      "First words",
      "Last prompt",
      "/init",
    ]);
  });

  it("keeps a title on one line, and doesn't cut an emoji in half", async () => {
    await write(1, [said("One\n\ttwo\u0007 three"), answer("Yes")]);
    await write(2, [said(`${"x".repeat(MAX_OUTSIDE_CHAT_TITLE - 2)}😀😀`), answer("Yes")]);
    expect(await titles()).toEqual(["One two three", `${"x".repeat(MAX_OUTSIDE_CHAT_TITLE - 2)}…`]);
  });

  it("goes on in the newest folder that the record is filed under", async () => {
    // Both have the same key, so only the record tells them apart.
    const twin = path.join(base, "home-app");
    await fs.mkdir(twin);
    const elsewhere = { cwd: path.join(app, "src") };
    await write(1, [said("Moved", { cwd: twin }), answer("Yes"), said("Go", elsewhere)]);
    await write(2, [said("Other", elsewhere), answer("Yes", elsewhere)]);
    expect((await list()).chats).toMatchObject([{ id: chatId(1), folder: app }]);
  });

  it("looks further back when long records fill the end", async () => {
    const filler = { type: "file-history-snapshot", data: "x".repeat(200_000) };
    const elsewhere = { cwd: path.join(app, "src") };
    const moved = { type: "relocated", relocatedCwd: app };
    const yes = answer("Yes", elsewhere);
    await write(1, linked([filler, said("Hi"), answer("Yes"), filler]));
    await write(2, linked([filler, said("Go", elsewhere), yes, moved, filler, yes]));
    const fillers = Array.from({ length: 6 }, () => filler);
    await write(3, linked([filler, said("Far"), answer("Yes"), ...fillers]));
    expect((await list()).chats).toMatchObject([
      { id: chatId(1), folder: app, title: "Hi" },
      { id: chatId(2), folder: app, title: "Go" },
    ]);
  });

  it("leaves out chats that can't go on, and those of scripts and sub-agents", async () => {
    const gone = path.join(base, "home/gone");
    const temporary = path.join(base, "tmp/scratch");
    const file = path.join(base, "home/file");
    await fs.writeFile(file, "");
    for (const [n, folder] of [gone, temporary, file].entries()) {
      await write(n, [said("Hi", { cwd: folder }), answer("Yes", { cwd: folder })], { folder });
    }
    const script = { entrypoint: "sdk-cli" };
    await write(10, [said("Script", script), answer("Yes", script)]);
    await write(11, [said("No answer")]);
    await write(12, [said("Failed"), answer("Error", { isApiErrorMessage: true })]);
    await write(13, [said("Side"), answer("Yes", { isSidechain: true })]);
    await write(14, [said("Agent"), answer("Yes")], { name: `agent-${chatId(14)}` });
    await write(15, [said("Notes"), answer("Yes")], { name: "notes" });
    await write(16, ["not json", "[]", "null", ""]);
    await write(17, [said("Own"), answer("Yes")]);
    await write(18, [said("Script", script), answer("Yes"), said("Then me")]);
    await write(19, [
      said("Old version", { entrypoint: undefined }),
      answer("Yes", { entrypoint: undefined }),
    ]);
    const { chats, more } = await list({ skip: new Set([chatId(17)]) });
    expect(chats.map(({ id }) => id)).toEqual([chatId(18), chatId(19)]);
    expect(more).toBe(false);
    for (const n of [0, 1, 10, 11]) expect(await findClaudeChat(chatId(n), options())).toBeNull();
  });

  it("never follows a link or waits for a pipe", async () => {
    const file = await write(1, [said("Real"), answer("Yes")]);
    const link = path.join(path.dirname(file), `${chatId(2)}.jsonl`);
    await fs.symlink(file, link);
    const pipe = path.join(path.dirname(file), `${chatId(3)}.jsonl`);
    if (process.platform !== "win32") execFileSync("mkfifo", [pipe]);
    expect(await titles()).toEqual(["Real"]);
    await expect(readClaudeChat(link)).rejects.toThrow();
    await expect(readClaudeChat(pipe)).rejects.toThrow();
  });

  it("says when there are more", async () => {
    for (const n of [1, 2, 3]) await write(n, [said(`Chat ${n}`), answer("Yes")]);
    expect(await list({ limit: 2 })).toMatchObject({
      chats: [{ title: "Chat 1" }, { title: "Chat 2" }],
      more: true,
    });
    expect((await list({ limit: 3 })).more).toBe(false);
  });

  it("lists a chat that moved to another folder once", async () => {
    const other = path.join(base, "home/other");
    await fs.mkdir(other);
    await write(1, [said("Before"), answer("Yes")], { age: 5 });
    await write(1, [said("After", { cwd: other }), answer("Yes")], { folder: other, age: 1 });
    expect((await list()).chats).toMatchObject([{ title: "After", folder: other }]);
    expect(await findClaudeChat(chatId(1), options())).toMatchObject({ folder: other });
  });

  it("copes with lines longer than what it reads", async () => {
    const long = 'He said "cwd":"/nowhere" 😀\n'.repeat(5_000);
    const filler = { type: "file-history-snapshot", data: "x".repeat(200_000) };
    // The first line is cut at its end, and the last one at its start.
    await write(1, [said(`Start ${long}`), filler, answer(long)]);
    // What the person wrote is far from both ends.
    const output = said([{ type: "tool_result", content: long }]);
    await write(2, linked([answer(long), filler, said("In between"), filler, output]));
    const result = { tool_use_id: "t", type: "tool_result", content: `Output ${long}` };
    await write(3, linked([said([result]), filler, answer("Yes")]));
    const { chats } = await list();
    expect(chats).toMatchObject([
      { id: chatId(1), folder: app },
      { id: chatId(2), folder: app, title: "In between" },
    ]);
    expect(chats[0].title).toMatch(/^Start He said "cwd":"\/nowhere" 😀 He said .*…$/);
  });
});

describe("the messages of a Claude Code chat", () => {
  it("shows what was said, and nothing that a program put in", async () => {
    const tool = { type: "tool_use", id: "t", name: "Read", input: {} };
    const picture = { type: "image", source: {} };
    const block = (text: string) => ({ type: "text", text });
    const file = await write(
      1,
      linked([
        said("Caveat", { isMeta: true }),
        said("<local-command-stdout>x</local-command-stdout>"),
        said(
          "<command-message>fix</command-message>\n<command-name>/fix</command-name>\n<command-args>the bug</command-args>",
        ),
        { type: "attachment", attachment: { type: "date" } },
        { ...answer(""), message: { id: "m1", content: [{ type: "thinking", thinking: "Hm" }] } },
        { ...answer(""), message: { id: "m1", content: [block("Looking")] } },
        { ...answer(""), message: { id: "m1", content: [tool] } },
        said([{ type: "tool_result", tool_use_id: "t", content: "secret output" }]),
        { ...answer(""), message: { id: "m2", content: [block("Found"), block("it")] } },
        answer("API Error", { isApiErrorMessage: true }),
        { ...answer(""), message: { model: "<synthetic>", content: [block("No response")] } },
        { type: "system", subtype: "stop_hook_summary" },
        said([
          block("<system-reminder>a</system-reminder>"),
          block("Thanks <system-reminder>b</system-reminder>"),
          block("Go on"),
          picture,
        ]),
        said([picture, block("<ide_opened_file>c</ide_opened_file>")]),
        said("<task-notification>d</task-notification> Read the file"),
        said("<bash-input>ls</bash-input>"),
        said("<ci-monitor-event>x</ci-monitor-event>"),
        said("[Request interrupted by user]"),
        said("From another session", { origin: { kind: "peer" } }),
        said("<div>My own markup</div>"),
        answer("Done"),
      ]),
    );
    expect(await readClaudeChat(file)).toEqual({
      messages: [
        { role: "user", text: "/fix the bug", at: NOW + 2 * 60_000 },
        { role: "assistant", text: "Looking", at: NOW + 5 * 60_000 },
        { role: "assistant", text: "Found\n\nit", at: NOW + 8 * 60_000 },
        { role: "user", text: "Thanks\n\nGo on", at: NOW + 12 * 60_000 },
        { role: "user", text: "[Picture]", at: NOW + 13 * 60_000 },
        { role: "user", text: "<div>My own markup</div>", at: NOW + 19 * 60_000 },
        { role: "assistant", text: "Done", at: NOW + 20 * 60_000 },
      ],
      cut: false,
    });
  });

  it("joins the parts of one answer, also when tools ran side by side", async () => {
    const part = (block: Json, more: Json = {}) => ({
      ...answer("", more),
      message: { id: "m1", content: [block] },
    });
    const file = await write(
      1,
      linked([
        said("Go"),
        part({ type: "text", text: "One" }),
        part({ type: "tool_use", id: "a" }),
        part({ type: "text", text: "Two" }),
        part({ type: "tool_use", id: "b" }),
        said([{ type: "tool_result", tool_use_id: "b" }]),
        // The conversation goes on from the first tool, so the second part isn't on the way back.
        said([{ type: "tool_result", tool_use_id: "a" }], { parentUuid: "u2" }),
        answer("Done"),
      ]),
    );
    const { messages, cut } = await readClaudeChat(file);
    expect(messages.map(({ text }) => text)).toEqual(["Go", "One\n\nTwo", "Done"]);
    expect(messages[1].at).toBe(NOW + 3 * 60_000);
    expect(cut).toBe(false);
  });

  it("shows a message that was sent during an answer", async () => {
    const queued = (more: Json) => ({
      type: "attachment",
      attachment: { type: "queued_command", commandMode: "prompt", ...more },
    });
    expect(
      await texts([
        said("Go"),
        queued({ prompt: "Also this" }),
        queued({ prompt: [{ type: "text", text: "And that" }], origin: { kind: "human" } }),
        queued({ prompt: "Hidden", isMeta: true }),
        queued({ prompt: "Hidden", origin: { kind: "peer" } }),
        queued({ prompt: "Hidden", commandMode: "task-notification" }),
        answer("Done"),
      ]),
    ).toEqual(["Go", "Also this", "And that", "Done"]);
  });

  it("leaves out what the person took back", async () => {
    const records = [
      said("One"),
      answer("First"),
      said("Wrong"),
      answer("Oops"),
      said("Right", { parentUuid: "u1" }),
      answer("Good"),
      said("Side", { isSidechain: true }),
    ];
    expect(await texts(records)).toEqual(["One", "First", "Right", "Good"]);
    // Taken back, with nothing written since.
    const rewound = { type: "last-prompt", uuid: undefined, explicit: true, rewound: true };
    expect(await texts([...records, { ...rewound, leafUuid: "u1" }])).toEqual(["One", "First"]);
    expect(await texts([...records, { ...rewound, leafUuid: null }])).toEqual([]);
  });

  it("goes on through a compaction, without its summary", async () => {
    const boundary = { type: "system", subtype: "compact_boundary", parentUuid: null };
    const summary = said("This session is being continued", { isCompactSummary: true });
    const after = [summary, said("Two"), answer("Second")];
    const whole = [
      said("One"),
      answer("First"),
      { ...boundary, logicalParentUuid: "u1" },
      ...after,
    ];
    expect(await readClaudeChat(await write(1, linked(whole)))).toMatchObject({
      messages: [{ text: "One" }, { text: "First" }, { text: "Two" }, { text: "Second" }],
      cut: false,
    });
    // Claude Code may start the file anew here. The link then leads forward, or nowhere.
    for (const logicalParentUuid of ["u3", "gone", undefined]) {
      const anew = [{ ...boundary, logicalParentUuid }, ...after];
      expect(await readClaudeChat(await write(2, linked(anew)))).toMatchObject({
        messages: [{ text: "Two" }, { text: "Second" }],
        cut: true,
      });
      const tookBack = linked([...anew, said("Instead", { parentUuid: "u1" })]);
      expect(await readClaudeChat(await write(3, tookBack))).toMatchObject({
        messages: [{ text: "Instead" }],
        cut: true,
      });
    }
  });

  it("stops where the chain is broken", async () => {
    const file = await write(1, [
      ...linked([said("Lost"), answer("Lost too"), said("Here", { parentUuid: "missing" })]),
      '{"type":"assistant","uuid":"half',
    ]);
    expect(await readClaudeChat(file)).toEqual({
      messages: [{ role: "user", text: "Here", at: NOW + 2 * 60_000 }],
      cut: true,
    });
  });

  it("reads only the end of a long chat, and skips a line that is far too long", async () => {
    const records = linked([said("One"), answer("First"), said("Two"), answer("Second")]);
    const file = await write(1, records);
    const lines = (await fs.readFile(file, "utf8")).trimEnd().split("\n");
    const end = Buffer.byteLength(`${lines.slice(2).join("\n")}\n`);
    for (const [maxBytes, expected] of [
      [end, ["Two", "Second"]],
      [end - 1, ["Second"]],
      [1, []],
    ] as const) {
      const { messages, cut } = await readClaudeChat(file, { maxBytes });
      expect(messages.map(({ text }) => text)).toEqual(expected);
      expect(cut).toBe(maxBytes > 1);
    }
    const huge = linked([said("One"), answer("x".repeat(9 * 1024 * 1024)), said("Two")]);
    expect(await readClaudeChat(await write(2, huge))).toMatchObject({
      messages: [{ text: "Two" }],
      cut: true,
    });
    // Longer than one read, but not too long.
    const long = `${"x".repeat(1024 * 1024 - 100)}😀${"y".repeat(2 * 1024 * 1024)}`;
    expect(
      await texts([said("One"), said([{ type: "tool_result", content: long }]), said("Two")]),
    ).toEqual(["One", "Two"]);
  });

  it("shows the newest messages, and cuts very long ones", async () => {
    const many = Array.from({ length: MAX_OUTSIDE_CHAT_MESSAGES }, (_, index) => said(`${index}`));
    expect((await readClaudeChat(await write(1, linked(many)))).cut).toBe(false);
    const { messages, cut } = await readClaudeChat(
      await write(1, linked([...many, answer("z".repeat(MAX_OUTSIDE_CHAT_MESSAGE_CHARS + 1))])),
    );
    expect(messages).toHaveLength(MAX_OUTSIDE_CHAT_MESSAGES);
    expect(messages[0].text).toBe("1");
    expect(messages.at(-1)!.text).toHaveLength(MAX_OUTSIDE_CHAT_MESSAGE_CHARS);
    expect(messages.at(-1)!.text.endsWith("z…")).toBe(true);
    expect(cut).toBe(true);
  });

  it("takes a missing time from the message beside it, and never goes back", async () => {
    const none = { timestamp: undefined };
    const file = await write(
      1,
      linked([
        said("A", none),
        said("B"),
        said("C", { timestamp: "?" }),
        said("D", { timestamp: time(-9) }),
      ]),
    );
    const times = async () => (await readClaudeChat(file)).messages.map(({ at }) => at);
    expect(await times()).toEqual(Array(4).fill(NOW + 60_000));
    await write(1, linked([said("A", none)]), { age: 3 });
    expect(await times()).toEqual([NOW - 3 * HOUR]);
  });
});
