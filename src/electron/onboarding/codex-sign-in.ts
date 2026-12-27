/**
 * Whether the person's own Codex says it is signed in, for the first screen. CoWork asks the
 * installed program and keeps one word of the answer. It never reads Codex's credentials and
 * can't use that sign-in: CoWork has its own Sign in with ChatGPT.
 */
import * as os from "node:os";
import * as path from "node:path";
import type { CodexSignIn } from "../../shared/onboarding";
import { buildClaudeEnvironment } from "../agent/claude-code/environment";
import { knownWorkspaceRoots, locateProgram } from "../agent/claude-code/locate";
import { runClaudeOnce } from "../agent/claude-code/process";

const TIMEOUT_MS = 10_000;

export function parseCodexSignIn(output: string): CodexSignIn {
  if (/^Logged in using ChatGPT\s*$/m.test(output)) return "chatgpt";
  if (/^Logged in using /m.test(output)) return "other";
  return "none";
}

/**
 * Where npm and other installers put programs. An app opened from the Dock or a launcher doesn't
 * get the PATH of the person's terminal.
 */
export function programDirs(home: string): string[] {
  return process.platform === "win32"
    ? []
    : [".npm-global/bin", ".volta/bin", ".bun/bin"].map((dir) => path.join(home, dir));
}

export async function checkCodexSignIn(
  options: { env?: NodeJS.ProcessEnv; homedir?: string } = {},
): Promise<CodexSignIn> {
  const source = options.env ?? process.env;
  const home = options.homedir ?? os.homedir();
  const launcher = locateProgram("codex", {
    env: source,
    homedir: home,
    excludedRoots: await knownWorkspaceRoots(),
    extraDirs: programDirs(home),
  });
  if (!launcher) return "none";
  const env = buildClaudeEnvironment(source, { binDir: launcher.binDir });
  if (process.platform !== "win32") {
    // Installed with npm, it is a script that needs `node`, which may sit in another folder.
    const usual = [path.join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
    env.PATH = [env.PATH, ...usual].filter(Boolean).join(path.delimiter);
  }
  const result = await runClaudeOnce(launcher, ["login", "status"], {
    // Not from a workspace: nothing in one may influence this check.
    cwd: os.homedir(),
    env,
    timeoutMs: TIMEOUT_MS,
    includeStderr: true,
  });
  return result.code === 0 ? parseCodexSignIn(result.stdout) : "none";
}
