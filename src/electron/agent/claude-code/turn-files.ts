/**
 * The files one turn of Claude Code made or changed, reported like those of CoWork's own tools:
 * they are counted, listed, and a finished picture or video plays in the conversation.
 *
 * Its Write and Edit calls name their file. What a command writes shows only on disk, so the
 * workspace is searched once, after the turn, when nothing is being written any more.
 */
import { createHash } from "node:crypto";
import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { modifiedSince } from "../../utils/file-freshness";
import { isPathStrictlyInside } from "../../utils/path-containment";
import { COWORK_TASK_TMP_ROOT, ensureCoWorkPrivatePathsExcluded } from "../workspace-private-paths";

const PICTURE = /\.(?:png|jpe?g|gif|webp|bmp)$/i;
const VIDEO = /\.(?:mp4|webm)$/i;
const SKIPPED_FOLDERS = new Set(["node_modules", "venv", "__pycache__", "target"]);
const MAX_ENTRIES = 20_000;
const MAX_DEPTH = 8;
const MAX_REPORTED = 20;
/** More pictures than this are the frames of something, not results. */
const MAX_UNNAMED_PICTURES = 4;
const SEEN_PICTURES_FOLDER = `${COWORK_TASK_TMP_ROOT}/seen-pictures`;
const PICTURE_TYPES: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

/** A picture in a tool result, as the program received it. */
export interface PictureData {
  mediaType: string;
  /** Base64. */
  data: string;
}

/** What the conversation needs to show a picture the agent looked at. */
export interface SeenPicture {
  picturePath: string;
  /** The file it looked at, when `picturePath` is a copy of it. */
  pictureSource?: string;
}

export interface FoundFile {
  file: string;
  modifiedAt: number;
  /** From an earlier turn. Only videos of these are kept: a later answer can point at one. */
  earlier: boolean;
}

/** Whether the text names the file, and not only another one that ends the same way. */
export function namesFile(answer: string, file: string): boolean {
  const name = path.basename(file);
  for (let at = answer.indexOf(name); at >= 0; at = answer.indexOf(name, at + 1)) {
    const before = answer[at - 1] ?? " ";
    const after = answer.slice(at + name.length, at + name.length + 2);
    if (!/[\w-]/.test(before) && !/^(?:[\w-]|\.\w)/.test(after)) return true;
  }
  return false;
}

