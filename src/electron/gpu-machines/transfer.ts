/** Copies files between the task's workspace and its folder on a GPU machine. */
import { randomBytes } from "crypto";
import * as fs from "fs";
import * as path from "path";
import type { Workspace } from "../../shared/types";
import { GPU_TRANSFER_TIMEOUT_MS, type GpuMachine } from "../../shared/gpu-machines";
import {
  assertWorkspaceFilesystemAccess,
  evaluateWorkspaceFilesystemAccess,
} from "../security/access-profile-paths";
import { GpuMachineSshError, machineScript, retryUnanswered, type RemoteRunner } from "./ssh";
import { createTarStream, readTar, type TarSource } from "./tar";

export const MAX_TRANSFER_FILES = 20_000;
export const MAX_TRANSFER_BYTES = 8 * 1024 ** 3;

type TransferWorkspace = Pick<Workspace, "path" | "permissions" | "isTemp">;

// Files that hold keys or sign-ins, and folders that are about this computer. A rented machine
// does not need them, so an upload of a whole folder leaves them out and says so.
export const NEVER_UPLOADED =
  /^(?:\.git|\.cowork|\.ssh|\.aws|\.azure|\.gnupg|\.netrc|\.npmrc|\.pypirc|\.env(?:\..*)?|id_(?:rsa|dsa|ecdsa|ed25519)|.*\.(?:pem|p12|pfx|keychain|kdbx)|\.DS_Store)$/i;

/** A path inside the task's folder on the machine: relative, and never above it. */
export function assertRemotePath(value: unknown, label: string): string {
  const text = typeof value === "string" ? value.trim().replace(/^(?:\.\/)+/, "") : "";
  if (!text || text === ".") return ".";
  const parts = text.replace(/\/+$/, "").split("/");
  if (
    text.length > 1_000 ||
    text.startsWith("/") ||
    text.startsWith("~") ||
    text.startsWith("-") ||
    /[\p{Cc}]/u.test(text) ||
    parts.some((part) => !part || part === "." || part === "..")
  ) {
    throw new Error(
      `${label} must be a path inside the task's folder on the machine, such as out/video.mp4.`,
    );
  }
  return parts.join("/");
}

interface LocalFile {
  absolute: string;
  relative: string;
}

/** Every file below a folder that may be sent. Symbolic links are not followed. */
async function* walk(root: string, relative = ""): AsyncGenerator<LocalFile | { skipped: string }> {
  const entries = await fs.promises.readdir(path.join(root, relative), { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const entry of entries) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (NEVER_UPLOADED.test(entry.name) || entry.isSymbolicLink()) yield { skipped: child };
    else if (entry.isDirectory()) yield* walk(root, child);
    else if (entry.isFile()) yield { absolute: path.join(root, child), relative: child };
  }
}

