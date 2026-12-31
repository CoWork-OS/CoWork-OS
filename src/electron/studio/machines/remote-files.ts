/**
 * Compares and copies files between a folder here and one on a machine by their contents, so
 * that a broken connection costs only the file it broke in, nothing is sent twice, and "the same
 * on both sides" is a checked fact.
 *
 * The scripts are fixed text. Values reach them as arguments and lists of names as NUL-separated
 * standard input, so a file name is never read as code or as an option. Names with control
 * characters, backslashes or colons are left out on both sides: they cannot be written on every
 * computer CoWork runs on.
 */
import { createHash, randomBytes } from "crypto";
import { BSD_FILE_STAT, GNU_FILE_STAT, readRemoteStat } from "./remote-stat";
import * as fs from "fs";
import * as path from "path";
import { Readable } from "stream";
import { GPU_TRANSFER_TIMEOUT_MS, type GpuMachine } from "../../../shared/gpu-machines";
import { GpuMachineSshError, machineScript, type RemoteRunner } from "../../gpu-machines/ssh";
import { createTarStream, readTar, type TarSource } from "../../gpu-machines/tar";
import {
  assertRemotePath,
  MAX_TRANSFER_BYTES,
  MAX_TRANSFER_FILES,
  NEVER_UPLOADED,
  safeEntryPath,
} from "../../gpu-machines/transfer";
import { isSecretLikePath } from "../../turn-changes/turn-change-journal";
import { createLogger } from "../../utils/logger";
import { isPathInside } from "../../utils/path-containment";

const log = createLogger("StudioFiles");

/** One connection fetches at most this much, so that each gets a time limit that fits. */
const BATCH_BYTES = 2 * 1024 ** 3;
const BATCH_FILES = 200;
/** The slowest line a transfer is still given time for. */
const SLOWEST_BYTES_PER_MS = 500;
const READ_CHUNK = 1024 * 1024;
const SIZES_TIMEOUT_MS = 2 * 60_000;

/** Enough time for this much on the slowest line that is still worth waiting for. */
const transferTimeout = (bytes: number) =>
  Math.max(GPU_TRANSFER_TIMEOUT_MS, bytes / SLOWEST_BYTES_PER_MS);

/** Folders that belong to one computer. Copying them would only do harm on another one. */
const LOCAL_ONLY_FOLDERS = ["node_modules", "__pycache__", ".venv", "venv", ".cache"];
/** The same for `find`, with CoWork's own folders on a machine. */
const LEFT_OUT = [".git", ".cowork", ".ssh", ...LOCAL_ONLY_FOLDERS, "'.cowork-put.*'"]
  .map((name) => `-name ${name}`)
  .join(" -o ");
/** A folder with more files than this is not compared file by file. */
const MAX_LISTED_FILES = 100_000;
/** What this module names files, and on a machine a folder, that are not complete yet. */
const PARTIAL_FILE = /^\..{1,80}\.[0-9a-f]{8}\.part$|^\.cowork-put\./;

export interface FileFacts {
  bytes: number;
  sha256: string;
}

export interface RemoteFolder {
  /** Relative to the machine's base folder, or to the home folder when `relativeTo` says so. */
  folder: string;
  relativeTo?: "base" | "home";
}

export interface ManifestFilter {
  /** Only these files, relative to the folder. Without it, everything below the folder. */
  names?: string[];
  maxBytesPerFile?: number;
  /** Without the dot, in any letter case. */
  extensions?: string[];
  signal?: AbortSignal;
}

/** An error of this computer's disk. Another try over the network would not help. */
class LocalDiskError extends Error {}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new GpuMachineSshError("Cancelled.");
}

/** A name both sides can hold, in the form used as a key, or null. */
function cleanName(name: string): string | null {
  if (name.length > 1_000 || name.includes("\uFFFD")) return null;
  return safeEntryPath(name);
}

/** `client_secret_12.json`, `api-keys.txt`, `secrets.prod.toml`, but not `secret_garden.py`. */
const KEYS =
  /^(?:.*[-_. ])?(?:client[-_]?secret.*|service[-_]?account.*|(?:secrets?|credentials?|passwords?|tokens?|(?:api|access|private|secret)[-_]?keys?)(?:[-_.](?:prod|production|dev|local|test|staging|\d+))?)$/i;
/** `openai_key.txt` and a browser's `cookies.txt`, but not `key_light.py` or `camera_keys.json`. */
const KEY_FILES = /^(?:.*[-_. ])?(?:keys?\.(?:txt|cfg|conf|ini)|cookies?\.(?:txt|json))$/i;

