/**
 * Finds the chats someone had with Claude Code outside CoWork, and reads what was said in one of
 * them (docs/outside-chats.md). It only reads.
 *
 * A record can be hundreds of megabytes, so the list reads just both ends of each file.
 */
import { constants, type Stats } from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
  CLAUDE_CODE_CHATS,
  MAX_OUTSIDE_CHAT_MESSAGE_CHARS,
  MAX_OUTSIDE_CHAT_MESSAGES,
  MAX_OUTSIDE_CHAT_TITLE,
  MAX_OUTSIDE_CHATS,
  type OutsideChat,
  type OutsideChatHistory,
  type OutsideChatList,
  type OutsideChatMessage,
} from "../../shared/outside-chats";
import { claudeCodeProjectKey } from "../agent-import/claude-code-reader";
import { isClaudeSessionId } from "../agent/claude-code/runner";
import { isPathInside } from "../utils/path-containment";
import { cutText, isFolder, oneLine } from "./chat-text";

const END_BYTES = 64 * 1024;
/** Long records can fill an end, so a file that shows too little is read once more. */
const WIDE_END_BYTES = 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const MAX_CHAT_BYTES = 32 * 1024 * 1024;
/** Enough for years of chats, even when most of them can't be listed. */
const MAX_FILES_READ = 5_000;
const CONCURRENCY = 16;
const PICTURE = "[Picture]";

export interface ClaudeChatsOptions {
  claudeDir: string;
  /** Replaces the temporary folders of this computer. */
  tmpdir?: string;
  limit?: number;
}

type FoundChat = OutsideChat & { file: string };
type Fields = Record<string, unknown>;

interface ChatFile {
  id: string;
  file: string;
  /** Claude Code's name for the folder that the chat belongs to. */
  key: string;
  modifiedAt: number;
}

/** Newest first. `skip` holds conversation ids that must not be listed. */
export async function listClaudeChats(
  options: ClaudeChatsOptions & { skip?: ReadonlySet<string> },
): Promise<OutsideChatList> {
  const limit = options.limit ?? MAX_OUTSIDE_CHATS;
  const files = await chatFiles(options.claudeDir, (id) => !options.skip?.has(id));
  const temporary = await temporaryFolders(options.tmpdir);
  const found: (FoundChat | null)[] = [];
  let count = 0;
  const read = await eachOf(
    files.slice(0, MAX_FILES_READ),
    async (file, index) => {
      found[index] = await describeChat(file, temporary);
      if (found[index]) count++;
    },
    () => count < limit,
  );
  const chats = new Map<string, OutsideChat>();
  for (const chat of found) {
    // A chat that moved to another folder may have left its older record behind.
    if (!chat || chats.has(chat.id)) continue;
    const { file: _file, ...listed } = chat;
    chats.set(chat.id, listed);
  }
  return {
    chats: [...chats.values()].slice(0, limit),
    more: read < files.length || chats.size > limit,
  };
}

/** One chat by id, looked up again on disk; null when it is gone or can't be continued. */
export async function findClaudeChat(
  id: string,
  options: ClaudeChatsOptions,
): Promise<FoundChat | null> {
  if (!isClaudeSessionId(id)) return null;
  const temporary = await temporaryFolders(options.tmpdir);
  for (const file of await chatFiles(options.claudeDir, (other) => other === id)) {
    const chat = await describeChat(file, temporary);
    if (chat) return chat;
  }
  return null;
}

