/**
 * Finds the folders someone works in from the session history of their own Claude Code and Codex
 * (docs/first-result-onboarding.md). It runs only after they ask for it.
 *
 * Only the start of each session file is read, and only its folder is taken from it. Sign-in files
 * are never opened. Every step is bounded, because a history can be tens of gigabytes.
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
  MAX_FOUND_PROJECTS,
  type AgentHistoryUsage,
  type FoundProject,
  type FoundProjects,
  type HistoryAgent,
} from "../../shared/onboarding";
import { isProtectedFilesystemPath } from "../security/access-profile-paths";
import { isPathInside } from "../utils/path-containment";

const HEAD_BYTES = 64 * 1024;
const TAIL_BYTES = 256 * 1024;
const MAX_GIT_CONFIG_BYTES = 256 * 1024;
const MAX_SESSION_FILES = 5_000;
const CONCURRENCY = 16;
const TIME_LIMIT_MS = 20_000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** A folder of Claude Code's history belongs to one place, so a few of its files are enough. */
const FILES_PER_CLAUDE_FOLDER = 3;
const FILES_FOR_LIMITS = 5;
/** Too broad to hand over as one project. */
const BROAD_HOME_FOLDERS = new Set(["Desktop", "Documents", "Downloads", "Library"]);

export interface FindProjectsOptions {
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  tmpdir?: string;
  now?: number;
  timeLimitMs?: number;
  includeUsage?: boolean;
  maxSessionFiles?: number;
  /** Folders that are projects in CoWork already. */
  known?: readonly string[];
}

interface SessionFile {
  file: string;
  modifiedAt: number;
}

async function eachOf<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) await run(items[next++]);
    }),
  );
}

