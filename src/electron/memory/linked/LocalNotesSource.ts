/**
 * A linked Markdown file, folder of notes or Obsidian vault (docs/linked-memory-design.md
 * §2.2), searched read-only.
 *
 * The index is in memory: files are listed (capped), parsed into sections once per change
 * (mtime and size) and matched by term coverage, like the memory folder's own recall lane.
 * A watcher marks the index dirty; a search after a change, or more than five minutes after
 * the last scan, rescans first (only changed files are parsed again). Hidden folders,
 * `.obsidian`, `.trash`, `node_modules`, protected segments and symbolic links are skipped,
 * and every file read is checked to be inside the source's real root.
 */
import fs from "node:fs/promises";
import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import {
  LINKED_MEMORY_MAX_FILES,
  type LinkedMemorySourceKind,
  type LinkedMemorySourceState,
} from "../../../shared/linked-memory-types";
import { extractFtsTerms, termCoverage } from "../../database/fts-query";
import { createLogger } from "../../utils/logger";
import { isPathInside } from "../../utils/path-containment";
import { parseLinkedNote, type LinkedNoteSection } from "./linked-markdown";
import {
  LINKED_FILE_EXTENSIONS,
  LINKED_FILE_MAX_BYTES,
  LINKED_NOTE_EXTENSIONS,
  linkedSourcePathProblem,
  type LinkedPathContext,
} from "./linked-memory-paths";

const logger = createLogger("LinkedMemory");

/** Deepest folder level walked. */
const MAX_DEPTH = 12;
/** Folders walked per scan: a broad folder with few notes must not stall the main process. */
const MAX_DIRS_WALKED = 20_000;
/** Text indexed per source; the rest of the files are left out and the source is truncated. */
const MAX_BYTES_INDEXED = 50_000_000;
/** A clean index is rescanned when older than this. */
const RESCAN_AFTER_MS = 5 * 60 * 1000;
/** Folder names never walked (besides hidden ones). */
const SKIPPED_DIRS = new Set(["node_modules", "_resources", "__pycache__"]);

export interface LinkedSearchHit {
  /** Root-relative path with `/` separators. */
  file: string;
  section: LinkedNoteSection;
  /** Share of query terms found, in [0, 1]. */
  coverage: number;
  mtimeMs: number;
}

export interface LinkedSourceSnapshot {
  state: LinkedMemorySourceState;
  problem?: string;
  files: number;
  sections: number;
  truncated: boolean;
  lastIndexedAt: number | null;
  /** Git sources: when the checkout last matched the remote. */
  lastPulledAt?: number | null;
  /** Git sources: why the last pull failed (the previous checkout is still searched). */
  syncError?: string;
  /** Remote sources: where searches are sent. */
  service?: string;
  /** Remote sources: why the last search or read failed. */
  lastError?: string;
}

/** What recall needs to know about a remote source (Notion, an MCP server). */
export interface LinkedRemoteInfo {
  /** Where the search text is sent ("Notion", the MCP server's name). */
  readonly service: string;
  /** Also searched in tasks from gateway channels (the owner opted in). */
  readonly allowInChannels: boolean;
}

/** What the registry, recall and the prompt use of a linked source (local, Git or remote). */
export interface LinkedNotesSource {
  readonly id: string;
  readonly name: string;
  readonly kind: LinkedMemorySourceKind;
  /** Set on remote sources only: their searches leave the device. */
  readonly remote?: LinkedRemoteInfo;
  snapshot(): LinkedSourceSnapshot;
  warm(): void;
  refresh(): Promise<LinkedSourceSnapshot>;
  search(text: string, limit: number): Promise<LinkedSearchHit[]>;
  readSection(
    file: string,
    index: number,
  ): Promise<{ file: string; section: LinkedNoteSection; mtimeMs: number } | null>;
  readPinnedText(): Promise<{ text: string; stamp: string } | null>;
  dispose(): Promise<void>;
}

interface CachedFile {
  stamp: string;
  mtimeMs: number;
  size: number;
  sections: LinkedNoteSection[];
}

export interface LocalNotesSourceOptions {
  id: string;
  name: string;
  kind: LinkedMemorySourceKind;
  /** The configured path (a file for `markdown_file`). */
  path: string;
  pathContext?: () => LinkedPathContext;
  /**
   * Replaces `linkedSourcePathProblem` for a folder CoWork owns (a Git checkout under the
   * profile). User-picked locations never set it.
   */
  pathProblem?: () => Promise<string | null>;
  /** Watch for changes (default true; tests turn it off). */
  watch?: boolean;
  now?: () => number;
}

function toPosix(relative: string): string {
  return relative.split(path.sep).join("/");
}

