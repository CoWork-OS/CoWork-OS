/**
 * Starts OpenCode so that it asks before every command, change, web page and server tool, for a
 * session in Ask for approval (docs/connected-agents.md).
 *
 * A setting that only adds "ask" isn't enough: OpenCode takes the last rule that matches, and the
 * rules of one of its agents come after the general ones. An agent called "build" with "allow" in
 * the person's settings would win, and so would its older `mode` key. So CoWork gives it an agent
 * under a name nobody can have written a rule for, and makes the conversation use that one.
 *
 * Tried with OpenCode 1.18.20 and a scripted model: write, edit, delete, shell, web page and
 * server tool each asked once, against settings of the person and of the project that allow
 * everything, a default agent of their own, a disabled "build", and a plugin that answers "allow".
 * OpenCode 2 has other settings: ask-first-v2.ts.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ClaudeLauncher } from "../claude-code/locate";
import { runClaudeOnce } from "../claude-code/process";
import { problemWithSettingsV2, readRulesV2, settingsV2 } from "./ask-first-v2";
import { connectedAgentErrors } from "./errors";
import { isRecord, text } from "./rpc";
import type { AgentToolCall } from "./tool-calls";

const PREFIX = "cowork-ask-";
/** Where OpenCode loads tools from. It runs them without asking. */
const TOOL_FOLDERS = ["tool", "tools"];

const SETTINGS_TIMEOUT_MS = 15_000;
const DESCRIPTION = "Asks CoWork OS before every change.";

/** What no rule of the person changes. The last rule that matches counts, so these come last. */
const RULES = {
  // Another agent of OpenCode has rules of its own.
  task: "deny",
  "plan_*": "deny",
  // Its own list of steps, which CoWork shows as the plan.
  todowrite: "allow",
  todoread: "allow",
} as const;

export interface AskFirstStart {
  /** The name of the agent in OpenCode that the conversation must use. */
  profile: string;
  env: NodeJS.ProcessEnv;
  /** The version these settings are for. */
  version: string;
}

async function ownToolFolder(env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const home = env.HOME || env.USERPROFILE || "";
  const roots = [
    env.XDG_CONFIG_HOME
      ? path.join(env.XDG_CONFIG_HOME, "opencode")
      : home && path.join(home, ".config", "opencode"),
    home && path.join(home, ".opencode"),
    env.OPENCODE_CONFIG_DIR ?? "",
  ].filter(Boolean);
  for (const folder of roots.flatMap((root) => TOOL_FOLDERS.map((name) => path.join(root, name)))) {
    const names = await fs.readdir(folder).catch((error: NodeJS.ErrnoException) => {
      // Only a folder that isn't there is known to hold nothing.
      return error.code === "ENOENT" || error.code === "ENOTDIR" ? [] : ["unreadable.js"];
    });
    if (names.some((name) => /\.(?:js|ts)$/.test(name))) return folder;
  }
  return undefined;
}

type Rules = Record<string, string | Record<string, string>>;

/**
 * The person's own rules, general ones first, with every "allow" turned into "ask". So what they
 * forbid OpenCode stays forbidden, and an exception to that asks. The order of the keys counts,
 * so a rule that comes again moves to the end.
 */
export function rulesThatAsk(layers: readonly unknown[]): Rules {
  const rules = new Map<string, Map<string, string>>([["*", new Map([["*", "ask"]])]]);
  for (const layer of layers) {
    const entries = isRecord(layer) ? Object.entries(layer) : layer ? [["*", layer] as const] : [];
    for (const [tool, value] of entries) {
      const patterns = rules.get(tool) ?? new Map<string, string>();
      for (const [pattern, action] of isRecord(value) ? Object.entries(value) : [["*", value]]) {
        patterns.delete(String(pattern));
        patterns.set(String(pattern), action === "deny" ? "deny" : "ask");
      }
      rules.delete(tool);
      rules.set(tool, patterns);
    }
  }
  return Object.fromEntries(
    [...rules].map(([tool, patterns]) => [
      tool,
      patterns.size === 1 && patterns.has("*") ? patterns.get("*")! : Object.fromEntries(patterns),
    ]),
  );
}

/** The second ones last, also when the first name them too. */
const endingWith = (first: Rules, last: Rules): Rules => ({
  ...Object.fromEntries(Object.entries(first).filter(([tool]) => !(tool in last))),
  ...last,
});

type Ask = (args: string[]) => Promise<string | undefined>;

