/**
 * The agent programs CoWork can start, and how. Only this table decides what runs, or the launch
 * saved with an agent from the public registry (registry.ts): a window asks for a program by its
 * id, never by a command. CoWork doesn't download or update any of them.
 */
import * as os from "node:os";
import * as path from "node:path";
import { allowsAgentVariables, type ConnectedAgentProgram } from "../../../shared/connected-agents";
import { locateLaunch } from "./registry-programs";
import type { SavedAgent } from "./settings";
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
  /** It speaks Codex's own protocol there instead (codex-rpc.ts). */
  protocol?: "codex";
  /** Where its own installer puts it, below the home folder. */
  dirs?: readonly string[];
  /** Commands for the person's terminal, by the id of the sign-in method they belong to. */
  signInCommands?: Record<string, string>;
  /** Its documented sign-in, in place of any terminal method it offers and when it offers none. */
  signIn?: string;
  /**
   * The method that every new process needs, also when the person signed in before. It opens a
   * page in the browser when they didn't, so `quiet` keeps it from doing that by itself.
   */
  savedSignIn?: { method: string; description: string; quiet: Readonly<Record<string, string>> };
  /**
   * It refuses folders the person hasn't trusted in it. `args` trusts the folder it starts in, and
   * is used only for the empty folder of a check: for a project the person decides that themselves.
   */
  folderTrust?: { refusal: RegExp; args: readonly string[]; howTo: string };
}

export const PROGRAMS: Record<ConnectedAgentProgram, ProgramDefinition> = {
  codex: { command: "codex", args: ["app-server"], protocol: "codex", signIn: "codex login" },
  // The separate adapter for Codex, which brings a Codex of its own.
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
  copilot: {
    command: "copilot",
    args: ["--acp", "--stdio", "--no-auto-update"],
    signIn: "copilot login",
  },
  // Its installer also adds `agent`, a name that other programs use too.
  cursor: {
    command: "cursor-agent",
    args: ["acp"],
    signIn: "cursor-agent login",
    savedSignIn: {
      method: "cursor_login",
      description: "Opens Cursor's sign-in page in your browser.",
      quiet: { NO_OPEN_BROWSER: "1" },
    },
    folderTrust: {
      refusal: /Workspace Trust Required/i,
      args: ["--trust", "acp"],
      howTo:
        "it doesn't trust this folder yet. In a terminal, run cursor-agent in the folder, choose to trust it, then send your message again.",
    },
  },
  grok: {
    command: "grok",
    args: ["--no-auto-update", "agent", "stdio"],
    dirs: [".grok/bin"],
    signIn: "grok login",
  },
  kiro: { command: "kiro-cli", args: ["acp"], signIn: "kiro-cli login" },
  // Pi itself doesn't speak the protocol. The adapter finds and starts `pi`.
  pi: { command: "pi-acp", args: [], signIn: "pi-acp --terminal-login" },
};

type AgentProgram = Pick<SavedAgent, "program" | "launch">;

/** How an added agent starts. */
export function programOf(agent: AgentProgram): ProgramDefinition {
  if (agent.program !== "registry") return PROGRAMS[agent.program];
  // The saved list never holds one without it.
  if (!agent.launch) throw new Error("This agent can't be started. Remove it and add it again.");
  return agent.launch;
}

/** Folders of package managers that a desktop app's PATH leaves out. */
const USUAL_DIRS = [".npm-global/bin", ".volta/bin", ".bun/bin"];

/** The installed program, never one from a workspace: a repository could have planted it. */
export async function locateAgent(
  agent: ConnectedAgentProgram | AgentProgram,
  options: LocateOptions = {},
): Promise<ClaudeLauncher | null> {
  const definition = typeof agent === "string" ? PROGRAMS[agent] : programOf(agent);
  const search = await agentSearch(options, definition.dirs);
  return typeof agent === "string" || !agent.launch
    ? locateProgram(definition.command, search)
    : locateLaunch(agent.launch, search);
}

/** Where agents are looked for: also the usual package managers, never a workspace. */
export async function agentSearch(
  options: LocateOptions = {},
  dirs: readonly string[] = [],
): Promise<LocateOptions> {
  const homedir = options.homedir ?? os.homedir();
  return {
    ...options,
    homedir,
    excludedRoots: [...(options.excludedRoots ?? []), ...(await knownWorkspaceRoots())],
    extraDirs:
      process.platform === "win32"
        ? []
        : [...dirs, ...USUAL_DIRS].map((d) => path.join(homedir, d)),
  };
}

/** The person's own environment without CoWork's variables, plus those saved for this agent. */
export function buildAgentEnvironment(
  source: NodeJS.ProcessEnv,
  launcher: Pick<ClaudeLauncher, "binDir">,
  agent: AgentProgram & Pick<SavedAgent, "variables">,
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
  return allowsAgentVariables(agent.program)
    ? { ...env, ...agent.launch?.env, ...agent.variables }
    : env;
}