/** What was said in a chat, without the branches the person took back. Rejects if it can't be read. */
export async function readClaudeChat(
  file: string,
  options: { maxBytes?: number } = {},
): Promise<OutsideChatHistory> {
  return withFile(file, async (handle, stat) => {
    const entries = new Map<string, Entry>();
    let newest: string | undefined;
    await eachLine(handle, stat.size, options.maxBytes ?? MAX_CHAT_BYTES, (line) => {
      // A quote inside a JSON string is escaped, so this finds a field and never something said.
      if (line.includes('"uuid":"')) {
        const record = parseObject(line.toString("utf8"));
        if (!record || typeof record.uuid !== "string" || record.isSidechain === true) return;
        entries.set(record.uuid, entryOf(record, entries));
        if (record.type === "user" || record.type === "assistant") newest = record.uuid;
      } else if (line.includes('"rewound":true')) {
        // The person went back and has not written since: the program goes on from there.
        const record = parseObject(line.toString("utf8"));
        if (record?.type === "last-prompt") newest = textOf(record.leafUuid);
      }
    });
    const { messages, cut } = conversation(entries, newest);
    // Never back in time: a message has the time it was typed, which can be during the answer before.
    let at = messages.find((message) => message.at)?.at ?? Math.round(stat.mtimeMs);
    for (const message of messages) message.at = at = Math.max(at, message.at);
    return { messages, cut };
  });
}

// ---- The list

async function chatFiles(claudeDir: string, wanted: (id: string) => boolean): Promise<ChatFile[]> {
  const root = path.join(claudeDir, "projects");
  const files: ChatFile[] = [];
  await eachOf(await folderEntries(root), async (folder) => {
    if (!folder.isDirectory()) return;
    for (const entry of await folderEntries(path.join(root, folder.name))) {
      const id = path.basename(entry.name, ".jsonl");
      // Other files here belong to sub-agents. A link could lead anywhere.
      if (!entry.isFile() || entry.name === id || !isClaudeSessionId(id) || !wanted(id)) continue;
      const file = path.join(root, folder.name, entry.name);
      const stat = await fs.lstat(file).catch(() => null);
      if (stat) files.push({ id, file, key: folder.name, modifiedAt: Math.round(stat.mtimeMs) });
    }
  });
  return files.sort((a, b) => b.modifiedAt - a.modifiedAt);
}

const folderEntries = (dir: string) => fs.readdir(dir, { withFileTypes: true }).catch(() => []);

function temporaryFolders(tmpdir?: string): Promise<string[]> {
  const folders = tmpdir ? [tmpdir] : [os.tmpdir(), "/tmp", "/private/tmp", "/var/folders"];
  return Promise.all(folders.map((dir) => fs.realpath(dir).catch(() => path.resolve(dir))));
}

/** Null when the chat can't be continued, or isn't one that the person had. */
async function describeChat(
  { id, file, key, modifiedAt }: ChatFile,
  temporary: readonly string[],
): Promise<FoundChat | null> {
  const ends = await readEnds(file, key).catch(() => null);
  if (!ends?.answered || !ends.folder) return null;
  const { head, records, folder } = ends;
  // A chat that a script began and the person went on with counts as theirs.
  const startedBy = records.flatMap(({ entrypoint }) => textOf(entrypoint) ?? []);
  if (startedBy.length > 0 && startedBy.every((name) => name.startsWith("sdk"))) return null;
  if (!(await isFolder(folder))) return null;
  const real = await fs.realpath(folder).catch(() => null);
  if (!real || temporary.some((root) => isPathInside(root, real))) return null;
  const said = head.flatMap((record) => userText(record) ?? []);
  const title = titleOf(records, said) ?? (await titleInside(file).catch(() => null));
  if (!title) return null;
  return {
    source: CLAUDE_CODE_CHATS,
    id,
    title,
    folder,
    updatedAt: modifiedAt,
    file,
  };
}

/** For a chat whose ends tell nothing; null when the person wrote nothing in all of it. */
async function titleInside(file: string): Promise<string | null> {
  const { messages, cut } = await readClaudeChat(file);
  const said = messages.flatMap(({ role, text }) => (role === "user" ? text : []));
  return titleOf([], said) ?? (cut ? "Untitled chat" : null);
}