/** Only for outgoing files. Comparisons before retrieving files or ending a machine need every name. */
export const mayHoldKeys = (name: string) =>
  isSecretLikePath(name) || KEYS.test(path.posix.parse(name).name) || KEY_FILES.test(name);

const isPrivate = (name: string) =>
  name.split("/").some((part) => NEVER_UPLOADED.test(part) || PARTIAL_FILE.test(part));

/** The name under which a file found here may be copied, or null when it must stay. */
export function copyableName(found: string): string | null {
  const name = portable(found);
  return cleanName(name) === name && !isPrivate(name) ? name : null;
}

/** Also compare the directory entry. Saving an edit by rename leaves the old handle unchanged. */
export function sameFileVersion(before: fs.BigIntStats, after: fs.BigIntStats): boolean {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs
  );
}

function requireNames(names: readonly string[]): string[] {
  return names.map((name) => {
    const clean = cleanName(name);
    if (!clean) throw new Error("A file has a name that can't be copied.");
    return clean;
  });
}

function assertExtensions(extensions: readonly string[] = []): string[] {
  if (extensions.some((extension) => !/^[A-Za-z0-9]{1,12}$/.test(extension))) {
    throw new Error("Invalid file extension.");
  }
  return [...extensions];
}

const folderArguments = ({ folder, relativeTo }: RemoteFolder) => [
  relativeTo === "home" ? "home" : "base",
  assertRemotePath(folder, "The folder"),
];

/** One name per entry. "./" keeps a name that starts with a dash from being read as an option. */
const nameList = (names: readonly string[]) =>
  Readable.from(
    (function* () {
      for (const name of names) yield Buffer.from(`./${name}\0`);
    })(),
    { objectMode: false },
  );

const lastLine = (text: string) => text.trim().split("\n").at(-1)?.slice(0, 300);

// ---- What is there ---------------------------------------------------------------------------

const ENTER_FOLDER = `
root="$base"; [ "$1" = home ] && root="$HOME"
folder="$root/$2"
`;

// Compare the file identity and precise modification times too: a program may have replaced
// the file with another of the same size within a single second.
const CHECK_FILE = `
if command -v sha256sum >/dev/null 2>&1; then sum() { sha256sum; }; else sum() { shasum -a 256; }; fi
if stat -c %s . >/dev/null 2>&1; then look() { stat -c "%s %i %y %z %Y" -- "$1"; }
else look() { stat -f "%z %i %Fm %Fc %m" -- "$1"; }; fi
stable_sum() {
  digest=$(sum <"$1") || return 1
  [ ! -L "$1" ] && [ "$(look "$1")" = "$2" ] || return 1
  digest="\${digest%% *}"
}
`;

// A file that changed during comparison is different from one that isn't there.
const HASH_WORKER = `${CHECK_FILE}
unread() { printf 'unread %s\\0' "$1"; }
max="$1"; oldest="$2"; shift 2
for file in "$@"; do
  [ -e "$file" ] || [ -L "$file" ] || continue
  [ -f "$file" ] && [ ! -L "$file" ] || { unread "$file"; continue; }
  before=$(look "$file") || { unread "$file"; continue; }
  size="\${before%% *}"; changed="\${before##* }"
  if [ "$max" -gt 0 ] && [ "$size" -gt "$max" ]; then continue; fi
  if [ "$oldest" -gt 0 ] && [ "$changed" -gt "$oldest" ]; then continue; fi
  stable_sum "$file" "$before" || { unread "$file"; continue; }
  printf '%s %s %s\\0' "$size" "$digest" "$file"
done
exit 0
`;

// The last record says that the list is complete. "cat" makes the output one pipe, into which
// the workers' short records go undivided.
const MANIFEST_SCRIPT = `${ENTER_FOLDER}
max="$3"; age="$4"; mode="$5"; worker="$6"; shift 6
if [ -d "$folder" ]; then
  cd "$folder" || exit 97
  oldest=0; [ "$age" -gt 0 ] && oldest=$(($(date +%s) - age))
  only=()
  for extension in "$@"; do
    [ "\${#only[@]}" -gt 0 ] && only+=(-o)
    only+=(-iname "*.$extension")
  done
  [ "\${#only[@]}" -gt 0 ] && only=('(' "\${only[@]}" ')')
  list() {
    if [ "$mode" = names ]; then cat; return; fi
    find . -type d '(' ${LEFT_OUT} ')' -prune \\
      -o -type f \${only[@]+"\${only[@]}"} -print0 2>/dev/null || true # a folder it may not read
  }
  cores=$(nproc 2>/dev/null || echo 2); [ "$cores" -gt 4 ] && cores=4
  set -o pipefail
  list "$@" | xargs -0 -n 32 -P "$cores" nice -n 10 bash -c "$worker" cowork "$max" "$oldest" | cat
  code=$?
  [ "$code" -eq 0 ] || exit "$code"
fi
printf 'end\\0'
`;

