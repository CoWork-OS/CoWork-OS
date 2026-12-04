/**
 * The meeting recorder's working files: one folder per recording under the app's own data,
 * readable only by this user. Audio is written here part by part while recording, so a crash
 * or a quit loses at most the last few seconds. Each part's audio is deleted once it is
 * written down (its text is kept until the meeting is saved), and the whole folder is removed
 * once the meeting is saved. A recording none of which could be written down is kept, to be
 * tried again at the next start, for at most a week.
 */
import * as fs from "fs";
import * as path from "path";
import type { MeetingCallAudio } from "../../../shared/types";

const SESSION_ID_RE = /^[a-f0-9-]{36}$/;
const PART_RE = /^part-(\d{4})(?:\.(partial))?\.(webm|txt)$/;
const META_FILE = "recording.json";
/** A folder touched this recently may belong to a recording just starting: never removed. */
const QUIET_BEFORE_REMOVING_MS = 60 * 60_000;
/** A part is at most a few minutes of compressed speech; anything bigger isn't ours. */
const MAX_PART_BYTES = 24 * 1024 * 1024;

export interface RecordingMeta {
  startedAt: number;
  callAudio: MeetingCallAudio;
  /** Part length in ms, to place each part on the meeting's timeline. */
  partMs: number;
  endedAt?: number;
}

/** A part's state on disk: its text once written down, otherwise its audio. */
export interface StoredPart {
  index: number;
  text?: string;
  audioPath?: string;
  /** The audio is the unfinished last part (the recording was cut short). */
  partial?: boolean;
}

export interface LeftoverRecording {
  sessionId: string;
  meta: RecordingMeta;
  parts: StoredPart[];
}

function partName(index: number, kind: "webm" | "txt", partial = false): string {
  return `part-${String(index).padStart(4, "0")}${partial ? ".partial" : ""}.${kind}`;
}

export class RecordingFiles {
  constructor(private readonly root: string) {}

  get rootDir(): string {
    return this.root;
  }

  create(sessionId: string, meta: RecordingMeta): void {
    const dir = this.dir(sessionId);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.writeAtomic(path.join(dir, META_FILE), JSON.stringify(meta));
  }

  updateMeta(sessionId: string, patch: Partial<RecordingMeta>): void {
    const current = this.readMeta(sessionId);
    if (!current) return;
    this.writeAtomic(
      path.join(this.dir(sessionId), META_FILE),
      JSON.stringify({ ...current, ...patch }),
    );
  }

  /** A finished part's audio; replaces the part's unfinished snapshot. Returns its path. */
  writePart(sessionId: string, index: number, audio: Uint8Array): string {
    const target = path.join(this.dir(sessionId), partName(index, "webm"));
    this.writeAtomic(target, audio);
    fs.rmSync(path.join(this.dir(sessionId), partName(index, "webm", true)), { force: true });
    return target;
  }

  /** What the part being recorded holds so far, for when the app stops before it ends. */
  writePartial(sessionId: string, index: number, audio: Uint8Array): void {
    this.writeAtomic(path.join(this.dir(sessionId), partName(index, "webm", true)), audio);
  }

  /** A part written down: keep its text, drop its audio. */
  writeText(sessionId: string, index: number, text: string): void {
    const dir = this.dir(sessionId);
    this.writeAtomic(path.join(dir, partName(index, "txt")), text);
    fs.rmSync(path.join(dir, partName(index, "webm")), { force: true });
    fs.rmSync(path.join(dir, partName(index, "webm", true)), { force: true });
  }

  readAudio(audioPath: string): Buffer | null {
    const resolved = path.resolve(audioPath);
    if (!resolved.startsWith(this.root + path.sep)) return null;
    try {
      const stat = fs.lstatSync(resolved);
      if (!stat.isFile() || stat.size > MAX_PART_BYTES) return null;
      return fs.readFileSync(resolved);
    } catch {
      return null;
    }
  }

  readMeta(sessionId: string): RecordingMeta | null {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.dir(sessionId), META_FILE), "utf8"));
      if (typeof raw?.startedAt !== "number" || typeof raw?.partMs !== "number") return null;
      const callAudio: MeetingCallAudio = ["on", "off", "unavailable", "lost"].includes(
        raw.callAudio,
      )
        ? raw.callAudio
        : "unavailable";
      return {
        startedAt: raw.startedAt,
        partMs: raw.partMs,
        callAudio,
        ...(typeof raw.endedAt === "number" ? { endedAt: raw.endedAt } : {}),
      };
    } catch {
      return null;
    }
  }

  /** Every part on disk, in order: text when written down, otherwise audio. */
  parts(sessionId: string): StoredPart[] {
    const dir = this.dir(sessionId);
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return [];
    }
    const parts = new Map<number, StoredPart>();
    for (const name of names) {
      const match = PART_RE.exec(name);
      if (!match) continue;
      const index = Number(match[1]);
      const part = parts.get(index) ?? { index };
      if (match[3] === "txt") {
        try {
          part.text = fs.readFileSync(path.join(dir, name), "utf8");
        } catch {
          continue;
        }
      } else if (!part.audioPath || part.partial) {
        // A finished part's audio wins over its unfinished snapshot.
        part.audioPath = path.join(dir, name);
        part.partial = match[2] === "partial";
      }
      parts.set(index, part);
    }
    return [...parts.values()]
      .map((part) => (part.text !== undefined ? { index: part.index, text: part.text } : part))
      .sort((a, b) => a.index - b.index);
  }

  /** Recordings left from an earlier run (the app quit or crashed), except `activeId`. */
  leftovers(activeId: string | null): LeftoverRecording[] {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.root);
    } catch {
      return [];
    }
    const found: LeftoverRecording[] = [];
    for (const sessionId of names) {
      if (sessionId === activeId || !SESSION_ID_RE.test(sessionId)) continue;
      const meta = this.readMeta(sessionId);
      const parts = this.parts(sessionId);
      if (!meta || parts.length === 0) {
        // Nothing worth keeping (a recording that never got a part), once it has been quiet
        // long enough not to be one that is just starting.
        if (this.quietFor(sessionId) > QUIET_BEFORE_REMOVING_MS) this.remove(sessionId);
        continue;
      }
      found.push({ sessionId, meta, parts });
    }
    return found;
  }

  private quietFor(sessionId: string): number {
    try {
      return Date.now() - fs.statSync(this.dir(sessionId)).mtimeMs;
    } catch {
      return 0;
    }
  }

  remove(sessionId: string): void {
    if (!SESSION_ID_RE.test(sessionId)) return;
    fs.rmSync(this.dir(sessionId), { recursive: true, force: true });
  }

  private dir(sessionId: string): string {
    if (!SESSION_ID_RE.test(sessionId)) throw new Error("Invalid recording id");
    return path.join(this.root, sessionId);
  }

  private writeAtomic(target: string, contents: string | Uint8Array): void {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    const temp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temp, contents, { mode: 0o600 });
    fs.renameSync(temp, target);
  }
}
