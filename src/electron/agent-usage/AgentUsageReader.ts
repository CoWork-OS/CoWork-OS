/**
 * Adds up what Claude Code and Codex wrote down about their token use, from their session files.
 * It runs in a worker (agent-usage-worker.ts), because a history can be tens of gigabytes. What was
 * read stays in memory, so the next report reads only what was written since.
 */
import type { Dirent } from "node:fs";
import * as fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import * as path from "node:path";
import { createZstdDecompress } from "node:zlib";
import type {
  AgentUsageModel,
  AgentUsageReport,
  AgentUsageRow,
  AgentUsageTotals,
} from "../../shared/agent-usage";
import type { HistoryAgent } from "../../shared/onboarding";
import { isPathInside } from "../utils/path-containment";
import {
  newSessionRecord,
  readClaudeLine,
  readCodexLine,
  type SessionRecord,
} from "./session-records";

const CHUNK_BYTES = 1024 * 1024;
/** Longer lines hold pictures or files, never a token count. */
const MAX_LINE_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 1_000_000;
const MAX_FILES = 100_000;
const CONCURRENCY = 4;
const TIME_LIMIT_MS = 60_000;
const SUBAGENT_DEPTH = 4;
const DAY_MS = 24 * 60 * 60 * 1000;
const PACKED = ".zst";

export interface OwnConversation {
  id: string;
  /** What was used from then on is CoWork's; 0 for a conversation it started itself. */
  since: number;
}

export interface AgentUsageReadOptions {
  /** Folders with the agents' records; an agent without one is left out. */
  claudeDir?: string;
  codexHome?: string;
  startMs: number;
  endMs: number;
  /** The conversations that CoWork's own sessions hold. */
  ownSessions: readonly OwnConversation[];
  /** Count only sessions that ran inside one of these. */
  folders?: readonly string[];
  timeLimitMs?: number;
  maxEntries?: number;
}

interface FoundFile {
  agent: HistoryAgent;
  file: string;
  size: number;
  modifiedAt: number;
  inode: number;
}

interface ReadFile extends FoundFile {
  record: SessionRecord;
  /** Everything before this has been read; it is the start of a line. */
  offset: number;
}

async function entriesOf(dir: string): Promise<Dirent[]> {
  return fs.readdir(dir, { withFileTypes: true }).catch(() => []);
}

/** Session files below `dir`; `depth` is how many more folders to go into. */
async function sessionFiles(dir: string, depth: number, found: string[]): Promise<void> {
  for (const entry of await entriesOf(dir)) {
    if (found.length >= MAX_FILES) return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && depth > 0) await sessionFiles(full, depth - 1, found);
    else if (entry.isFile() && /\.jsonl(?:\.zst)?$/.test(entry.name)) found.push(full);
  }
}

async function claudeFiles(claudeDir: string): Promise<string[]> {
  const found: string[] = [];
  const root = path.join(claudeDir, "projects");
  for (const folder of await entriesOf(root)) {
    if (!folder.isDirectory()) continue;
    const dir = path.join(root, folder.name);
    for (const entry of await entriesOf(dir)) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name.endsWith(".jsonl")) found.push(full);
      else if (entry.isDirectory())
        await sessionFiles(path.join(full, "subagents"), SUBAGENT_DEPTH, found);
    }
  }
  return found;
}

/** Codex packs old sessions and moves archived ones, so a session is known by its file's name. */
async function codexFiles(codexHome: string): Promise<string[]> {
  const found: string[] = [];
  await sessionFiles(path.join(codexHome, "sessions"), 3, found);
  await sessionFiles(path.join(codexHome, "archived_sessions"), 3, found);
  const byName = new Map<string, string>();
  for (const file of found) {
    const name = path.basename(file, PACKED);
    if (!byName.has(name) || !file.endsWith(PACKED)) byName.set(name, file);
  }
  return [...byName.values()];
}

/** Hands on whole lines, and counts the bytes up to the end of the last one. */
class Lines {
  consumed = 0;
  private parts: Buffer[] = [];
  private length = 0;

  constructor(private readonly onLine: (line: Buffer) => void) {}