/** `said` is what the person wrote, oldest first. */
function titleOf(records: readonly Fields[], said: readonly string[]): string | undefined {
  const all = (type: string, field: string) =>
    records.flatMap((record) => (record.type === type ? (textOf(record[field]) ?? []) : []));
  const prompts = all("last-prompt", "lastPrompt").flatMap((prompt) => ownText(prompt) || []);
  // "/clear" or a picture says little about a chat.
  const telling = (text: string) => text !== PICTURE && !/^\/\S+$/.test(text);
  const candidates = [
    all("custom-title", "customTitle").at(-1),
    all("ai-title", "aiTitle").at(-1),
    all("summary", "summary").at(-1),
    said.find(telling),
    prompts.findLast(telling),
    said[0],
  ];
  for (const candidate of candidates) {
    const title = oneLine(candidate ?? "", MAX_OUTSIDE_CHAT_TITLE);
    if (title) return title;
  }
  return undefined;
}

interface Ends {
  head: Fields[];
  /** Of both ends, oldest first. */
  records: Fields[];
  answered: boolean;
  folder?: string;
}

async function readEnds(file: string, key: string): Promise<Ends> {
  return withFile(file, async (handle, { size }) => {
    const read = async (position: number, length: number) => {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position);
      return buffer.toString("utf8", 0, bytesRead).split("\n");
    };
    const look = (head: Fields[], tail: Fields[]): Ends => {
      const records = [...head, ...tail];
      return { head, records, answered: records.some(isAnswer), folder: folderOf(records, key) };
    };
    if (size <= 2 * END_BYTES) return look(recordsOf(await read(0, size)), []);
    const head = recordsOf(await read(0, END_BYTES));
    const lookFrom = async (start: number) => {
      const [first, ...rest] = await read(start, size - start);
      return look(head, [cutRecord(first, "end"), ...recordsOf(rest)]);
    };
    const ends = await lookFrom(size - END_BYTES);
    if (ends.answered && ends.folder) return ends;
    return lookFrom(Math.max(END_BYTES, size - WIDE_END_BYTES));
  });
}

/** The program finds a conversation only from the folder that its record is filed under. */
const folderOf = (records: readonly Fields[], key: string): string | undefined =>
  records
    .map(({ cwd, relocatedCwd }) => textOf(cwd) ?? textOf(relocatedCwd))
    .findLast((cwd) => cwd && path.isAbsolute(cwd) && claudeCodeProjectKey(cwd) === key);

const recordsOf = (lines: string[]): Fields[] =>
  lines.filter(Boolean).map((line) => parseObject(line) ?? cutRecord(line, "start"));

/**
 * What can still be told from the start or the end of a line. A quote inside a JSON string is
 * escaped, so these find fields and never something that was said.
 */
function cutRecord(line: string, part: "start" | "end"): Fields {
  const field = (name: string) => {
    const found = [...line.matchAll(new RegExp(`"${name}":("(?:[^"\\\\]|\\\\.)*")`, "g"))];
    return found.length ? parseJson(found.at(-1)![1]) : undefined;
  };
  // The kind of record is written before a message of the person, and after one of the program.
  const kinds = [...line.matchAll(/"(?:type|role)":"(user|assistant)"/g)];
  const type = kinds.at(part === "start" ? 0 : -1)?.[1];
  const record: Fields = {
    type,
    cwd: field("cwd"),
    entrypoint: field("entrypoint"),
    isSidechain: line.includes('"isSidechain":true'),
  };
  if (part === "start" && type === "user" && !line.includes('"tool_use_id":"')) {
    // The first whole characters of a long message are enough for a title.
    const said = /"(?:content|text)":"((?:[^"\\]|\\u[\da-f]{4}|\\[^u]){1,1000})/i.exec(line);
    if (said) record.message = { content: parseJson(`"${said[1]}"`) };
  }
  return record;
}

// ---- One chat

