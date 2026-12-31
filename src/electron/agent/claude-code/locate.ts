/**
 * Finds the Claude Code the person installed. CoWork never downloads, bundles or updates it, and
 * never uses one that sits in the workspace: a repository could have planted it.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isPathInside } from "../../utils/path-containment";
import { resolveWindowsLauncher } from "../AcpxRuntimeRunner";

export interface ClaudeLauncher {
  command: string;
  prefixArgs: string[];
  /** Folder of the installed program, added to PATH so its own launcher finds its runtime. */
  binDir: string;
}

export interface LocateOptions {
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  platform?: NodeJS.Platform;
  /** Folders a `claude` is never taken from. */
  excludedRoots?: readonly string[];
  /** Folders to look in after PATH and the usual ones. */
  extraDirs?: readonly string[];
}

let workspaceRoots: () => Promise<string[]> = async () => [];

/** Says which folders are workspaces, for checks that run outside any one task. */
export function setWorkspaceRootsSource(source: () => Promise<string[]>): void {
  workspaceRoots = source;
}

export function knownWorkspaceRoots(): Promise<string[]> {
  return workspaceRoots();
}

export function isExecutableFile(file: string, platform: NodeJS.Platform): boolean {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (platform !== "win32") fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function realpathOr(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

export function isExcluded(file: string, roots: readonly string[]): boolean {
  // Both spellings: a link in the workspace, and a link to a file in the workspace.
  const spellings = [
    path.resolve(file),
    path.join(realpathOr(path.dirname(file)), path.basename(file)),
    realpathOr(file),
  ];
  return roots.some((root) =>
    [path.resolve(root), realpathOr(root)].some((base) =>
      spellings.some((spelling) => isPathInside(base, spelling)),
    ),
  );
}

export function locateClaude(options: LocateOptions = {}): ClaudeLauncher | null {
  return locateProgram("claude", options);
}

/** Where installed programs are looked for, and which folders they are never taken from. */
export function programSearch(options: LocateOptions = {}): { dirs: string[]; roots: string[] } {
  const env = options.env ?? process.env;
  const homedir = options.homedir ?? os.homedir();
  const windows = (options.platform ?? process.platform) === "win32";
  return {
    // The home folder may itself be the workspace; excluding it would exclude every normal install.
    roots: (options.excludedRoots ?? []).filter(
      (root) => root && !isPathInside(realpathOr(root), realpathOr(homedir)),
    ),
    dirs: [
      ...String(env.PATH || env.Path || "")
        .split(windows ? ";" : path.delimiter)
        // A relative PATH entry resolves against the workspace.
        .filter((dir) => dir && path.isAbsolute(dir)),
      path.join(homedir, ".local", "bin"),
      ...(windows ? [] : ["/opt/homebrew/bin", "/usr/local/bin"]),
      ...(options.extraDirs ?? []),
    ],
  };
}

/** Finds a program the person installed, under the rules above. */
export function locateProgram(name: string, options: LocateOptions = {}): ClaudeLauncher | null {
  const platform = options.platform ?? process.platform;
  const windows = platform === "win32";
  const { dirs, roots } = programSearch(options);
  const usable = (file: string) =>
    isExecutableFile(file, platform) && !isExcluded(file, roots) ? file : null;

  for (const dir of dirs) {
    if (!windows) {
      const file = usable(path.join(dir, name));
      if (file) return { command: file, prefixArgs: [], binDir: dir };
      continue;
    }
    // One folder at a time, so a shim in an excluded folder cannot shadow a good install.
    const launcher = resolveWindowsLauncher(
      { command: name, prefixArgs: [], label: name },
      {
        findOnPath: (wanted, exts) => {
          const searched = wanted === name ? [dir] : dirs;
          for (const folder of searched) {
            for (const ext of exts) {
              const file = usable(path.join(folder, `${wanted}${ext}`));
              if (file) return file;
            }
          }
          return null;
        },
      },
    );
    if (launcher && launcher.prefixArgs.every((file) => !isExcluded(file, roots))) {
      return { command: launcher.command, prefixArgs: launcher.prefixArgs, binDir: dir };
    }
  }
  return null;
}