/** Runs OpenCode for one answer. Nothing when it failed. */
export const asker =
  (launcher: ClaudeLauncher, cwd: string, env: NodeJS.ProcessEnv): Ask =>
  async (args) => {
    const { code, stdout } = await runClaudeOnce(launcher, args, {
      cwd,
      env,
      timeoutMs: SETTINGS_TIMEOUT_MS,
      maxBytes: 8 * 1024 * 1024,
    });
    return code === 0 ? stdout : undefined;
  };

/** OpenCode's settings as it reads them itself: comments, older keys and all their files. */
export async function askJson(ask: Ask, args: string[]): Promise<unknown> {
  try {
    return JSON.parse((await ask(args)) ?? "");
  } catch {
    // Its text can hold keys, so it is not repeated anywhere.
    return undefined;
  }
}

const unreadableSettings = (name: string) =>
  connectedAgentErrors.cannotAskFirst(
    name,
    "CoWork OS could not read which actions its settings forbid. Check that OpenCode starts in a terminal, or choose Full access.",
  );

async function readRules(name: string, ask: Ask): Promise<Rules> {
  const settings = await askJson(ask, ["debug", "config"]);
  if (!isRecord(settings)) throw unreadableSettings(name);
  const own = text(settings.default_agent) || "build";
  const ofAgent = (agents: unknown) => {
    const agent = isRecord(agents) ? agents[own] : undefined;
    return isRecord(agent) ? agent.permission : undefined;
  };
  return rulesThatAsk([settings.permission, ofAgent(settings.mode), ofAgent(settings.agent)]);
}

/** `env` is what the program would get otherwise; the result replaces it. */
export async function askFirstStart(
  name: string,
  launcher: ClaudeLauncher,
  cwd: string,
  env: NodeJS.ProcessEnv,
  /** Name of the server CoWork adds to the conversation. */
  server?: string,
): Promise<AskFirstStart> {
  // First of all, because the same words can do something else in another version: "debug config"
  // starts the person's shared server in OpenCode 2.
  const printed = await asker(launcher, cwd, env)(["--version"]);
  const version = /\d+\.\d+\.\d+[\w.+-]*/.exec(printed ?? "")?.[0];
  if (!version) {
    throw connectedAgentErrors.cannotAskFirst(
      name,
      "CoWork OS could not read its version. Check that OpenCode starts in a terminal, or choose Full access.",
    );
  }
  const problem = askFirstVersionProblem(version);
  if (problem) throw connectedAgentErrors.cannotAskFirst(name, problem);
  const second = majorOf(version) === 2;
  // OpenCode 2 no longer loads these.
  const tools = second ? undefined : await ownToolFolder(env);
  if (tools) {
    throw connectedAgentErrors.cannotAskFirst(
      name,
      `it runs the tools in ${tools} without asking. Move them away, or choose Full access.`,
    );
  }
  let given: unknown = {};
  try {
    given = JSON.parse(env.OPENCODE_CONFIG_CONTENT || "{}");
  } catch {
    // OpenCode reads comments there, which CoWork can't add to safely.
  }
  if (!isRecord(given) || (env.OPENCODE_CONFIG_CONTENT && Object.keys(given).length === 0)) {
    throw connectedAgentErrors.cannotAskFirst(
      name,
      "CoWork OS can't read its variable OPENCODE_CONFIG_CONTENT. Write it as plain JSON, or remove it.",
    );
  }
  // A project could bring tools and plugins, which are code that runs without asking.
  const alone = {
    ...env,
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
    ...(second ? { OPENCODE_CONFIG_PROJECT_DISABLE: "1" } : { OPENCODE_PURE: "1" }),
  };
  const ask = asker(launcher, cwd, alone);
  const profile = `${PREFIX}${crypto.randomBytes(8).toString("hex")}`;
  // Without the project's settings OpenCode doesn't read its instructions either.
  const instructions = [];
  for (const file of ["AGENTS.md", "CLAUDE.md"].map((entry) => path.join(cwd, entry))) {
    if (
      await fs.stat(file).then(
        (stat) => stat.isFile(),
        () => false,
      )
    ) {
      instructions.push(file);
      break;
    }
  }
  const common = {
    ...given,
    default_agent: profile,
    instructions: [
      ...(Array.isArray(given.instructions) ? given.instructions : []),
      ...instructions,
    ],
  };
  const start = (config: Record<string, unknown>): AskFirstStart => ({
    profile,
    version,
    env: { ...alone, OPENCODE_CONFIG_CONTENT: JSON.stringify(config) },
  });
  if (!second) {
    const permission = endingWith(await readRules(name, ask), RULES);
    return start({
      ...common,
      agent: {
        ...(isRecord(given.agent) ? given.agent : {}),
        [profile]: { mode: "primary", description: DESCRIPTION, permission },
      },
    });
  }
  // "--standalone" is a server of its own that ends with the command.
  const permissions = readRulesV2(
    await askJson(ask, ["debug", "config", "--standalone"]),
    await askJson(ask, ["debug", "agents", "--standalone"]),
    server,
  );
  if (!permissions) throw unreadableSettings(name);
  const result = start({ ...common, ...settingsV2(given, profile, DESCRIPTION, permissions) });
  const refused = problemWithSettingsV2(
    await askJson(asker(launcher, cwd, result.env), ["debug", "config", "--standalone"]),
    profile,
    permissions,
  );
  if (refused) throw connectedAgentErrors.cannotAskFirst(name, refused);
  return result;
}