/** What is kept of a record. All kinds of records are links between the messages. */
interface Entry {
  parent?: string;
  text?: string;
  /** Claude Code writes one record for each part of an answer; they share this id. */
  answer?: string;
  at: number;
  /** Here the program replaced everything before by a summary. */
  compacted: boolean;
}

function entryOf(record: Fields, before: ReadonlyMap<string, Entry>): Entry {
  const answer = isAnswer(record);
  const text = answer ? textBlocks(record.message).join("\n\n") : userText(record);
  // Where the program starts its record anew with a summary, this one leads forward, or nowhere.
  const logical = textOf(record.logicalParentUuid);
  return {
    parent: textOf(record.parentUuid) ?? (logical && before.has(logical) ? logical : undefined),
    ...(text ? { text } : {}),
    ...(answer
      ? { answer: textOf((record.message as Fields | undefined)?.id) ?? String(record.uuid) }
      : {}),
    at: Date.parse(textOf(record.timestamp) ?? "") || 0,
    compacted: record.subtype === "compact_boundary" || record.isCompactSummary === true,
  };
}

/** Follows the conversation back from its newest record. */
function conversation(
  entries: ReadonlyMap<string, Entry>,
  newest: string | undefined,
): OutsideChatHistory {
  const answers = new Map<string, Entry[]>();
  for (const entry of entries.values()) {
    if (!entry.answer || !entry.text) continue;
    const parts = answers.get(entry.answer);
    if (parts) parts.push(entry);
    else answers.set(entry.answer, [entry]);
  }
  const messages: OutsideChatMessage[] = [];
  const add = (role: OutsideChatMessage["role"], text: string, at: number) =>
    messages.push({ role, text: cutText(text, MAX_OUTSIDE_CHAT_MESSAGE_CHARS), at });
  const seen = new Set<string>();
  let cut = false;
  for (let id = newest; id;) {
    const entry = entries.get(id);
    if (!entry || seen.has(id) || messages.length > MAX_OUTSIDE_CHAT_MESSAGES) {
      cut = true;
      break;
    }
    seen.add(id);
    if (entry.answer) {
      // All parts at once: with several tools in one answer, not every part is on the way back.
      const parts = answers.get(entry.answer);
      answers.delete(entry.answer);
      if (parts) add("assistant", parts.map(({ text }) => text).join("\n\n"), parts.at(-1)!.at);
    } else if (entry.text) add("user", entry.text, entry.at);
    if (!entry.parent && entry.compacted) cut = true;
    id = entry.parent;
  }
  if (messages.length > MAX_OUTSIDE_CHAT_MESSAGES) {
    messages.length = MAX_OUTSIDE_CHAT_MESSAGES;
    cut = true;
  }
  return { messages: messages.reverse(), cut };
}

/** An answer of the model, not a notice that the program wrote in its place. */
const isAnswer = (record: Fields): boolean =>
  record.type === "assistant" &&
  record.isSidechain !== true &&
  record.isApiErrorMessage !== true &&
  (record.message as Fields | undefined)?.model !== "<synthetic>";

/** What the person wrote; undefined for everything that a program put in under their name. */
function userText(record: Fields): string | undefined {
  let source = record;
  let message = record.message as Fields | undefined;
  if (record.type === "attachment") {
    // A message sent while an answer was being written is kept as an attachment.
    source = (record.attachment ?? {}) as Fields;
    if (source.type !== "queued_command" || source.commandMode !== "prompt") return undefined;
    message = { content: source.prompt };
  } else if (record.type !== "user") return undefined;
  if (record.isSidechain === true || record.isCompactSummary === true) return undefined;
  if (source.isMeta === true) return undefined;
  const from = (source.origin as Fields | null | undefined)?.kind;
  if (from !== undefined && from !== "human") return undefined;
  const text = textBlocks(message)
    .flatMap((block) => ownText(block) || [])
    .join("\n\n");
  if (text) return text;
  const content = message?.content;
  return Array.isArray(content) && content.some((block) => block?.type === "image")
    ? PICTURE
    : undefined;
}

