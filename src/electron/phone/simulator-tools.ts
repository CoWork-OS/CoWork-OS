import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { getUserDataDir } from "../utils/user-data-dir";
import { PhoneToolError, runPhoneTool } from "./phone-tools";

const SOURCE = "ios-simulator-bridge.m";
const FRAMEWORKS = ["Foundation", "CoreGraphics", "ImageIO", "IOSurface", "CoreImage"];
const FLAGS = [
  "-O2",
  "-fobjc-arc",
  ...FRAMEWORKS.flatMap((framework) => ["-framework", framework]),
];
const BUILD_TIMEOUT_MS = 120_000;

/** Why a simulator can't be shown, for the panel's own words. */
export class ViewerError extends Error {}

/**
 * The folder of the Xcode that the person chose, when it has simulators. The command line tools
 * alone have none, and `xcrun` would then open a system window that offers to install something.
 */
export async function xcodeFolder(): Promise<string | undefined> {
  if (process.platform !== "darwin") return undefined;
  const printed = await runPhoneTool("/usr/bin/xcode-select", ["-p"], { timeoutMs: 5_000 }).catch(
    () => undefined,
  );
  const folder = printed?.toString("utf8").trim();
  return folder && path.isAbsolute(folder) && existsSync(path.join(folder, "usr/bin/simctl"))
    ? folder
    : undefined;
}

export const simctl = (xcode: string): string => path.join(xcode, "usr/bin/simctl");

function viewerSource(): string {
  const places = [
    // Undefined outside Electron.
    ...(process.resourcesPath ? [path.join(process.resourcesPath, "phone-screen", SOURCE)] : []),
    // From dist/electron/electron/phone and from src/electron/phone.
    path.resolve(__dirname, "../../../../resources/phone-screen", SOURCE),
    path.resolve(__dirname, "../../../resources/phone-screen", SOURCE),
  ];
  const found = places.find((place) => existsSync(place));
  if (!found) throw new ViewerError("The simulator viewer is missing from this copy of CoWork OS.");
  return found;
}

let building: Promise<string> | undefined;

/**
 * The program that shows a simulator, built with the person's Xcode when its source or that Xcode
 * changed. A finished build takes the old one's place at once, so a view that is open keeps its own.
 */
export function simulatorViewer(
  xcode: string,
  folder = path.join(getUserDataDir(), "phone-screen"),
): Promise<string> {
  building ??= build(xcode, folder).finally(() => {
    building = undefined;
  });
  return building;
}

async function build(xcode: string, folder: string): Promise<string> {
  const source = viewerSource();
  const program = path.join(folder, "ios-simulator-bridge");
  const stampFile = `${program}.sha256`;
  const stamp = createHash("sha256")
    .update(await readFile(source))
    .update([xcode, process.arch, ...FLAGS].join("\n"))
    .digest("hex");
  const built = await readFile(stampFile, "utf8").catch(() => "");
  if (built.trim() === stamp && existsSync(program)) return program;
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const fresh = `${program}.${randomUUID()}`;
  try {
    await runPhoneTool("/usr/bin/xcrun", ["clang", ...FLAGS, source, "-o", fresh], {
      timeoutMs: BUILD_TIMEOUT_MS,
    });
    await chmod(fresh, 0o700);
    await rm(stampFile, { force: true });
    await rename(fresh, program);
    await writeFile(stampFile, stamp, { mode: 0o600 });
  } catch (error) {
    await rm(fresh, { force: true }).catch(() => {});
    const output = error instanceof PhoneToolError ? error.output : "";
    throw new ViewerError(
      /license/i.test(output)
        ? "Xcode's license has not been accepted yet. Open Xcode once, then try again."
        : `The simulator viewer could not be built. ${output.split("\n")[0]}`.trim(),
    );
  }
  return program;
}
