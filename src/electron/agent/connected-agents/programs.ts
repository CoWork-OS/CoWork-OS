/**
 * The agent programs CoWork can start, and how. Only this table decides what runs: a window asks
 * for a program by its id, never by a command. CoWork doesn't download or update any of them.
 */
import * as os from "node:os";
import * as path from "node:path";
import { allowsAgentVariables, type ConnectedAgentProgram } from "../../../shared/connected-agents";
import { buildClaudeEnvironment } from "../claude-code/environment";
import {
  knownWorkspaceRoots,
  locateProgram,
  type ClaudeLauncher,
  type LocateOptions,
} from "../claude-code/locate";

interface ProgramDefinition {
  /** The name of the installed command. */
  command: string;
  /** Starts it as an Agent Client Protocol server on its standard input and output. */
  args: readonly string[];
  /** Where its own installer puts it, below the home folder. */
  dirs?: readonly string[];
  /** Commands for the person's terminal, by the id of the sign-in method they belong to. */
  signInCommands?: Record<string, string>;
}

export const PROGRAMS: Record<ConnectedAgentProgram, ProgramDefinition> = {
  // Only the standalone adapter serves ACP. A plain Codex command is a separate
  // delegation route and must never be treated as this executable.
  "codex-acp": { command: "codex-acp", args: [] },
  agy: { command: "agy", args: ["acp"] },
  // No trust or experimental flags. Honor the installed release and administrator policy.
  muse: { command: "muse", args: ["acp"] },
  opencode: {
    command: "opencode",
    args: ["acp"],
    dirs: [".opencode/bin"],
    // Its own method only tells the person to run this.
    signInCommands: { "opencode-login": "opencode auth login" },
  },
  hermes: {
    command: "hermes",
    args: ["acp"],
    dirs: [".hermes/hermes-agent/venv/bin"],
  },
  droid: { command: "droid", args: ["exec", "--output-format", "acp"] },
};

/** Folders of package managers that a desktop app's PATH leaves out. */
const USUAL_DIRS = [".npm-global/bin", ".volta/bin", ".bun/bin"];

/** The installed program, never one from a workspace: a repository could have planted it. */
export async function locateAgent(
  program: ConnectedAgentProgram,
  options: LocateOptions = {},
): Promise<ClaudeLauncher | null> {
  const homedir = options.homedir ?? os.homedir();
  const { command, dirs = [] } = PROGRAMS[program];
  return locateProgram(command, {
    ...options,
    homedir,
    excludedRoots: [...(options.excludedRoots ?? []), ...(await knownWorkspaceRoots())],
    extraDirs:
      process.platform === "win32"
        ? []
        : [...dirs, ...USUAL_DIRS].map((d) => path.join(homedir, d)),
  });
}

/** The person's own environment without CoWork's variables, plus those saved for this agent. */
export function buildAgentEnvironment(
  source: NodeJS.ProcessEnv,
  launcher: Pick<ClaudeLauncher, "binDir">,
  agent: { program: ConnectedAgentProgram; variables: Readonly<Record<string, string>> },
  homedir = os.homedir(),
): NodeJS.ProcessEnv {
  const env = buildClaudeEnvironment(source, { binDir: launcher.binDir });
  if (process.platform !== "win32") {
    // Many are scripts that need `node`, which may sit in another folder than the script.
    const usual = [path.join(homedir, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
    const dirs = String(env.PATH || "").split(path.delimiter);
    env.PATH = [...dirs, ...usual.filter((dir) => !dirs.includes(dir))]
      .filter(Boolean)
      .join(path.delimiter);
  }
  if (agent.program === "codex-acp") {
    // The adapter bundles Codex. Its optional CODEX_PATH override would select
    // another executable outside CoWork's curated program lookup.
    for (const key of Object.keys(env)) if (key.toUpperCase() === "CODEX_PATH") delete env[key];
  }
  return allowsAgentVariables(agent.program) ? { ...env, ...agent.variables } : env;
}