function textBlocks(message: unknown): string[] {
  const content = (message as Fields | undefined)?.content;
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((block) =>
    block?.type === "text" && typeof block.text === "string" && block.text.trim()
      ? [block.text.trim()]
      : [],
  );
}

const REMINDERS = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
/** Notes that a program puts in front of what the person wrote. */
const NOTES_BEFORE =
  /^(?:\s*<(artifact-view-context|ide_[a-z_]+|new-diagnostics|wake)[ >][\s\S]*?<\/\1>)+/;
const WRITTEN_BY_PROGRAM =
  /^(?:<(?:system-reminder|local-command-[a-z]+|bash-[a-z]+|task-notification|[a-z-]+-event|user-memory-input|user-prompt-submit-hook|teammate-message|cross-session-message|fork-boilerplate)[ >]|\[Request interrupted by user[^\]]*\]$)/;

/** A text without what a program added; empty when a program wrote all of it. */
function ownText(text: string): string {
  const own = text.replace(REMINDERS, "").replace(NOTES_BEFORE, "").trim();
  if (/^<command-(?:name|message|args)>/.test(own)) {
    const part = (tag: string) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(own)?.[1].trim();
    const name = part("command-name")?.replace(/^\//, "");
    return name ? `/${name} ${part("command-args") ?? ""}`.trim() : "";
  }
  return WRITTEN_BY_PROGRAM.test(own) ? "" : own;
}

// ---- Files

/** Regular files only: a link could lead anywhere, and opening a pipe would wait for ever. */
async function withFile<T>(
  file: string,
  read: (handle: fs.FileHandle, stat: Stats) => Promise<T>,
): Promise<T> {
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = constants;
  if (!(await fs.lstat(file)).isFile()) throw new Error("This is not a chat's file.");
  // The flags keep that true if something else takes the file's place now.
  const handle = await fs.open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("This is not a chat's file.");
    return await read(handle, stat);
  } finally {
    await handle.close();
  }
}

/** The whole lines in the last `maxBytes` of a file, without those that are far too long. */
async function eachLine(
  handle: fs.FileHandle,
  size: number,
  maxBytes: number,
  onLine: (line: Buffer) => void,
): Promise<void> {
  // From one byte earlier: if that is a line break, the first line is whole.
  let position = Math.max(0, size - maxBytes - 1);
  let skipping = position > 0;
  let parts: Buffer[] = [];
  let length = 0;
  const finish = () => {
    if (!skipping && length > 0) onLine(parts.length === 1 ? parts[0] : Buffer.concat(parts));
    parts = [];
    length = 0;
    skipping = false;
  };
  while (position < size) {
    const wanted = Math.min(CHUNK_BYTES, size - position);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(wanted), 0, wanted, position);
    if (bytesRead === 0) break;
    position += bytesRead;
    for (let start = 0; start < bytesRead;) {
      const lineBreak = buffer.indexOf("\n", start);
      const end = lineBreak < 0 ? bytesRead : lineBreak;
      length += end - start;
      if (length > MAX_LINE_BYTES) {
        skipping = true;
        parts = [];
      }
      if (!skipping) parts.push(buffer.subarray(start, end));
      if (end < bytesRead) finish();
      start = end + 1;
    }
  }
  finish();
}

/** Resolves to how many items were taken, in order; `goOn` can end it early. */
async function eachOf<T>(
  items: readonly T[],
  run: (item: T, index: number) => Promise<void>,
  goOn: () => boolean = () => true,
): Promise<number> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length && goOn()) {
        const index = next++;
        await run(items[index], index);
      }
    }),
  );
  return next;
}

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseObject(text: string): Fields | null {
  const value = parseJson(text);
  return value && typeof value === "object" ? (value as Fields) : null;
}