const DOWNLOADS =
  /(?:^|[\s;&|({`])(?:curl|wget|aria2c|yt-dlp|youtube-dl|gh\s+release\s+download)\s|\burlretrieve\(/;
const ASKS_THIS_COMPUTER = /\blocalhost\b|\b127\.0\.0\.1\b|\[::1\]/;
const downloads = (command: string): boolean =>
  command.split(/[;\n&|]+/).some((part) => DOWNLOADS.test(part) && !ASKS_THIS_COMPUTER.test(part));
/** Programs that write a picture or video, at the start of a part of a command. */
const MAKER =
  /^(?:\w+=\S*\s+)*(?:ffmpeg|magick|convert|montage|gm|sox|rsvg-convert|python3?|node|blender|manim|\.{0,2}\/\S+)\s/;
/** A script typed into the command, which can write any file it names. */
const TYPED_SCRIPT = /(?:^|[\s;&|(])(?:python3?|node)\b[^\n]*<<[\s\S]*/;

interface RanCommand {
  command: string;
  from: number;
  to: number;
}

/** Whether the command itself makes this file, going by a part that names it as its output. */
function makes(command: string, file: string): boolean {
  if (namesFile(TYPED_SCRIPT.exec(command)?.[0] ?? "", file)) return true;
  return command
    .split(/[;\n&|]+/)
    .map((part) => part.trim())
    .some((part) => MAKER.test(part) && namesFile(part.replace(/\s-i\s+\S+/g, " "), file));
}

/** A program may name the workspace by its real path, as with /var and /private/var. */
export function resolveInWorkspace(root: string, file: string): string {
  const target = path.resolve(root, file);
  if (isPathStrictlyInside(root, target)) return target;
  try {
    const real = fsSync.realpathSync(root);
    if (isPathStrictlyInside(real, target)) return path.join(root, path.relative(real, target));
  } catch {
    // The workspace is gone; nothing is inside it.
  }
  return target;
}

/**
 * The files changed since a time, wherever they are in the folder, and the videos from before it.
 * Hidden folders and those of package managers are left out.
 */
export async function findChangedFiles(root: string, since: number): Promise<FoundFile[]> {
  const found: FoundFile[] = [];
  let folders = [root];
  let seen = 0;
  for (let depth = 0; depth <= MAX_DEPTH && folders.length > 0; depth += 1) {
    const next: string[] = [];
    for (const folder of folders) {
      const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        // Links are not followed: they can lead out of the workspace.
        if (entry.name.startsWith(".") || (seen += 1) > MAX_ENTRIES) continue;
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          if (!SKIPPED_FOLDERS.has(entry.name)) next.push(file);
        } else if (entry.isFile()) {
          const stat = await fs.stat(file).catch(() => null);
          if (!stat || stat.size === 0) continue;
          const earlier = !modifiedSince(stat.mtimeMs, since);
          if (!earlier || VIDEO.test(file)) {
            found.push({ file, modifiedAt: stat.mtimeMs, earlier });
          }
        }
      }
    }
    folders = next;
  }
  return found;
}

export class TurnFiles {
  private readonly startedAt = Date.now();
  private readonly ran = new Map<string, RanCommand>();
  private readonly reported = new Set<string>();
  private readonly pictures = new Set<string>();

  constructor(
    private readonly root: string,
    private readonly emit: (type: string, payload: Record<string, unknown>) => void,
  ) {}

  /** Whether a file is there before it is written. */
  exists(file: string): boolean {
    return fsSync.existsSync(this.resolve(file));
  }

  /** A command as the conversation is told of it: its start, its output and its end. */
  command({ commandId, command, type }: Record<string, unknown>): void {
    const id = String(commandId);
    if (type === "start") {
      this.ran.set(id, { command: String(command), from: Date.now(), to: Infinity });
    } else if (type === "end") {
      const ran = this.ran.get(id);
      if (ran) ran.to = Date.now();
    }
  }

  /** Whether the file came from the internet, so it is material and not what was made. */
  private wasDownloaded({ file, modifiedAt }: FoundFile): boolean {
    const during = [...this.ran.values()].filter(
      // Some disks keep the time of a file in whole seconds or two.
      ({ from, to }) => modifiedAt >= from - 2_000 && modifiedAt <= to + 1_000,
    );
    return (
      during.some(({ command }) => downloads(command)) &&
      // Another command that ran at that very moment may have made it.
      !during.some(
        ({ command, from, to }) =>
          makes(command, file) || (!downloads(command) && modifiedAt >= from && modifiedAt <= to),
      )
    );
  }

  /** A file that Claude Code wrote or edited itself. */
  changed(file: string, isNew: boolean): void {
    const target = this.resolve(file);
    this.reported.add(target);
    if (!isPathStrictlyInside(this.root, target)) return;
    this.emit(isNew ? "file_created" : "file_modified", { path: this.relative(target) });
  }

  /** A file that was there before the action and is gone. */
  deleted(file: string): void {
    const target = this.resolve(file);
    if (!isPathStrictlyInside(this.root, target)) return;
    this.emit("file_deleted", { path: this.relative(target) });
  }

  /**
   * A picture it looked at, when the conversation can show it. A copy is kept: the file is often
   * drawn over or deleted a moment later, and the conversation must go on showing this one.
   */
  lookedAt(file: string, picture?: PictureData): SeenPicture | undefined {
    const target = this.resolve(file);
    if (!PICTURE.test(target) || !isPathStrictlyInside(this.root, target)) return undefined;
    this.pictures.add(target);
    const source = this.relative(target);
    const copy = picture && this.keepCopy(source, picture);
    return copy ? { picturePath: copy, pictureSource: source } : { picturePath: source };
  }

  private keepCopy(source: string, picture: PictureData): string | undefined {
    const extension = PICTURE_TYPES[picture.mediaType];
    if (!extension || !picture.data) return undefined;
    try {
      const bytes = Buffer.from(picture.data, "base64");
      const hash = createHash("sha256").update(source).update(bytes).digest("hex").slice(0, 12);
      const name = path.basename(source, path.extname(source)).slice(0, 60);
      const folder = path.join(this.root, SEEN_PICTURES_FOLDER);
      ensureCoWorkPrivatePathsExcluded(this.root);
      fsSync.mkdirSync(folder, { recursive: true });
      // A link in the workspace must not lead the copy out of it.
      const root = fsSync.realpathSync(this.root);
      if (!isPathStrictlyInside(root, fsSync.realpathSync(folder))) return undefined;
      const copy = path.join(folder, `${name}-${hash}${extension}`);
      try {
        fsSync.writeFileSync(copy, bytes, { flag: "wx" });
      } catch (error) {
        // The name holds the content's hash, so one that is there is the same picture.
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      return this.relative(copy);
    } catch {
      // A full disk or a folder that takes no files: show the file itself.
      return undefined;
    }
  }

  /** Reports what commands made, as the answer presents it. Returns the paths. */
  async finish(answer: string): Promise<string[]> {
    const all = (await findChangedFiles(this.root, this.startedAt)).sort(
      (a, b) => b.modifiedAt - a.modifiedAt,
    );
    const found = all.filter(({ file, earlier }) => !earlier && !this.reported.has(file));
    let results = found.filter(({ file }) => namesFile(answer, file));
    if (!results.some(({ file }) => PICTURE.test(file) || VIDEO.test(file))) {
      // The answer names none, so take what is most likely the result and leave the pieces out.
      const made = found.filter((entry) => !this.wasDownloaded(entry));
      const videos = made.filter(({ file }) => VIDEO.test(file)).slice(0, 1);
      const pictures = made.filter(({ file }) => PICTURE.test(file) && !this.pictures.has(file));
      const media =
        videos.length > 0 ? videos : pictures.length <= MAX_UNNAMED_PICTURES ? pictures : [];
      results = [...results, ...media];
    }
    results = results.slice(0, MAX_REPORTED).reverse();
    for (const { file } of results) {
      // "Created" also when it replaced an older one: this is the version to show now.
      this.emit("file_created", {
        path: this.relative(file),
        ...(VIDEO.test(file) ? { type: "video" } : PICTURE.test(file) ? { type: "image" } : {}),
      });
    }
    if (!results.some(({ file }) => VIDEO.test(file))) this.playAgain(answer, all);
    return results.map(({ file }) => file);
  }

  /**
   * An answer about a video of an earlier turn plays it too: that turn's player can be far up,
   * and a path is no use to somebody who wants to watch it. Nothing new was made here, so this
   * is only the player, not a file of this turn.
   */
  private playAgain(answer: string, all: FoundFile[]): void {
    const named = all.filter(({ file, earlier }) => earlier && namesFile(answer, file));
    // Two folders can hold the same name; the path tells them apart, else the newest is meant.
    const video = named.find(({ file }) => answer.includes(this.relative(file))) ?? named[0];
    if (!video) return;
    const videoPath = JSON.stringify(this.relative(video.file));
    const title = JSON.stringify(path.basename(video.file));
    this.emit("assistant_message", {
      message: `::video{path=${videoPath} title=${title}}`,
      internal: true,
      generatedBy: "media_preview",
    });
  }

  private resolve(file: string): string {
    return resolveInWorkspace(this.root, file);
  }

  private relative(file: string): string {
    return path.relative(this.root, file).split(path.sep).join("/");
  }
}
