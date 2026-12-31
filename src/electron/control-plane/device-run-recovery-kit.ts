import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { enrollment } from "../../shared/device-run";
import { filesystemComparisonKey, isFilesystemPathInside } from "../utils/path-containment";
import { getUserDataRootDir } from "../utils/user-data-dir";
import { RunVault } from "./room-store";

const header = enrollment.extend({
  format: z.literal("cowork-run-kit-v1"),
  runId: z.string().uuid(),
  revision: z.number().int().positive().safe(),
});
const capsule = header
  .extend({
    wrapped: z
      .string()
      .length(80)
      .regex(/^[A-Za-z0-9+/]+$/),
  })
  .strict();
type KitHeader = z.infer<typeof header>;
const context = (meta: KitHeader) =>
  JSON.stringify([meta.format, meta.bucket, meta.ticket, meta.runId, meta.revision]);
const prefix = Buffer.from("cowork-run-unlock-v1\n");
const limit = 8192;
export type KitPaths = { capsule: string; unlock: string };
export type KitDialogs = {
  pick: (action: "export" | "import" | "verify") => Promise<KitPaths | undefined>;
  confirm: (action: "export" | "import", bucket: string, runId: string) => Promise<boolean>;
};

// Only native dialogs supply paths and authorize changes. The device proxy
// can request a dialog but never receives either part of a recovery kit.
export const nativeKitDialogs: KitDialogs = {
  async confirm(action, bucket, runId) {
    const { dialog } = await import("electron");
    const save = action === "export";
    const result = await dialog.showMessageBox({
      type: "warning",
      message: save
        ? "Create an offline coordinator recovery kit?"
        : "Trust this kit and register this desktop?",
      detail:
        (save
          ? "Anyone with both files and bucket access can manage assignments and read this run’s saved files. Use separate secure locations outside CoWork OS. Keep the unlock file offline."
          : "Use only a kit from the trusted run owner. This run can send work to your paired devices and this desktop can take over automatically.") +
        "\n\nRun " +
        runId +
        "\n" +
        bucket,
      buttons: ["Cancel", save ? "Create kit" : "Register desktop"],
      defaultId: 0,
      cancelId: 0,
    });
    return result.response === 1;
  },
  async pick(action) {
    const { dialog } = await import("electron");
    async function select(unlock: boolean) {
      const title = unlock
        ? "Coordinator unlock file · keep separately"
        : "Encrypted coordinator recovery file";
      const filters = [
        {
          name: unlock ? "Unlock file" : "Recovery file",
          extensions: [unlock ? "cwunlock" : "cwrun"],
        },
      ];
      if (action === "export") {
        const result = await dialog.showSaveDialog({
          title,
          filters,
          defaultPath: "CoWork OS." + filters[0].extensions[0],
          properties: ["createDirectory", "dontAddToRecent"],
        });
        return result.canceled ? undefined : result.filePath;
      }
      const result = await dialog.showOpenDialog({
        title,
        filters,
        properties: ["openFile", "dontAddToRecent"],
      });
      return result.canceled ? undefined : result.filePaths[0];
    }
    const capsule = await select(false);
    if (!capsule) return;
    const unlock = await select(true);
    if (unlock) return { capsule, unlock };
  },
};

async function locations(files: KitPaths, root: string) {
  const home = await realpath(root);
  async function resolve(file: string) {
    if (!path.isAbsolute(file)) throw new Error("Invalid kit path.");
    const dir = await realpath(path.dirname(file));
    if (isFilesystemPathInside(home, dir)) throw new Error("Keep the kit outside the profile.");
    return path.join(dir, path.basename(file));
  }
  const [capsule, unlock] = await Promise.all([resolve(files.capsule), resolve(files.unlock)]);
  if (
    filesystemComparisonKey(path.dirname(capsule)) === filesystemComparisonKey(path.dirname(unlock))
  )
    throw new Error("Choose separate folders.");
  return { capsule, unlock };
}
async function read(file: string) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit)
    throw new Error("Invalid recovery file.");
  const handle = await open(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const info = await handle.stat();
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.ino !== stat.ino ||
      info.dev !== stat.dev ||
      info.size !== stat.size
    )
      throw new Error("Recovery file changed.");
    const buf = Buffer.alloc(info.size + 1);
    const { bytesRead } = await handle.read(buf);
    if (bytesRead !== info.size) throw new Error("Recovery file changed.");
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
async function create(file: string, data: Buffer) {
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export class RecoveryKit {
  constructor(
    readonly dialogs: KitDialogs = nativeKitDialogs,
    private root = getUserDataRootDir(),
  ) {}
  async save(files: KitPaths, info: Omit<KitHeader, "format">, vault: RunVault) {
    const paths = await locations(files, this.root);
    const meta = header.parse({ ...info, format: "cowork-run-kit-v1" });
    const key = randomBytes(32);
    try {
      const wrapped = vault.backup(key, context(meta));
      await create(paths.capsule, Buffer.from(JSON.stringify({ ...meta, wrapped })));
      const secret = Buffer.concat([prefix, key]);
      try {
        await create(paths.unlock, secret);
      } finally {
        secret.fill(0);
      }
    } finally {
      key.fill(0);
    }
  }
  async load(files: KitPaths) {
    const paths = await locations(files, this.root);
    const { wrapped, ...meta } = capsule.parse(
      JSON.parse((await read(paths.capsule)).toString("utf8")),
    );
    const secret = await read(paths.unlock);
    try {
      if (secret.length !== prefix.length + 32 || !secret.subarray(0, prefix.length).equals(prefix))
        throw new Error("Invalid unlock file.");
      const vault = RunVault.recover(secret.subarray(prefix.length), wrapped, context(meta));
      return { meta, vault };
    } finally {
      secret.fill(0);
    }
  }
}
