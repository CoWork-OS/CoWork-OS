/** Puts the engine, llama.cpp's own server, on this computer: one pinned build, checked first. */
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";
import { ENGINE_VERSION, type EngineBuild } from "./catalogue";
import { downloadPinnedFile, type DownloadOptions } from "./download";

const run = promisify(execFile);

export type Extract = (archive: string, folder: string) => Promise<void>;

/** The archive passed its checksum before this, so its contents are the reviewed ones. */
const extractWithTar: Extract = async (archive, folder) => {
  const tar =
    process.platform === "win32"
      ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
      : "/usr/bin/tar";
  await run(tar, ["-xf", archive, "-C", folder], { timeout: 120_000 });
};

/** Where the program of this build is once it is installed. The version is part of the path. */
export function engineProgram(root: string, build: EngineBuild): string {
  return path.join(root, "engine", ENGINE_VERSION, build.program);
}

export const hasEngine = (root: string, build: EngineBuild): boolean =>
  fs.existsSync(engineProgram(root, build));

export async function installEngine(
  root: string,
  build: EngineBuild,
  options: DownloadOptions & { extract?: Extract },
): Promise<string> {
  const program = engineProgram(root, build);
  if (hasEngine(root, build)) return program;

  const engines = path.join(root, "engine");
  const archive = path.join(engines, path.basename(new URL(build.url).pathname));
  await downloadPinnedFile(build, archive, options);

  // Unpacked beside its place and then moved, so a half unpacked engine is never started.
  const unpacked = path.join(engines, `${ENGINE_VERSION}.unpacking`);
  await fs.promises.rm(unpacked, { recursive: true, force: true });
  await fs.promises.mkdir(unpacked, { recursive: true });
  await (options.extract ?? extractWithTar)(archive, unpacked);
  if (!fs.existsSync(path.join(unpacked, build.program))) {
    throw new Error("The engine's archive does not hold the expected program.");
  }
  const target = path.join(engines, ENGINE_VERSION);
  await fs.promises.rm(target, { recursive: true, force: true });
  await fs.promises.rename(unpacked, target);

  // The archive and engines of earlier versions are of no more use.
  for (const name of await fs.promises.readdir(engines)) {
    if (name === ENGINE_VERSION) continue;
    await fs.promises.rm(path.join(engines, name), { recursive: true, force: true });
  }
  return program;
}