export class LocalNotesSource implements LinkedNotesSource {
  readonly id: string;
  readonly name: string;
  readonly kind: LinkedMemorySourceKind;
  readonly configuredPath: string;
  private realRoot: string | null = null;
  private files = new Map<string, CachedFile>();
  private truncated = false;
  private problem: string | undefined;
  private lastIndexedAt: number | null = null;
  private dirty = true;
  private scanning: Promise<void> | null = null;
  private watcher: FSWatcher | null = null;
  private disposed = false;
  private readonly now: () => number;

  constructor(private readonly options: LocalNotesSourceOptions) {
    this.id = options.id;
    this.name = options.name;
    this.kind = options.kind;
    this.configuredPath = path.resolve(options.path);
    this.now = options.now ?? Date.now;
  }

  snapshot(): LinkedSourceSnapshot {
    let sections = 0;
    for (const file of this.files.values()) sections += file.sections.length;
    const state: LinkedMemorySourceState = this.problem
      ? "error"
      : this.lastIndexedAt === null
        ? "indexing"
        : "ready";
    return {
      state,
      ...(this.problem ? { problem: this.problem } : {}),
      files: this.files.size,
      sections,
      truncated: this.truncated,
      lastIndexedAt: this.lastIndexedAt,
    };
  }

  /** Start the first scan (and the watcher) without waiting. */
  warm(): void {
    void this.ensureIndexed().catch(() => undefined);
  }

  /** Rescan now, waiting for the result. */
  async refresh(): Promise<LinkedSourceSnapshot> {
    this.dirty = true;
    await this.ensureIndexed();
    return this.snapshot();
  }

  /** Sections ranked by query term coverage, then shorter sections, then newer files. */
  async search(text: string, limit: number): Promise<LinkedSearchHit[]> {
    const terms = extractFtsTerms(String(text || ""), { maxTerms: 12, dropStopwords: true });
    if (terms.length === 0) return [];
    await this.ensureIndexed();
    if (this.problem) throw new Error(`${this.name}: ${this.problem}`);
    const scored: Array<LinkedSearchHit & { density: number }> = [];
    for (const [file, cached] of this.files) {
      for (const section of cached.sections) {
        const coverage = termCoverage(section.searchText, terms);
        if (coverage === 0) continue;
        scored.push({
          file,
          section,
          coverage,
          mtimeMs: cached.mtimeMs,
          density: 1 / Math.max(1, section.text.length),
        });
      }
    }
    return scored
      .sort((a, b) => b.coverage - a.coverage || b.density - a.density || b.mtimeMs - a.mtimeMs)
      .slice(0, Math.max(1, limit))
      .map(({ density: _density, ...hit }) => hit);
  }

  /** One section by file and index, read fresh from disk; null when gone or unsafe. */
  async readSection(
    file: string,
    index: number,
  ): Promise<{ file: string; section: LinkedNoteSection; mtimeMs: number } | null> {
    await this.ensureIndexed();
    if (this.problem || !this.files.has(file)) return null;
    const parsed = await this.parseFile(file);
    const section = parsed?.sections.find((candidate) => candidate.index === index);
    return section && parsed ? { file, section, mtimeMs: parsed.mtimeMs } : null;
  }