async function* records(stdout: AsyncIterable<Buffer>): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of stdout) {
    let data = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
    for (let at = data.indexOf(0); at >= 0; at = data.indexOf(0)) {
      yield data.toString("utf8", 0, at);
      data = data.subarray(at + 1);
    }
    if (data.length > 16 * 1024) throw new Error("The machine sent an unreadable list of files.");
    rest = data;
  }
}

/**
 * The files of a folder on the machine with their sizes and checksums, by relative path. A folder
 * that is not there yet has none. Links are left out, as are files that change right now.
 */
export async function remoteManifest(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder &
    ManifestFilter & {
      minAgeSeconds?: number;
      /** Existing paths that could not be compared. Uploads must leave them alone. */
      onUnread?: (name: string) => void;
    },
): Promise<Map<string, FileFacts>> {
  const names = input.names && requireNames(input.names);
  const files = new Map<string, FileFacts>();
  if (names?.length === 0) return files;
  const extensions = assertExtensions(input.extensions);
  const allowed = new Set(extensions.map((extension) => extension.toLowerCase()));
  let complete = false;
  const read = async (stdout: AsyncIterable<Buffer>) => {
    for await (const record of records(stdout)) {
      if (record === "end") {
        complete = true;
        continue;
      }
      if (record.startsWith("unread ")) {
        const name = cleanName(record.slice(7));
        if (name && !isPrivate(name)) input.onUnread?.(name);
        continue;
      }
      const match = /^(\d{1,15}) ([0-9a-f]{64}) (.+)$/s.exec(record);
      if (!match) throw new Error("The machine sent an unreadable list of files.");
      const name = cleanName(match[3]);
      if (!name || isPrivate(name)) continue;
      if (allowed.size > 0 && !allowed.has(extensionOf(name))) continue;
      if (!names && files.size >= MAX_TRANSFER_FILES) throw tooManyFiles();
      files.set(name, { bytes: Number(match[1]), sha256: match[2] });
    }
  };
  const result = await run(
    machine,
    machineScript(machine, MANIFEST_SCRIPT, [
      ...folderArguments(input),
      String(Math.max(0, Math.floor(input.maxBytesPerFile ?? 0))),
      String(Math.max(0, Math.ceil(input.minAgeSeconds ?? 0))),
      names ? "names" : "tree",
      HASH_WORKER,
      ...extensions,
    ]),
    {
      ...(names ? { input: nameList(names) } : {}),
      onStdout: read,
      timeoutMs: GPU_TRANSFER_TIMEOUT_MS,
      signal: input.signal,
    },
  );
  if (result.exitCode !== 0 || !complete) {
    throw new GpuMachineSshError(
      `${machine.name} could not list its files: ${lastLine(result.stderr) || `exit code ${result.exitCode}`}`,
    );
  }
  return files;
}

// Files and folders with other letters than those of ASCII, by their bytes.
const SPELLINGS_SCRIPT = `${ENTER_FOLDER}
if [ -d "$folder" ]; then
  cd "$folder" || exit 97
  LC_ALL=C find . -type d '(' ${LEFT_OUT} ')' -prune -o -name '*[! -~]*' -print0 \\
    2>/dev/null || true # a folder it may not read
fi
printf 'end\\0'
`;

/** Gives the paths that a file from here can have on the machine, the likeliest first. */
async function spellingsThere(
  run: RemoteRunner,
  machine: GpuMachine,
  { names, signal, ...place }: RemoteFolder & { names: readonly string[]; signal?: AbortSignal },
): Promise<(name: string) => string[]> {
  const hasOneSpelling = (name: string) => name.normalize("NFD") === name;
  if (process.platform !== "darwin" || names.every(hasOneSpelling)) return (name) => [name];
  const found = new Map<string, string[]>();
  let listed = 0;
  let complete = false;
  const result = await run(
    machine,
    machineScript(machine, SPELLINGS_SCRIPT, folderArguments(place)),
    {
      onStdout: async (stdout) => {
        for await (const record of records(stdout)) {
          if (record === "end") {
            complete = true;
            continue;
          }
          const name = cleanName(record);
          if (!name) continue;
          listed += 1;
          if (listed > MAX_LISTED_FILES) {
            throw new Error(`${machine.name} holds too many files to compare them.`);
          }
          const { dir, base } = path.posix.parse(name);
          const usual = path.posix.join(dir, portable(base));
          const same = found.get(usual) ?? [];
          found.set(usual, name === usual ? [name, ...same] : [...same, name]);
        }
      },
      timeoutMs: SIZES_TIMEOUT_MS,
      signal,
    },
  );
  if (result.exitCode !== 0 || !complete) {
    throw new GpuMachineSshError(`${machine.name} could not list its files.`);
  }
  return (name) => {
    let paths = [""];
    for (const part of name.split("/")) {
      paths = paths.flatMap((folder) => {
        const usual = path.posix.join(folder, part);
        return found.get(usual) ?? [usual];
      });
      if (paths.length > 1) return paths;
    }
    return paths.filter((other) => cleanName(other) === other);
  };
}