export const majorOf = (version: string | undefined): number =>
  Number(/^v?(\d+)\./.exec(version ?? "")?.[1]);

/** Another version may read these settings differently, and then would not ask. */
export function askFirstVersionProblem(
  version: string | undefined,
  /** The version the settings were made for. */
  settingsFor = version,
): string | undefined {
  const major = majorOf(version);
  const minor = Number(/^v?\d+\.(\d+)\./.exec(version ?? "")?.[1]);
  const known = (major === 1 && minor >= 18) || (major === 2 && minor >= 7);
  if (known && major === majorOf(settingsFor)) return undefined;
  return `CoWork OS knows how to make it ask in version 1.18 and later 1.x versions, and in version 2.7 and later 2.x versions, not in ${version || "one without a number"}. Update ${major > 2 ? "CoWork OS" : "it"}, or choose Full access.`;
}

export interface SessionMode {
  id: string;
  current: string;
  values: string[];
}

/** Which of its agents OpenCode uses in the conversation. */
export function readSessionMode(result: unknown): SessionMode | undefined {
  const options =
    isRecord(result) && Array.isArray(result.configOptions) ? result.configOptions : [];
  const mode = options.filter(isRecord).find((option) => option.category === "mode");
  if (!mode) return undefined;
  const values = (Array.isArray(mode.options) ? mode.options : [])
    .filter(isRecord)
    .map((option) => text(option.value))
    .filter(Boolean);
  return { id: text(mode.id), current: text(mode.currentValue), values };
}

/** The conversation was last used in Ask for approval, by a program that has ended. */
export const isAskFirstProfile = (mode: SessionMode): boolean => mode.current.startsWith(PREFIX);

/**
 * OpenCode takes a message that begins with "/" as one of the person's own commands. Such a
 * command can name another agent or run a shell command, both without asking.
 */
export const asPlainMessage = (prompt: string): string =>
  prompt.trimStart().startsWith("/") ? `The user's message is:\n\n${prompt}` : prompt;

/** Its own list of steps, and its answer to a tool that isn't there. */
const HARMLESS = new Set(["todowrite", "todoread", "invalid"]);

/**
 * Notices an action that was done although nobody said yes to it. That is too late to prevent it,
 * so the turn ends and the person is told.
 */
export class AskFirstWatch {
  private readonly allowed = new Set<string>();
  private readonly harmless = new Set<string>();

  constructor(private readonly profile: string) {}

  answered(id: string, allowed: boolean): void {
    if (allowed && id) this.allowed.add(id);
    else this.allowed.delete(id);
  }

  /** What was wrong with this update, or nothing. `call` is all that is known about the action. */
  problem(update: Record<string, unknown>, call: AgentToolCall | undefined): string | undefined {
    if (update.sessionUpdate === "current_mode_update") {
      return text(update.currentModeId) === this.profile ? undefined : "changed what it asks about";
    }
    if (update.sessionUpdate === "config_option_update") {
      const mode = readSessionMode(update);
      return !mode || mode.current === this.profile ? undefined : "changed what it asks about";
    }
    if (!call || !["tool_call", "tool_call_update"].includes(text(update.sessionUpdate))) {
      return undefined;
    }
    if (HARMLESS.has(call.title)) this.harmless.add(call.id);
    if (call.status !== "completed" || this.allowed.has(call.id)) return undefined;
    if (["read", "search"].includes(call.kind) && call.changes.length === 0) return undefined;
    const plain = !call.command && !call.url && call.changes.length === 0;
    if (plain && ["other", "think"].includes(call.kind) && this.harmless.has(call.id)) {
      return undefined;
    }
    const what = call.command
      ? `ran ${call.command.slice(0, 200)}`
      : call.paths[0]
        ? `changed ${call.paths[0]}`
        : `used ${call.title.slice(0, 200) || "a tool"}`;
    return `${what} without asking`;
  }
}