  /** The whole text of the linked file (`markdown_file` only), for pinning in prompts. */
  async readPinnedText(): Promise<{ text: string; stamp: string } | null> {
    if (this.kind !== "markdown_file") return null;
    await this.ensureIndexed();
    if (this.problem || !this.realRoot) return null;
    try {
      const stat = await fs.stat(this.realRoot);
      if (!stat.isFile() || stat.size > LINKED_FILE_MAX_BYTES) return null;
      return {
        text: await fs.readFile(this.realRoot, "utf8"),
        stamp: `${stat.mtimeMs}:${stat.size}`,
      };
    } catch {
      return null;
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const watcher = this.watcher;
    this.watcher = null;
    if (watcher) await watcher.close().catch(() => undefined);
    this.files.clear();
  }

  // ---------------------------------------------------------------------------

  private async ensureIndexed(): Promise<void> {
    if (this.disposed) return;
    const stale = this.lastIndexedAt === null || this.now() - this.lastIndexedAt > RESCAN_AFTER_MS;
    if (!this.dirty && !stale && !this.problem) return;
    if (!this.scanning) {
      this.scanning = this.scan().finally(() => {
        this.scanning = null;
      });
    }
    await this.scanning;
  }

  private async scan(): Promise<void> {
    this.dirty = false;
    const problem = this.options.pathProblem
      ? await this.options.pathProblem()
      : await linkedSourcePathProblem(
          this.configuredPath,
          this.kind,
          this.options.pathContext?.() ?? {},
        );
    if (problem) {
      this.problem = problem;
      this.files.clear();
      this.realRoot = null;
      return;
    }
    try {
      this.realRoot = await fs.realpath(this.configuredPath);
      const listed =
        this.kind === "markdown_file"
          ? [path.basename(this.realRoot)]
          : await this.listNoteFiles(this.realRoot);
      const live = new Set<string>();
      let bytes = 0;
      for (const file of listed) {
        if (this.disposed) return;
        const entry = await this.parseFile(file);
        if (!entry) continue;
        bytes += entry.size;
        if (bytes > MAX_BYTES_INDEXED) {
          this.files.delete(file);
          this.truncated = true;
          break;
        }
        live.add(file);
      }
      for (const file of this.files.keys()) {
        if (!live.has(file)) this.files.delete(file);
      }
      this.problem = undefined;
      this.lastIndexedAt = this.now();
      this.startWatcher();
    } catch (error) {
      this.problem = error instanceof Error ? error.message.slice(0, 200) : "Could not read it.";
      this.files.clear();
    }
  }

  /** Absolute path of a root-relative file, or null when it is outside the real root. */
  private absolute(file: string): string | null {
    if (!this.realRoot) return null;
    if (this.kind === "markdown_file") {
      return file === path.basename(this.realRoot) ? this.realRoot : null;
    }
    const candidate = path.resolve(this.realRoot, ...file.split("/"));
    return isPathInside(this.realRoot, candidate) ? candidate : null;
  }

  /** Parse a file if it changed; drop it from the index when it is gone or unsafe. */
  private async parseFile(file: string): Promise<CachedFile | null> {
    const absolute = this.absolute(file);
    if (!absolute) {
      this.files.delete(file);
      return null;
    }
    try {
      const stat = await fs.lstat(absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > LINKED_FILE_MAX_BYTES) {
        this.files.delete(file);
        return null;
      }
      // A folder above the file may have been swapped for a symlink since the scan.
      const real = await fs.realpath(absolute);
      if (!this.realRoot || (real !== this.realRoot && !isPathInside(this.realRoot, real))) {
        this.files.delete(file);
        return null;
      }
      const stamp = `${stat.mtimeMs}:${stat.size}`;
      const cached = this.files.get(file);
      if (cached && cached.stamp === stamp) return cached;
      const raw = await fs.readFile(real, "utf8");
      const parsed = parseLinkedNote(path.basename(file), raw);
      const entry: CachedFile = {
        stamp,
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        sections: parsed.sections,
      };
      this.files.set(file, entry);
      return entry;
    } catch {
      this.files.delete(file);
      return null;
    }
  }

  /** Note files under the root, breadth first, capped; hidden and skipped folders left out. */
  private async listNoteFiles(root: string): Promise<string[]> {
    const out: string[] = [];
    const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
    this.truncated = false;
    let walked = 0;
    while (queue.length > 0) {
      const { dir, depth } = queue.shift() as { dir: string; depth: number };
      if (++walked > MAX_DIRS_WALKED) {
        this.truncated = true;
        return out;
      }
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const absolute = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (depth + 1 <= MAX_DEPTH && !SKIPPED_DIRS.has(entry.name)) {
            queue.push({ dir: absolute, depth: depth + 1 });
          }
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!(LINKED_NOTE_EXTENSIONS as readonly string[]).includes(ext)) continue;
        if (out.length >= LINKED_MEMORY_MAX_FILES) {
          this.truncated = true;
          return out;
        }
        out.push(toPosix(path.relative(root, absolute)));
      }
    }
    return out;
  }

  private startWatcher(): void {
    if (this.watcher || this.disposed || this.options.watch === false || !this.realRoot) return;
    const root = this.realRoot;
    const kind = this.kind;
    try {
      this.watcher = chokidar.watch(root, {
        ignoreInitial: true,
        persistent: false,
        followSymlinks: false,
        depth: kind === "markdown_file" ? 0 : MAX_DEPTH,
        ignored: (candidate: string) => {
          if (candidate === root) return false;
          const relative = path.relative(root, candidate);
          return relative
            .split(path.sep)
            .some((part) => part.startsWith(".") || SKIPPED_DIRS.has(part));
        },
      });
      const markDirty = (changed: string) => {
        const ext = path.extname(changed).toLowerCase();
        if (ext && !(LINKED_FILE_EXTENSIONS as readonly string[]).includes(ext)) return;
        this.dirty = true;
      };
      this.watcher.on("add", markDirty);
      this.watcher.on("change", markDirty);
      this.watcher.on("unlink", markDirty);
      this.watcher.on("addDir", () => (this.dirty = true));
      this.watcher.on("unlinkDir", () => (this.dirty = true));
      this.watcher.on("error", (error) => {
        logger.warn(`Watching linked source ${this.name} failed:`, error);
      });
    } catch (error) {
      logger.warn(`Could not watch linked source ${this.name}:`, error);
      this.watcher = null;
    }
  }
}
