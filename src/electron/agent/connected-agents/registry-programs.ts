/**
 * Finds the installed program of a registry entry. One that comes from a package must really
 * belong to that package, so another program of the same name is never started for it.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { z } from "zod";
import { isPathInside } from "../../utils/path-containment";
import {
  isExcluded,
  isExecutableFile,
  locateProgram,
  programSearch,
  realpathOr,
  type ClaudeLauncher,
  type LocateOptions,
} from "../claude-code/locate";
import type { RegistryLaunch } from "./registry";

/** The computer's own tools are never an agent, whatever an entry says. */
const SYSTEM_FOLDERS = ["/bin", "/sbin", "/usr/bin", "/usr/sbin", "/System", "C:\\Windows"];

const isWindows = (options: LocateOptions) => (options.platform ?? process.platform) === "win32";

/** The folder of the package a file belongs to: npm, Homebrew, Bun, `uv tool` and pipx. */
export function packageFolderOf(file: string, name: string): string | null {
  const parts = file.split(/[\\/]/);
  const wanted = name.split("/");
  for (let at = parts.length - wanted.length - 1; at > 0; at -= 1) {
    const holder = parts[at - 1];
    const holds =
      holder === "node_modules" ||
      (holder === "tools" && parts[at - 2] === "uv") ||
      (holder === "venvs" && parts[at - 2] === "pipx");
    if (!holds || !wanted.every((part, index) => parts[at + index] === part)) continue;
    // A dependency of another package is not what the person installed.
    if (parts.slice(0, at - 1).includes("node_modules")) return null;
    return parts.slice(0, at + wanted.length).join(path.sep);
  }
  return null;
}

/** npm's own rule for `npx <package>`: its only command, or the one named like the package. */
function chooseCommand(commands: Map<string, string>, name: string): string | null {
  const own = name.split("/").pop()!;
  if (commands.has(own)) return own;
  return new Set(commands.values()).size === 1 ? [...commands.keys()][0] : null;
}

/** The links of each folder, read once for a whole search. */
export type LinkCache = Map<string, Promise<Array<readonly [string, string]>>>;

async function readLinks(dir: string): Promise<Array<readonly [string, string]>> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  return Promise.all(
    entries
      .filter((entry) => entry.isSymbolicLink())
      .map(async (entry) => {
        const target = await fs.realpath(path.join(dir, entry.name)).catch(() => "");
        return [entry.name, target] as const;
      }),
  );
}

async function linkedCommands(
  dir: string,
  name: string,
  cache: LinkCache,
): Promise<Map<string, string>> {
  const links = cache.get(dir) ?? readLinks(dir);
  cache.set(dir, links);
  return new Map((await links).filter(([, target]) => target && packageFolderOf(target, name)));
}

const manifest = z.object({ bin: z.union([z.string(), z.record(z.string(), z.string())]) });

/** On Windows npm writes small scripts instead of links, beside its `node_modules`. */
async function shimCommands(dir: string, name: string): Promise<Map<string, string>> {
  try {
    const file = path.join(dir, "node_modules", ...name.split("/"), "package.json");
    const { bin } = manifest.parse(JSON.parse(await fs.readFile(file, "utf8")));
    return new Map(typeof bin === "string" ? [[name.split("/").pop()!, bin]] : Object.entries(bin));
  } catch {
    return new Map();
  }
}

/** The command an installed package offers. `command` is the one to take when it is known. */
export async function findPackageProgram(
  name: string,
  command: string | undefined,
  options: LocateOptions = {},
  cache: LinkCache = new Map(),
): Promise<string | null> {
  for (const dir of new Set(programSearch(options).dirs)) {
    const commands = isWindows(options)
      ? await shimCommands(dir, name)
      : await linkedCommands(dir, name, cache);
    if (commands.size === 0) continue;
    if (command === undefined) return chooseCommand(commands, name);
    return commands.has(command) ? command : null;
  }
  return null;
}

/** Looked for again at every start, under the same rules. */
export async function locateLaunch(
  launch: Pick<RegistryLaunch, "package" | "command">,
  options: LocateOptions = {},
): Promise<ClaudeLauncher | null> {
  if (!launch.package) {
    const found = locateProgram(launch.command, options);
    const files = found ? [found.command, realpathOr(found.command)] : [];
    const system = files.some((file) => SYSTEM_FOLDERS.some((dir) => isPathInside(dir, file)));
    return system ? null : found;
  }
  const { dirs, roots } = programSearch(options);
  for (const dir of new Set(dirs)) {
    if (isWindows(options)) {
      // This folder first; the others only for the `node` its script needs.
      const found = locateProgram(launch.command, {
        ...options,
        env: { PATH: [dir, ...dirs].join(";") },
      });
      const folder = path.join(realpathOr(dir), "node_modules", ...launch.package.split("/"));
      const script = found?.binDir === dir ? (found.prefixArgs[0] ?? found.command) : "";
      if (found && script && isPathInside(folder, realpathOr(script))) return found;
      continue;
    }
    const file = path.join(dir, launch.command);
    if (!isExecutableFile(file, options.platform ?? process.platform)) continue;
    if (isExcluded(file, roots) || !packageFolderOf(realpathOr(file), launch.package)) continue;
    return { command: file, prefixArgs: [], binDir: dir };
  }
  return null;
}
