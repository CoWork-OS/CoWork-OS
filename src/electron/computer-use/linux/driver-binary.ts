/**
 * Finds the desktop driver that ships in the Linux packages and checks that it is the pinned
 * build before anything starts it. Nothing is downloaded here: packaging fetches it
 * (scripts/fetch_linux_desktop_driver.mjs).
 */

import { createHash } from "crypto";
import { createReadStream } from "fs";
import { stat } from "fs/promises";
import * as path from "path";
import release from "../../../shared/linux-desktop-driver.json";

export const LINUX_DRIVER_VERSION = release.version;
const DRIVER_DIR = "linux-desktop-driver";
const DRIVER_FILE = "cua-driver";

/** The driver file is missing or is not the build this version of the app was made for. */
export class LinuxDriverFileError extends Error {
  constructor(readonly problem: "missing" | "changed" | "unsupported") {
    super(
      problem === "unsupported"
        ? `CoWork OS can't control apps on this kind of processor (${process.arch}).`
        : problem === "missing"
          ? "The part of CoWork OS that controls apps is missing from this installation."
          : "The part of CoWork OS that controls apps was changed after it was installed, so it was not started.",
    );
    this.name = "LinuxDriverFileError";
  }
}

function driverCandidates(): string[] {
  const candidates: string[] = [];
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, DRIVER_DIR));
  // A development checkout, after `npm run linux-driver:fetch`.
  candidates.push(path.resolve(__dirname, "../../../../build", DRIVER_DIR));
  candidates.push(path.resolve(__dirname, "../../../../../build", DRIVER_DIR));
  candidates.push(path.join(process.cwd(), "build", DRIVER_DIR));
  return candidates.map((dir) => path.join(dir, DRIVER_FILE));
}

async function sha256(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** The checked file, so an unchanged driver is hashed once per run of the app. */
let checked: { filePath: string; stamp: string } | null = null;

export async function resolveLinuxDriver(
  candidates: string[] = driverCandidates(),
  expected: string | undefined = (release.targets as Record<string, { binarySha256: string }>)[
    `linux-${process.arch}`
  ]?.binarySha256,
): Promise<string> {
  if (!expected) throw new LinuxDriverFileError("unsupported");
  for (const filePath of candidates) {
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) continue;
    const stamp = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
    if (checked?.filePath === filePath && checked.stamp === stamp) return filePath;
    if ((await sha256(filePath)) !== expected) throw new LinuxDriverFileError("changed");
    checked = { filePath, stamp };
    return filePath;
  }
  throw new LinuxDriverFileError("missing");
}