/** Regular files only: opening a pipe would wait for ever. */
async function readPart(file: string, bytes: number, from: "start" | "end"): Promise<string> {
  const stat = await fs.lstat(file);
  if (!stat.isFile()) return "";
  const handle = await fs.open(file, "r");
  try {
    const length = Math.min(bytes, stat.size);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(
      buffer,
      0,
      length,
      from === "start" ? 0 : stat.size - length,
    );
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The folder a session ran in, from the start of its file. */
export function sessionFolder(head: string): string | null {
  for (const line of head.split("\n")) {
    const record = parseObject(line);
    if (record) {
      const payload = record.type === "session_meta" ? record.payload : record;
      const cwd = (payload as Record<string, unknown> | undefined)?.cwd;
      if (typeof cwd === "string" && cwd) return cwd;
      continue;
    }
    // A line longer than what was read. A quote inside a JSON string is escaped, so this matches
    // a field and never something that was said in the session.
    const field = /"cwd":("(?:[^"\\]|\\.)*")/.exec(line);
    if (field) {
      try {
        return (JSON.parse(field[1]) as string) || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** "github.com/owner/repo" from any spelling of a remote, without a user name or password. */
export function describeRemote(url: string): string | undefined {
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(url);
  let host: string;
  let repo: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      host = parsed.hostname;
      repo = parsed.pathname;
    } catch {
      return undefined;
    }
  } else if (scp && scp[1].length > 1) {
    host = scp[1];
    repo = scp[2].split(/[?#]/)[0];
  } else return undefined;
  repo = repo
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");
  if (!host || !repo) return undefined;
  return `${host}/${repo}`.slice(0, 200);
}

function originOf(config: string): string | undefined {
  let inOrigin = false;
  for (const line of config.split("\n")) {
    const section = /^\s*\[(.+)\]\s*$/.exec(line);
    if (section) inOrigin = section[1].trim() === 'remote "origin"';
    else if (inOrigin) {
      const url = /^\s*url\s*=\s*(\S+)\s*$/.exec(line)?.[1];
      if (url) return describeRemote(url);
    }
  }
  return undefined;
}

/** The repository a folder belongs to. A linked worktree counts as its main repository. */
async function repositoryOf(
  folder: string,
  home: string,
): Promise<{ root: string; remote?: string }> {
  const { root, config } = await readRepository(folder, home);
  return { root, remote: config === undefined ? undefined : originOf(config) };
}

/** A folder's repository and its Git settings, read without starting Git in that folder. */
export async function readRepository(
  folder: string,
  home: string,
): Promise<{ root: string; config?: string }> {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    // Someone may keep their whole home folder in git; it isn't the project.
    if (isPathInside(dir, home) || path.dirname(dir) === dir) return { root: folder };
    const dotGit = path.join(dir, ".git");
    const stat = await fs.lstat(dotGit).catch(() => null);
    if (!stat) continue;
    let root = dir;
    let gitDir = dotGit;
    if (stat.isFile()) {
      const target = /^gitdir:\s*(.+?)\s*$/m.exec(await readPart(dotGit, 4096, "start"))?.[1];
      if (!target) return { root };
      gitDir = path.resolve(dir, target);
      const main = path.dirname(path.dirname(gitDir));
      if (path.basename(path.dirname(gitDir)) === "worktrees" && path.basename(main) === ".git") {
        const mainRoot = await fs.realpath(path.dirname(main)).catch(() => null);
        if (!mainRoot) return { root };
        root = mainRoot;
        gitDir = main;
      }
    }
    const config = await readPart(path.join(gitDir, "config"), MAX_GIT_CONFIG_BYTES, "start").catch(
      () => "",
    );
    return { root, config };
  }
}

function isProjectFolder(folder: string, home: string, temporary: readonly string[]): boolean {
  if (path.dirname(folder) === folder || isPathInside(folder, home)) return false;
  if (isProtectedFilesystemPath(folder)) return false;
  if (temporary.some((root) => isPathInside(root, folder))) return false;
  if (!isPathInside(home, folder)) return true;
  const parts = path.relative(home, folder).split(path.sep);
  // Programs keep their own files in hidden folders and in Library.
  if (parts.some((part) => part.startsWith(".")) || parts[0] === "Library") return false;
  return !(parts.length === 1 && BROAD_HOME_FOLDERS.has(parts[0]));
}

async function entries(dir: string) {
  return fs.readdir(dir, { withFileTypes: true }).catch(() => []);
}

const isSession = (name: string) => name.endsWith(".jsonl") && !name.startsWith("agent-");

async function claudeSessions(
  configDir: string,
  limit: number,
): Promise<{ folders: SessionFile[][]; cut: boolean }> {
  const root = path.join(configDir, "projects");
  const folders: SessionFile[][] = [];
  let left = limit;
  await eachOf(await entries(root), async (folder) => {
    if (!folder.isDirectory()) return;
    const dir = path.join(root, folder.name);
    const names = (await entries(dir)).filter((entry) => entry.isFile() && isSession(entry.name));
    const files: SessionFile[] = [];
    for (const { name } of names) {
      if (left-- <= 0) break;
      const file = path.join(dir, name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat) files.push({ file, modifiedAt: stat.mtimeMs });
    }
    if (files.length) folders.push(files.sort((a, b) => b.modifiedAt - a.modifiedAt));
  });
  return { folders, cut: left < 0 };
}

/** Codex files its sessions by year, month and day, so the newest come first. */
async function codexSessions(
  codexHome: string,
  limit: number,
): Promise<{ sessions: SessionFile[]; cut: boolean }> {
  const names: string[] = [];
  let cut = false;
  const walk = async (dir: string, depth: number): Promise<void> => {
    const found = (await entries(dir)).sort((a, b) => b.name.localeCompare(a.name));
    for (const entry of found) {
      if (cut) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 3) await walk(full, depth + 1);
      else if (entry.isFile() && isSession(entry.name)) {
        if (names.length < limit) names.push(full);
        else cut = true;
      }
    }
  };
  await walk(path.join(codexHome, "sessions"), 0);
  const files: SessionFile[] = [];
  await eachOf(names, async (file) => {
    const stat = await fs.stat(file).catch(() => null);
    if (stat) files.push({ file, modifiedAt: stat.mtimeMs });
  });
  return { sessions: files.sort((a, b) => b.modifiedAt - a.modifiedAt), cut };
}

/** The plan limits in the last answer of a Codex session, if it reported any. */
export function codexLimits(tail: string, now: number): AgentHistoryUsage["limits"] {
  for (const line of tail.split("\n").reverse()) {
    if (!line.includes('"rate_limits"')) continue;
    const record = parseObject(line);
    const payload = record?.payload as Record<string, unknown> | undefined;
    const report = payload?.rate_limits as Record<string, unknown> | null | undefined;
    const recordedAt = Date.parse(String(record?.timestamp));
    if (payload?.type !== "token_count" || !report || !Number.isFinite(recordedAt)) continue;
    // Other ids are limits of a single model, which would read as the limit for everything.
    if (report.limit_id && report.limit_id !== "codex") continue;
    const limits = [report.primary, report.secondary].flatMap((raw) => {
      const { used_percent, window_minutes, resets_at } = (raw ?? {}) as Record<string, unknown>;
      if (typeof used_percent !== "number" || used_percent < 0 || used_percent > 100) return [];
      if (typeof window_minutes !== "number" || window_minutes <= 0) return [];
      const resetsAt = typeof resets_at === "number" ? resets_at * 1000 : undefined;
      // The limit has started again since, so this figure says nothing about now.
      if ((resetsAt ?? recordedAt + window_minutes * 60_000) <= now) return [];
      return [
        {
          windowMinutes: window_minutes,
          percent: used_percent,
          ...(resetsAt ? { resetsAt } : {}),
          recordedAt,
        },
      ];
    });
    return limits.length ? limits : undefined;
  }
  return undefined;
}

export async function findProjects(options: FindProjectsOptions = {}): Promise<FoundProjects> {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now();
  const real = (dir: string) => fs.realpath(dir).catch(() => path.resolve(dir));
  const homedir = options.homedir ?? os.homedir();
  const home = await real(homedir);
  const temporary = (
    await Promise.all(
      [options.tmpdir ?? os.tmpdir(), ...(options.tmpdir ? [] : ["/tmp", "/var/folders"])].map(
        real,
      ),
    )
  )
    // A home folder kept in a temporary place still holds real projects.
    .filter((root) => !isPathInside(root, home));
  const maxFiles = options.maxSessionFiles ?? MAX_SESSION_FILES;
  let known = new Set<string>();
  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(homedir, ".claude");
  const codexHome = env.CODEX_HOME || path.join(homedir, ".codex");

  const projects = new Map<string, FoundProject>();
  const added = new Set<string>();
  const usage = new Map<HistoryAgent, AgentHistoryUsage>();
  const repositories = new Map<string, ReturnType<typeof repositoryOf>>();
  let stopped = false;
  let cutShort = false;

  const take = async (session: SessionFile, agent: HistoryAgent): Promise<boolean> => {
    const cwd = sessionFolder(await readPart(session.file, HEAD_BYTES, "start").catch(() => ""));
    if (!cwd || !path.isAbsolute(cwd)) return false;
    const folder = await fs.realpath(cwd).catch(() => null);
    if (!folder) return true;
    let repository = repositories.get(folder);
    if (!repository) repositories.set(folder, (repository = repositoryOf(folder, home)));
    const { root, remote } = await repository;
    if (stopped || !isProjectFolder(root, home, temporary)) return true;
    if (!(await fs.stat(root).catch(() => null))?.isDirectory()) return true;
    if (known.has(root)) {
      added.add(root);
      return true;
    }
    const existing = projects.get(root);
    if (existing) {
      existing.lastUsedAt = Math.max(existing.lastUsedAt, session.modifiedAt);
      if (!existing.agents.includes(agent)) existing.agents.push(agent);
    } else {
      projects.set(root, {
        path: root,
        name: path.basename(root),
        ...(remote ? { remote } : {}),
        lastUsedAt: session.modifiedAt,
        agents: [agent],
      });
    }
    return true;
  };

  const countWeek = (agent: HistoryAgent, sessions: SessionFile[]) => {
    if (!options.includeUsage || sessions.length === 0) return;
    usage.set(agent, {
      agent,
      sessionsLastWeek: sessions.filter(({ modifiedAt }) => now - modifiedAt < WEEK_MS).length,
    });
  };

  const readClaude = async () => {
    const { folders, cut } = await claudeSessions(claudeDir, maxFiles);
    cutShort ||= cut;
    countWeek("claude", folders.flat());
    await eachOf(folders, async (files) => {
      for (const session of files.slice(0, FILES_PER_CLAUDE_FOLDER)) {
        if (stopped || (await take(session, "claude"))) return;
      }
    });
  };
  const readCodex = async () => {
    const { sessions, cut } = await codexSessions(codexHome, maxFiles);
    cutShort ||= cut;
    countWeek("codex", sessions);
    if (options.includeUsage) {
      for (const { file } of sessions.slice(0, FILES_FOR_LIMITS)) {
        const limits = codexLimits(await readPart(file, TAIL_BYTES, "end").catch(() => ""), now);
        if (!limits) continue;
        usage.get("codex")!.limits = limits;
        break;
      }
    }
    await eachOf(sessions, async (session) => {
      if (!stopped) await take(session, "codex");
    });
  };

  // A folder on a disk that no longer answers must not keep the screen waiting.
  let timer: NodeJS.Timeout | undefined;
  const search = async () => {
    // Also inside the time limit: a project may be on such a disk.
    known = new Set(await Promise.all((options.known ?? []).map(real)));
    await Promise.all([readClaude(), readCodex()]);
    return false;
  };
  const timedOut = await Promise.race([
    search(),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), options.timeLimitMs ?? TIME_LIMIT_MS);
    }),
  ]);
  clearTimeout(timer);
  stopped = true;

  const found = [...projects.values()].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  return {
    projects: found.slice(0, MAX_FOUND_PROJECTS),
    alreadyAdded: added.size,
    incomplete: timedOut || cutShort || found.length > MAX_FOUND_PROJECTS,
    usage: [...usage.values()],
  };
}