/** A selection of just one Linux path may still name more than one file on a Mac.
 * Check the containing folders, too, including siblings outside the selection. */
export async function ambiguousRemotePaths(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder & { names: readonly string[]; signal?: AbortSignal },
): Promise<Set<string>> {
  const ambiguous = new Set<string>();
  if (process.platform !== "darwin") return ambiguous;
  const names = input.names.map(portable);
  const spellings = await spellingsThere(run, machine, { ...input, names });
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name) || spellings(name).length > 1) ambiguous.add(name);
    seen.add(name);
  }
  return ambiguous;
}

/**
 * What the machine has of files from here, by the names there. macOS takes an "ü" of one character
 * and one of two for the same letter, while Linux keeps a file of its own for each. So a file is
 * looked for under every spelling its path has there, and a new one goes into the folder that is
 * there.
 */
export async function filesThere(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder & { names: readonly string[]; signal?: AbortSignal },
): Promise<{
  there: Map<string, FileFacts>;
  /** Names there of files that could not be compared. */
  unread: Set<string>;
  /** One local name cannot choose between distinct files or directories on Linux. */
  ambiguous: Set<string>;
  /** The name there of each file, by its name here. */
  namesThere: Map<string, string>;
}> {
  const spellings = await spellingsThere(run, machine, input);
  const namesThere = new Map<string, string>();
  const ambiguous = new Set<string>();
  const unread = new Set<string>();
  for (const name of input.names) {
    const choices = spellings(name);
    if (choices.length === 1) namesThere.set(name, choices[0]);
    else {
      // Even if only one file exists, its two possible parent folders belong
      // to different Linux paths. Do not select one based on directory order.
      if (choices.length > 1) ambiguous.add(name);
      unread.add(name);
    }
  }
  const there = await remoteManifest(run, machine, {
    ...input,
    names: [...namesThere.values()],
    onUnread: (name) => unread.add(name),
  });
  return { there, unread, namesThere, ambiguous };
}

// List file versions without hashing a large render cache on every shutdown review.
const SIZES_SCRIPT = `${ENTER_FOLDER}
export LC_ALL=C
if [ -d "$folder" ]; then
  cd "$folder" || exit 97
  if find . -maxdepth 0 -printf '' >/dev/null 2>&1; then
    find . -type d '(' ${LEFT_OUT} ')' -prune -o -type f -size +0 -printf '${GNU_FILE_STAT} %P\\0' || exit 98
  else
    set -o pipefail
    find . -type d '(' ${LEFT_OUT} ')' -prune -o -type f -size +0 -exec stat -f '${BSD_FILE_STAT} %N' {} + | tr '\\n' '\\0' || exit 98
  fi
fi
printf 'end\\0'
`;

/**
 * Names, sizes and versions of all files in a folder on the machine that hold something. Names keep the form
 * they have there, also ones that can't be copied.
 */
export async function remoteSizes(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder & { signal?: AbortSignal },
): Promise<Map<string, { bytes: number; stamp: string }>> {
  const sizes = new Map<string, { bytes: number; stamp: string }>();
  let complete = false;
  const result = await run(machine, machineScript(machine, SIZES_SCRIPT, folderArguments(input)), {
    onStdout: async (stdout) => {
      for await (const record of records(stdout)) {
        if (record === "end") {
          complete = true;
          continue;
        }
        const { name, bytes, stamp } = readRemoteStat(record);
        if (name.split("/").some((part) => PARTIAL_FILE.test(part))) continue;
        if (complete || sizes.has(name)) throw new Error("The file list changed. Check it again.");
        if (sizes.size >= MAX_LISTED_FILES) {
          throw new Error(`${machine.name} holds too many files to compare them.`);
        }
        sizes.set(name, { bytes, stamp });
      }
    },
    timeoutMs: SIZES_TIMEOUT_MS,
    signal: input.signal,
  });
  if (result.exitCode !== 0 || !complete) {
    throw new GpuMachineSshError(`${machine.name} could not list its files.`);
  }
  return sizes;
}