  push(chunk: Buffer): void {
    let from = 0;
    for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, from)) {
      const rest = chunk.subarray(from, end);
      const length = this.length + rest.length;
      if (length <= MAX_LINE_BYTES) {
        this.onLine(this.length ? Buffer.concat([...this.parts, rest]) : rest);
      }
      this.consumed += length + 1;
      this.parts = [];
      this.length = 0;
      from = end + 1;
    }
    const rest = chunk.subarray(from);
    this.length += rest.length;
    if (this.length > MAX_LINE_BYTES) this.parts = [];
    // The chunk's memory is used again for the next one.
    else if (rest.length) this.parts.push(Buffer.from(rest));
  }
}

const noTotals = (): AgentUsageTotals => ({
  sessions: 0,
  inputTokens: 0,
  cachedTokens: 0,
  outputTokens: 0,
  cost: 0,
  unpricedTokens: 0,
});

export class AgentUsageReader {
  private readonly files = new Map<string, ReadFile>();

  async read(options: AgentUsageReadOptions): Promise<AgentUsageReport> {
    const deadline = Date.now() + (options.timeLimitMs ?? TIME_LIMIT_MS);
    const maxEntries = options.maxEntries ?? MAX_ENTRIES;
    const agents: HistoryAgent[] = [];
    if (options.claudeDir) agents.push("claude");
    if (options.codexHome) agents.push("codex");
    const names = {
      claude: options.claudeDir ? await claudeFiles(options.claudeDir) : [],
      codex: options.codexHome ? await codexFiles(options.codexHome) : [],
    };
    const wanted: FoundFile[] = [];
    const older = new Set<HistoryAgent>();
    let unreadFiles = 0;
    let partial: AgentUsageReport["partial"];
    for (const agent of agents) {
      for (const file of names[agent]) {
        const stat = await fs.lstat(file).catch(() => null);
        if (!stat?.isFile()) continue;
        // Nothing in a file can be newer than its last change.
        if (stat.mtimeMs < options.startMs) older.add(agent);
        else
          wanted.push({
            agent,
            file,
            size: stat.size,
            modifiedAt: stat.mtimeMs,
            inode: stat.ino,
          });
      }
    }
    // Files that were deleted or packed must not be counted from memory.
    const present = new Set([...names.claude, ...names.codex]);
    let held = 0;
    for (const [file, known] of this.files) {
      if (!present.has(file)) this.files.delete(file);
      else held += known.record.entries.size;
    }

    if (held > maxEntries) {
      // A longer period filled the memory. Make room for the one asked for now.
      const needed = new Set(wanted.map(({ file }) => file));
      for (const [file, known] of this.files) {
        if (needed.has(file)) continue;
        held -= known.record.entries.size;
        this.files.delete(file);
      }
    }

    wanted.sort((a, b) => b.modifiedAt - a.modifiedAt);
    let next = 0;
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (next < wanted.length && !partial) {
          const found = wanted[next++];
          const before = this.files.get(found.file)?.record.entries.size ?? 0;
          const outcome = await this.readFile(found, deadline);
          if (outcome === "failed") unreadFiles += 1;
          if (outcome === "late") partial = "time";
          held += (this.files.get(found.file)?.record.entries.size ?? 0) - before;
          if (held > maxEntries) partial ??= "size";
        }
      }),
    );

    const read = wanted.flatMap(({ file }) => this.files.get(file) ?? []);
    return {
      agents: agents.map((agent) =>
        this.row(
          agent,
          read.filter((entry) => entry.agent === agent),
          // What wasn't read can be older than everything that was.
          older.has(agent) || partial !== undefined || unreadFiles > 0,
          options,
        ),
      ),
      unreadFiles,
      ...(partial ? { partial } : {}),
      readAt: Date.now(),
    };
  }

  private async readFile(found: FoundFile, deadline: number): Promise<"read" | "failed" | "late"> {
    const packed = found.file.endsWith(PACKED);
    const known = this.files.get(found.file);
    // Sessions are only added to. One that was replaced or cut is read again from the start.
    const same = known && known.inode === found.inode && found.size >= known.size;
    if (same && known.size === found.size && known.modifiedAt === found.modifiedAt) return "read";
    if (Date.now() > deadline) return "late";
    const state: ReadFile =
      same && !packed
        ? { ...known, ...found }
        : { ...found, record: newSessionRecord(), offset: 0 };
    const name = path.basename(found.file, PACKED);
    const lines = new Lines((line) => {
      if (found.agent === "claude") readClaudeLine(line, state.record);
      else readCodexLine(line, state.record, name);
    });
    try {
      const finished = packed
        ? await this.unpack(found.file, lines, deadline)
        : await this.readRest(found, state.offset, lines, deadline);
      state.offset += lines.consumed;
      // Not up to date yet, so the next report goes on from here.
      if (!finished) state.size = Math.min(state.offset, found.size - 1);
      if (finished || !packed) this.files.set(found.file, state);
      return finished ? "read" : "late";
    } catch {
      return "failed";
    }
  }

  private async readRest(
    found: FoundFile,
    from: number,
    lines: Lines,
    deadline: number,
  ): Promise<boolean> {
    const handle = await fs.open(found.file, "r");
    try {
      const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
      for (let at = from; at < found.size;) {
        if (Date.now() > deadline) return false;
        const length = Math.min(buffer.length, found.size - at);
        const { bytesRead } = await handle.read(buffer, 0, length, at);
        if (!bytesRead) break;
        lines.push(buffer.subarray(0, bytesRead));
        at += bytesRead;
      }
      return true;
    } finally {
      await handle.close();
    }
  }

  private async unpack(file: string, lines: Lines, deadline: number): Promise<boolean> {
    const source = createReadStream(file);
    const unpacked = createZstdDecompress();
    source.once("error", (error) => unpacked.destroy(error));
    try {
      for await (const chunk of source.pipe(unpacked)) {
        if (Date.now() > deadline) return false;
        lines.push(chunk as Buffer);
      }
      return true;
    } finally {
      source.destroy();
      unpacked.destroy();
    }
  }

  private row(
    agent: HistoryAgent,
    files: ReadFile[],
    mayHaveOlder: boolean,
    options: AgentUsageReadOptions,
  ): AgentUsageRow {
    const own = new Map(options.ownSessions.map(({ id, since }) => [id, since]));
    const ownSince = (file: ReadFile) =>
      Math.min(...file.record.ids.map((id) => own.get(id) ?? Infinity));
    const isOwn = (file: ReadFile) => ownSince(file) < Infinity;
    const outside = noTotals();
    const inCowork = noTotals();
    const models = new Map<string, AgentUsageModel>();
    const counted = new Set<string>();
    const sessions = new Map<AgentUsageTotals, Set<string>>([
      [outside, new Set()],
      [inCowork, new Set()],
    ]);
    let oldest = Infinity;
    // A session continued elsewhere starts with a copy of the first one's answers. They belong to
    // the first: to CoWork's when it was one of them, otherwise to the older file.
    const ordered = [...files].sort(
      (a, b) => Number(isOwn(b)) - Number(isOwn(a)) || a.modifiedAt - b.modifiedAt,
    );
    for (const file of ordered) {
      const { record } = file;
      const since = ownSince(file);
      const inFolder =
        !options.folders ||
        (record.folder !== undefined &&
          options.folders.some((folder) => isPathInside(folder, record.folder!)));
      for (const entry of record.entries.values()) {
        oldest = Math.min(oldest, entry.at);
        if (entry.at < options.startMs || entry.at > options.endMs) continue;
        if (counted.has(entry.id)) continue;
        counted.add(entry.id);
        if (!inFolder) continue;
        const tokens = entry.input + entry.output;
        const totals = entry.at >= since ? inCowork : outside;
        totals.inputTokens += entry.input;
        totals.cachedTokens += entry.cached;
        totals.outputTokens += entry.output;
        if (entry.cost === null) totals.unpricedTokens += tokens;
        else totals.cost += entry.cost;
        sessions.get(totals)!.add(record.session ?? file.file);
        if (totals !== outside) continue;
        const model = models.get(entry.model) ?? { model: entry.model, tokens: 0, cost: null };
        model.tokens += tokens;
        if (entry.cost !== null) model.cost = (model.cost ?? 0) + entry.cost;
        models.set(entry.model, model);
      }
    }
    outside.sessions = sessions.get(outside)!.size;
    inCowork.sessions = sessions.get(inCowork)!.size;
    return {
      agent,
      outside,
      inCowork,
      models: [...models.values()].sort((a, b) => b.tokens - a.tokens),
      ...(!mayHaveOlder && Number.isFinite(oldest) && oldest > options.startMs + DAY_MS
        ? { recordsSince: oldest }
        : {}),
    };
  }
}