/** Opens the file that was checked, not whatever replaced it since. */
async function openChecked(
  workspace: TransferWorkspace,
  file: string,
): Promise<fs.promises.FileHandle> {
  const handle = await fs.promises.open(
    file,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
  );
  try {
    // A folder above the file could have become a link meanwhile, so check where it leads now.
    const real = await fs.promises.realpath(file);
    const [opened, current] = await Promise.all([handle.stat(), fs.promises.stat(real)]);
    const allowed = evaluateWorkspaceFilesystemAccess(workspace, real, "read");
    if (
      !opened.isFile() ||
      opened.dev !== current.dev ||
      opened.ino !== current.ino ||
      allowed.decision !== "allow"
    ) {
      throw new Error(`${path.basename(file)} may not be uploaded.`);
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export interface UploadResult {
  /** What was sent, by its path in the destination folder. */
  names: string[];
  files: number;
  bytes: number;
  skipped: string[];
  skippedCount: number;
}

export async function uploadToMachine(
  run: RemoteRunner,
  machine: GpuMachine,
  input: {
    workspace: TransferWorkspace;
    localPath: string;
    workFolder: string;
    remoteFolder: string;
    signal?: AbortSignal;
  },
): Promise<UploadResult> {
  const { workspace } = input;
  const root = assertWorkspaceFilesystemAccess(workspace, input.localPath, "read", "upload");
  const stat = await fs.promises.lstat(root).catch(() => null);
  if (!stat) throw new Error(`${input.localPath} does not exist.`);
  // The chosen path can lead into such a folder, or be one.
  const inWorkspace = path.relative(
    await fs.promises.realpath(workspace.path),
    await fs.promises.realpath(root).catch(() => root),
  );
  const secret = [...inWorkspace.split(path.sep), path.basename(root)].find((part) =>
    NEVER_UPLOADED.test(part),
  );
  if (secret) {
    throw new Error(`${secret} may hold keys or sign-ins, so it was not uploaded.`);
  }
  const result: UploadResult = { names: [], files: 0, bytes: 0, skipped: [], skippedCount: 0 };
  const skip = (name: string) => {
    result.skippedCount += 1;
    if (result.skipped.length < 20) result.skipped.push(name);
  };

  const files: LocalFile[] = [];
  if (stat.isFile()) {
    files.push({ absolute: root, relative: path.basename(root) });
  } else if (stat.isDirectory()) {
    for await (const file of walk(root)) {
      if ("skipped" in file) skip(file.skipped);
      else if (
        evaluateWorkspaceFilesystemAccess(workspace, file.absolute, "read").decision !== "allow"
      )
        skip(file.relative);
      else files.push(file);
      if (files.length > MAX_TRANSFER_FILES) {
        throw new Error(
          `The folder has more than ${MAX_TRANSFER_FILES} files. Upload a smaller folder or an archive.`,
        );
      }
    }
  } else {
    throw new Error(`${input.localPath} is not a file or folder.`);
  }
  if (files.length === 0) throw new Error("There was nothing to upload.");

  async function* sources(): AsyncGenerator<TarSource> {
    for (const file of files) {
      const handle = await openChecked(workspace, file.absolute);
      try {
        const { size, mode } = await handle.stat();
        if (result.bytes + size > MAX_TRANSFER_BYTES) {
          throw new Error("The upload is larger than 8 GB.");
        }
        yield {
          path: file.relative,
          size,
          executable: (mode & 0o100) !== 0,
          read: () =>
            size === 0
              ? (async function* () {})()
              : handle.createReadStream({ start: 0, end: size - 1, autoClose: false }),
        };
        result.names.push(file.relative);
        result.files += 1;
        result.bytes += size;
      } finally {
        await handle.close();
      }
    }
  }

  const command = machineScript(
    machine,
    `mkdir -p "$base/$1/$2" && cd "$base/$1/$2" && exec tar --no-same-owner -xf -`,
    [input.workFolder, input.remoteFolder],
  );
  const response = await retryUnanswered((connectSeconds) => {
    // An attempt that never connected has read some files already.
    Object.assign(result, { names: [], files: 0, bytes: 0 });
    return run(machine, command, {
      input: createTarStream(sources()),
      timeoutMs: GPU_TRANSFER_TIMEOUT_MS,
      connectSeconds,
      signal: input.signal,
    });
  }, input.signal);
  if (response.exitCode !== 0) {
    throw new GpuMachineSshError(
      `The upload failed on ${machine.name}: ${response.stderr.trim().slice(-300) || `exit code ${response.exitCode}`}`,
    );
  }
  return result;
}

/** A path from the remote archive as a safe relative one, or null when it is not. */
export function safeEntryPath(entry: string): string | null {
  const parts = entry.split("/").filter((part) => part && part !== ".");
  const unsafe = (part: string) => part === ".." || /[\p{Cc}\\:]/u.test(part);
  return parts.length === 0 || entry.startsWith("/") || parts.some(unsafe) ? null : parts.join("/");
}

// A Mac's tar would otherwise add a "._" file beside each file.
const DOWNLOAD_SCRIPT = `
export COPYFILE_DISABLE=1
cd "$base/$1" 2>/dev/null || { echo "Nothing has been written on this machine yet." >&2; exit 66; }
if [ -d "$2" ]; then cd "$2" && exec tar --format=pax -cf - .
elif [ -f "$2" ]; then cd "$(dirname "$2")" && exec tar --format=pax -chf - "./$(basename "$2")"
else echo "There is no file or folder named $2." >&2; exit 66; fi
`;

export interface DownloadResult {
  /** What arrived, as the machine named it inside the folder, or the one file, that was asked for. */
  remoteNames: string[];
  /** Workspace-relative paths of what was written. */
  files: string[];
  absolutePaths: string[];
  bytes: number;
  warning?: string;
}

export async function downloadFromMachine(
  run: RemoteRunner,
  machine: GpuMachine,
  input: {
    workspace: TransferWorkspace;
    remotePath: string;
    workFolder: string;
    localFolder: string;
    overwrite: boolean;
    /** The path is one file, saved under this name and refused when it is larger. */
    asFile?: { name: string; maxBytes: number };
    signal?: AbortSignal;
  },
): Promise<DownloadResult> {
  const { workspace } = input;
  const result: DownloadResult = { remoteNames: [], files: [], absolutePaths: [], bytes: 0 };
  const allow = (relative: string) =>
    assertWorkspaceFilesystemAccess(
      workspace,
      path.join(input.localFolder, relative),
      "write",
      "download",
    );
  allow(".");
  const links: string[] = [];

  const save = async (stdout: AsyncIterable<Buffer>) => {
    for await (const entry of readTar(stdout, (link) => links.push(link))) {
      const sent = safeEntryPath(entry.path);
      if (!sent) throw new Error("The machine sent a file with an unsafe name.");
      const { asFile } = input;
      if (asFile && result.files.length > 0) throw new Error(`${input.remotePath} is a folder.`);
      if (asFile && entry.size > asFile.maxBytes) {
        throw new Error(
          `${input.remotePath} is larger than ${Math.round(asFile.maxBytes / 1024 ** 2)} MB.`,
        );
      }
      const relative = asFile?.name ?? sent;
      if (result.files.length >= MAX_TRANSFER_FILES) {
        throw new Error(`The folder has more than ${MAX_TRANSFER_FILES} files.`);
      }
      if (result.bytes + entry.size > MAX_TRANSFER_BYTES) {
        throw new Error("The download is larger than 8 GB.");
      }
      const target = allow(relative);
      if (!input.overwrite && fs.existsSync(target)) {
        throw new Error(
          `${path.join(input.localFolder, relative)} already exists. Set overwrite to replace it, or choose another folder.`,
        );
      }
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      // Written beside its final place and renamed, so a broken connection leaves no half file.
      const partial = path.join(
        path.dirname(target),
        `.${path.basename(target).slice(0, 80)}.${randomBytes(4).toString("hex")}.part`,
      );
      try {
        const handle = await fs.promises.open(partial, "wx", 0o644);
        try {
          for await (const chunk of entry.content) await handle.writeFile(chunk);
        } finally {
          await handle.close();
        }
        // The folder may have been swapped for a link while the file arrived.
        if (allow(relative) !== target) throw new Error(`${relative} may not be written.`);
        await fs.promises.rename(partial, target);
      } finally {
        await fs.promises.rm(partial, { force: true });
      }
      result.remoteNames.push(sent);
      result.files.push(path.relative(workspace.path, target));
      result.absolutePaths.push(target);
      result.bytes += entry.size;
    }
  };

  const response = await run(
    machine,
    machineScript(machine, DOWNLOAD_SCRIPT, [input.workFolder, input.remotePath]),
    { onStdout: save, timeoutMs: GPU_TRANSFER_TIMEOUT_MS, signal: input.signal },
  );
  const warnings: string[] = [];
  if (links.length > 0) {
    const names = links.slice(0, 5).join(", ");
    warnings.push(
      `${links.length} linked ${links.length === 1 ? "file was" : "files were"} not copied (${names}` +
        `${links.length > 5 ? ", ..." : ""}). To get one, download the path it points to, or replace ` +
        "the links with copies on the machine first (cp -rL).",
    );
  }
  // tar's 1 means a file was still being written while it was read; everything else arrived.
  if (response.exitCode === 1 && result.files.length > 0) {
    warnings.push("Some files were still being written, so they may be incomplete.");
  } else if (response.exitCode !== 0) {
    throw new GpuMachineSshError(
      response.stderr.trim().split("\n").at(-1)?.slice(0, 300) ||
        `The download failed on ${machine.name}.`,
    );
  }
  if (warnings.length > 0) result.warning = warnings.join(" ");
  return result;
}