const extensionOf = (name: string) => path.posix.extname(name).slice(1).toLowerCase();
const tooManyFiles = () =>
  new Error(`The folder has more than ${MAX_TRANSFER_FILES} files. Choose a smaller folder.`);

// ---- What is here ----------------------------------------------------------------------------

export interface LocalFiles {
  /** Relative paths with forward slashes. */
  files: string[];
  /** Keys, links and folders that belong to this computer. */
  skipped: string[];
}

/** macOS may keep "ı̈" in two characters where Linux has one; files are the same either way. */
export const portable = (name: string) =>
  process.platform === "darwin" ? name.normalize("NFC") : name;

/** Every file that may be copied from the given files and folders below `root`. */
export async function listLocalFiles(
  root: string,
  paths: readonly string[] = ["."],
  signal?: AbortSignal,
): Promise<LocalFiles> {
  const realRoot = await fs.promises.realpath(root);
  const files = new Set<string>();
  const skipped: string[] = [];
  const add = (name: string) => {
    if (files.size >= MAX_TRANSFER_FILES && !files.has(name)) throw tooManyFiles();
    files.add(name);
  };
  const walk = async (folder: string): Promise<void> => {
    throwIfAborted(signal);
    const entries = await fs.promises.readdir(path.join(realRoot, folder), { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const child = portable(folder ? `${folder}/${entry.name}` : entry.name);
      if (PARTIAL_FILE.test(entry.name)) continue;
      if (
        NEVER_UPLOADED.test(entry.name) ||
        mayHoldKeys(entry.name) ||
        entry.isSymbolicLink() ||
        (entry.isDirectory() && LOCAL_ONLY_FOLDERS.includes(entry.name)) ||
        cleanName(child) !== child
      ) {
        skipped.push(child);
      } else if (entry.isDirectory()) await walk(child);
      else if (entry.isFile()) add(child);
    }
  };
  for (const given of paths) {
    const trimmed = given.replace(/\\/g, "/").replace(/\/+$/, "");
    const name = trimmed === "" || trimmed === "." ? "" : cleanName(trimmed);
    if (name === null) throw new Error(`${given} is not a path inside the project folder.`);
    if (name && isPrivate(name)) {
      skipped.push(name);
      continue;
    }
    const absolute = path.join(realRoot, name);
    const real = await fs.promises.realpath(absolute).catch(() => null);
    if (!real) throw new Error(`${given} does not exist.`);
    if (!isPathInside(realRoot, real)) throw new Error(`${given} leads out of the project folder.`);
    const stat = await fs.promises.lstat(absolute);
    // Only the person naming one specific file may opt it in. Never infer that intent
    // from a folder name or from the automatic selection of a film's code.
    if (stat.isDirectory() && name.split("/").some(mayHoldKeys)) skipped.push(name);
    else if (stat.isDirectory()) await walk(name);
    else if (stat.isFile()) add(portable(name));
    else skipped.push(name);
  }
  return { files: [...files], skipped };
}

/** Opens the file that lies there, not one a link leads to outside `realRoot`. */
async function openInside(realRoot: string, name: string): Promise<fs.promises.FileHandle> {
  const absolute = path.join(realRoot, name);
  const handle = await fs.promises.open(
    absolute,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
  );
  try {
    const real = await fs.promises.realpath(absolute);
    const [opened, current] = await Promise.all([handle.stat(), fs.promises.stat(real)]);
    if (
      !opened.isFile() ||
      opened.dev !== current.dev ||
      opened.ino !== current.ino ||
      !isPathInside(realRoot, real)
    ) {
      throw new Error(`${path.basename(name)} may not be read.`);
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** Null when the file is gone, is a link, is too large or changed while it was read. */
async function hashLocalFile(
  realRoot: string,
  name: string,
  maxBytes: number | undefined,
  signal?: AbortSignal,
): Promise<FileFacts | null> {
  let handle: fs.promises.FileHandle;
  try {
    handle = await openInside(realRoot, name);
  } catch {
    return null;
  }
  try {
    const before = await handle.stat({ bigint: true });
    if (maxBytes !== undefined && before.size > maxBytes) return null;
    const hash = createHash("sha256");
    // Read piece by piece: the app's own work goes on between two pieces of a large frame.
    const stream = handle.createReadStream({ autoClose: false, highWaterMark: READ_CHUNK });
    for await (const chunk of stream) {
      throwIfAborted(signal);
      hash.update(chunk as Buffer);
    }
    const after = await fs.promises
      .lstat(path.join(realRoot, name), { bigint: true })
      .catch(() => null);
    if (!after || !sameFileVersion(before, after)) return null;
    return { bytes: Number(before.size), sha256: hash.digest("hex") };
  } finally {
    await handle.close();
  }
}

/** The files of a folder here, in the form `remoteManifest` gives for the other side. */
export async function localManifest(
  root: string,
  input: ManifestFilter = {},
): Promise<Map<string, FileFacts>> {
  const result = new Map<string, FileFacts>();
  const realRoot = await fs.promises.realpath(root).catch(() => null);
  if (!realRoot) return result;
  const allowed = new Set(assertExtensions(input.extensions).map((entry) => entry.toLowerCase()));
  const names = input.names
    ? requireNames(input.names).filter((name) => !isPrivate(name))
    : (await listLocalFiles(realRoot, ["."], input.signal)).files;
  const wanted = names.filter((name) => allowed.size === 0 || allowed.has(extensionOf(name)));
  const facts = new Map<string, FileFacts>();
  let next = 0;
  // Two at a time: more would only make the disk seek and the computer hot.
  const worker = async () => {
    while (next < wanted.length) {
      throwIfAborted(input.signal);
      const name = wanted[next++];
      const found = await hashLocalFile(realRoot, name, input.maxBytesPerFile, input.signal);
      if (found) facts.set(name, found);
    }
  };
  await Promise.all([worker(), worker()]);
  for (const name of wanted) {
    const found = facts.get(name);
    if (found) result.set(name, found);
  }
  return result;
}

// ---- From the machine ------------------------------------------------------------------------

// A name that is gone by now makes tar complain and go on with the others.
const FETCH_SCRIPT = `${ENTER_FOLDER}
export COPYFILE_DISABLE=1
cd "$folder" || exit 97
exec tar --format=pax --no-recursion -cf - --null -T -
`;

/** Puts a finished file in its place, and fails when something is there already. */
async function moveIntoPlace(partial: string, target: string): Promise<boolean> {
  try {
    // A second name for the same file: unlike a rename, this never replaces anything.
    await fs.promises.link(partial, target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
  }
  // Drives formatted for Windows have no second names.
  const taken = await fs.promises.lstat(target).then(
    () => true,
    () => false,
  );
  if (taken) return false;
  await fs.promises.rename(partial, target);
  return true;
}

/**
 * Copies files from the machine into `targetRoot`. Each one is written beside its place under
 * another name, checked against its sum and then renamed, so an interrupted copy is continued by
 * asking for the files that are still missing.
 *
 * Nothing is overwritten: a name that is taken comes back in `failed`, as does a file that
 * changed on the machine. When the connection breaks for good, the files not reached are in
 * `failed` too; it throws only when nothing arrived, when it was cancelled, or when this
 * computer cannot write.
 */
export async function fetchFiles(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder & {
    files: Array<{ path: string } & FileFacts>;
    targetRoot: string;
    signal?: AbortSignal;
    /** Metadata of the verified file once its final name is in place. */
    onFile?: (path: string, version: fs.BigIntStats) => void;
  },
): Promise<{ written: string[]; failed: string[] }> {
  const written: string[] = [];
  const failed: string[] = [];
  const names = requireNames(input.files.map((file) => file.path));
  let waiting = input.files.map((file, index) => ({ ...file, path: names[index] }));
  if (waiting.length === 0) return { written, failed };
  const place = folderArguments(input);
  await fs.promises.mkdir(input.targetRoot, { recursive: true });
  const realRoot = await fs.promises.realpath(input.targetRoot);
  let brokenWithoutProgress = 0;

  while (waiting.length > 0) {
    throwIfAborted(input.signal);
    const batch: typeof waiting = [];
    let bytes = 0;
    for (const file of waiting) {
      if (batch.length > 0 && (bytes + file.bytes > BATCH_BYTES || batch.length >= BATCH_FILES)) {
        break;
      }
      batch.push(file);
      bytes += file.bytes;
    }
    const expected = new Map(batch.map((file) => [file.path, file]));
    const settled = new Set<string>();
    const settle = (name: string, ok: boolean) => {
      settled.add(name);
      (ok ? written : failed).push(name);
    };
    let broken: unknown;
    try {
      const result = await run(machine, machineScript(machine, FETCH_SCRIPT, place), {
        input: nameList(batch.map((file) => file.path)),
        onStdout: async (stdout) => {
          for await (const entry of readTar(stdout)) {
            const name = safeEntryPath(entry.path);
            const file = name === null ? undefined : expected.get(name);
            if (!name || !file || settled.has(name)) continue;
            if (entry.size !== file.bytes) settle(name, false);
            else
              settle(
                name,
                await saveFile(realRoot, name, file.sha256, entry.content, input.onFile),
              );
          }
        },
        timeoutMs: transferTimeout(bytes),
        signal: input.signal,
      });
      if (result.exitCode === 97) {
        throw new GpuMachineSshError(`The folder is no longer on ${machine.name}.`);
      }
      for (const file of batch) if (!settled.has(file.path)) settle(file.path, false);
    } catch (error) {
      throwIfAborted(input.signal);
      if (error instanceof LocalDiskError) throw error;
      broken = error;
    }
    waiting = waiting.filter((file) => !settled.has(file.path));
    if (broken === undefined) {
      brokenWithoutProgress = 0;
      continue;
    }
    brokenWithoutProgress = settled.size > 0 ? 0 : brokenWithoutProgress + 1;
    if (brokenWithoutProgress >= 2) {
      if (written.length === 0) throw broken;
      log.warn(`Stopped copying from ${machine.name} after ${written.length} files:`, broken);
      failed.push(...waiting.map((file) => file.path));
      break;
    }
  }
  return { written, failed };
}

async function saveFile(
  realRoot: string,
  name: string,
  sha256: string,
  content: AsyncIterable<Buffer>,
  onFile?: (path: string, version: fs.BigIntStats) => void,
): Promise<boolean> {
  const target = path.join(realRoot, name);
  const folder = path.dirname(target);
  const partial = path.join(
    folder,
    `.${path.basename(target).slice(0, 60)}.${randomBytes(4).toString("hex")}.part`,
  );
  const local = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const reason =
        code === "ENOSPC"
          ? "The disk of this computer is full."
          : `${name} could not be written here (${code ?? "unknown error"}).`;
      throw new LocalDiskError(reason);
    }
  };
  await local(fs.promises.mkdir(folder, { recursive: true }));
  // A folder on the way can be a link that leads somewhere else.
  if (!isPathInside(realRoot, await local(fs.promises.realpath(folder)))) {
    throw new LocalDiskError(`${name} would be written outside its folder.`);
  }
  let version: fs.BigIntStats | undefined;
  try {
    const handle = await local(fs.promises.open(partial, "wx", 0o644));
    const hash = createHash("sha256");
    try {
      for await (const chunk of content) {
        hash.update(chunk);
        await local(handle.writeFile(chunk));
      }
      if (onFile) version = await local(handle.stat({ bigint: true }));
    } finally {
      await handle.close();
    }
    if (hash.digest("hex") !== sha256) return false;
    if (!(await local(moveIntoPlace(partial, target)))) return false;
  } finally {
    await fs.promises.rm(partial, { force: true });
  }
  if (onFile && version) {
    // Creating the final link and removing the temporary name both change ctime.
    // Bind that last timestamp only to the same file we checked while it was private.
    const final = await fs.promises.lstat(target, { bigint: true }).catch(() => null);
    if (
      !final?.isFile() ||
      final.dev !== version.dev ||
      final.ino !== version.ino ||
      final.size !== version.size ||
      final.mtimeNs !== version.mtimeNs
    )
      return false;
    onFile(name, final);
  }
  return true;
}

// ---- To the machine --------------------------------------------------------------------------

// Everything arrives in a folder of its own first. A connection that breaks half way then never
// leaves half a script where a running job or an agent would read it. The first path component
// is the expected checksum at the destination, or "new" for a file that did not exist.
const PUT_SCRIPT = `${ENTER_FOLDER}
${CHECK_FILE}
mkdir -p "$folder" && cd "$folder" || exit 97
folder=$(pwd)
stage=$(mktemp -d "$folder/.cowork-put.XXXXXX") || exit 97
trap 'rm -rf "$stage"' EXIT
trap 'exit 98' HUP INT TERM PIPE
cd "$stage" || exit 97
tar --no-same-owner -xf - || exit 98
[ "$(find . -type f | wc -l)" -eq "$3" ] || { echo "The files did not arrive complete." >&2; exit 98; }
find . -mindepth 2 -type d -print0 | while IFS= read -r -d '' dir; do
  mkdir -p "$folder/\${dir#./*/}" || exit 99
done || exit 99
changed() { echo "$name changed on the machine. Try again." >&2; exit 99; }
find . -type f -print0 | while IFS= read -r -d '' file; do
  entry="\${file#./}"; prior="\${entry%%/*}"; name="\${entry#*/}"; target="$folder/$name"
  if [ -d "$target" ]; then echo "$name is a folder on the machine." >&2; exit 99; fi
  if [ "$prior" = new ]; then
    mv -n "$file" "$target" || changed
    [ ! -e "$file" ] || changed
  else
    [ -f "$target" ] && [ ! -L "$target" ] || changed
    before=$(look "$target") && stable_sum "$target" "$before" && [ "$digest" = "$prior" ] || changed
    mv -f "$file" "$target" || exit 99
  fi
done || exit 99
echo done
`;

// A second name for the same file: it stays where it is until the new one takes its place, so a
// program that reads it at this moment finds it. Drives without second names get a copy.
const SET_ASIDE_SCRIPT = `${ENTER_FOLDER}
cd "$folder" || exit 97
while IFS= read -r -d '' name && IFS= read -r -d '' aside; do
  [ -f "$name" ] && [ ! -L "$name" ] || exit 98
  [ ! -e "$aside" ] && [ ! -L "$aside" ] || exit 98
  ln "$name" "$aside" 2>/dev/null || cp -np "$name" "$aside" || exit 98
done
printf 'done'
`;

/** Gives files on the machine a second name each, so that replacing them loses nothing. */
export async function setAside(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder & { names: ReadonlyMap<string, string>; signal?: AbortSignal },
): Promise<void> {
  if (input.names.size === 0) return;
  const result = await run(
    machine,
    machineScript(machine, SET_ASIDE_SCRIPT, folderArguments(input)),
    {
      input: nameList(requireNames([...input.names].flat())),
      timeoutMs: GPU_TRANSFER_TIMEOUT_MS,
      signal: input.signal,
    },
  );
  if (result.exitCode !== 0 || !result.stdout.includes("done")) {
    throw new GpuMachineSshError(
      `${machine.name} could not keep its own versions of files, so nothing was sent.`,
    );
  }
}

/**
 * Sends files and folders below `root` to the same relative places in the machine's folder, and
 * replaces only what is still there unchanged since comparison. Keys, sign-ins, links and
 * folders that belong to one computer are left out and named in `skipped`.
 */
export async function putFiles(
  run: RemoteRunner,
  machine: GpuMachine,
  input: RemoteFolder & {
    root: string;
    paths: string[];
    /** What is there, by the names there. */
    before: ReadonlyMap<string, FileFacts>;
    /** From `filesThere`, for files that go by another spelling there. */
    namesThere?: ReadonlyMap<string, string>;
    signal?: AbortSignal;
  },
): Promise<{ files: number; bytes: number; skipped: string[] }> {
  const realRoot = await fs.promises.realpath(input.root);
  const { files, skipped } = await listLocalFiles(realRoot, input.paths, input.signal);
  if (files.length === 0) return { files: 0, bytes: 0, skipped };
  let expected = 0;
  for (const name of files) expected += (await fs.promises.stat(path.join(realRoot, name))).size;
  let bytes = 0;
  async function* sources(): AsyncGenerator<TarSource> {
    for (const name of files) {
      const handle = await openInside(realRoot, name);
      try {
        const { size, mode } = await handle.stat();
        bytes += size;
        if (bytes > MAX_TRANSFER_BYTES) {
          throw new Error("That is more than 8 GB. Send it in smaller parts.");
        }
        const target = input.namesThere?.get(name) ?? name;
        const prior = input.before.get(target)?.sha256 ?? "new";
        yield {
          path: `${prior}/${target}`,
          size,
          executable: (mode & 0o100) !== 0,
          read: () =>
            size === 0
              ? (async function* () {})()
              : handle.createReadStream({ start: 0, end: size - 1, autoClose: false }),
        };
      } finally {
        await handle.close();
      }
    }
  }
  const result = await run(
    machine,
    machineScript(machine, PUT_SCRIPT, [...folderArguments(input), String(files.length)]),
    {
      input: createTarStream(sources()),
      timeoutMs: transferTimeout(expected),
      signal: input.signal,
    },
  );
  if (result.exitCode !== 0 || !result.stdout.includes("done")) {
    throw new GpuMachineSshError(
      `The files could not be sent to ${machine.name}: ${lastLine(result.stderr) || `exit code ${result.exitCode}`}`,
    );
  }
  return { files: files.length, bytes, skipped };
}
