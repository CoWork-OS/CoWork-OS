/**
 * With Full access OpenCode writes a file first and reports it afterwards, when it is too late to
 * keep a copy for Undo. So CoWork makes it ask before it changes a file. CoWork's rules answer,
 * as they do for Codex and Claude Code, and usually without a card.
 *
 * Only the agents a person talks to ask. A helper of OpenCode would wait for its answer forever,
 * because OpenCode does not pass that question on. What the person forbids stays forbidden.
 *
 * Seen with OpenCode 1.18.20 and a scripted model. OpenCode 2 has other settings and is left as it
 * is, and so is everything when the settings can't be read: the turn runs, without Undo for them.
 */
import type { ClaudeLauncher } from "../claude-code/locate";
import { asker, askFirstVersionProblem, askJson, majorOf } from "./ask-first";
import { isRecord, text } from "./rpc";

type Settings = Record<string, unknown>;

const part = (settings: unknown, key: string): Settings =>
  isRecord(settings) && isRecord(settings[key]) ? settings[key] : {};

/**
 * The rules for changing files, where every "allow" is a question. The last one that matches
 * counts, so a rule that comes again moves to the end. Undefined when nothing is allowed.
 */
export function fileRulesThatAsk(layers: readonly unknown[]): Record<string, string> | undefined {
  const rules = new Map([["*", "allow"]]);
  for (const layer of layers) {
    for (const [tool, value] of Object.entries(
      isRecord(layer) ? layer : layer ? { "*": layer } : {},
    )) {
      if (tool !== "edit" && tool !== "*") continue;
      for (const [pattern, action] of Object.entries(isRecord(value) ? value : { "*": value })) {
        rules.delete(pattern);
        rules.set(pattern, text(action));
      }
    }
  }
  if (![...rules.values()].includes("allow")) return undefined;
  return Object.fromEntries(
    [...rules].map(([pattern, action]) => [pattern, action === "allow" ? "ask" : action]),
  );
}

/** What CoWork adds to OpenCode's settings, from how OpenCode itself reads them. */
export function settingsThatAskBeforeFiles(settings: Settings): Settings {
  const added: Record<string, Settings> = {};
  const agents = part(settings, "agent");
  const names = Object.keys(agents).filter((name) => part(agents, name).mode === "primary");
  for (const name of new Set(["build", ...names])) {
    const agent = part(agents, name);
    if (name === "plan" || (agent.mode !== undefined && agent.mode !== "primary")) continue;
    let edit = fileRulesThatAsk([settings.permission, agent.permission]);
    const own = part(agent.permission, "edit");
    if (edit && Object.keys(own).length > 0) {
      // Added to a list that is there, a rule would come last and win over what it forbids.
      edit = Object.fromEntries(Object.entries(edit).filter(([pattern]) => pattern in own));
    }
    if (!edit || Object.keys(edit).length === 0) continue;
    const change = { permission: { edit } };
    // The older key for the same agent wins over the newer one.
    const key = name in part(settings, "mode") ? "mode" : "agent";
    added[key] = { ...added[key], [name]: change };
  }
  return added;
}

function merged(first: unknown, second: unknown): unknown {
  if (!isRecord(first) || !isRecord(second)) return second;
  return Object.fromEntries(
    [...new Set([...Object.keys(first), ...Object.keys(second)])].map((key) => [
      key,
      key in second ? merged(first[key], second[key]) : first[key],
    ]),
  );
}

/** The environment that makes OpenCode ask before it changes a file, or `env` as it was. */
export async function askBeforeFiles(
  launcher: ClaudeLauncher,
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<NodeJS.ProcessEnv> {
  try {
    const ask = asker(launcher, cwd, env);
    // First of all: "debug config" starts the person's shared server in OpenCode 2.
    const version = /\d+\.\d+\.\d+[\w.+-]*/.exec((await ask(["--version"])) ?? "")?.[0];
    if (majorOf(version) !== 1 || askFirstVersionProblem(version)) return env;
    const given: unknown = JSON.parse(env.OPENCODE_CONFIG_CONTENT || "{}");
    const settings = await askJson(ask, ["debug", "config"]);
    if (!isRecord(given) || !isRecord(settings)) return env;
    const added = settingsThatAskBeforeFiles(settings);
    return { ...env, OPENCODE_CONFIG_CONTENT: JSON.stringify(merged(given, added)) };
  } catch {
    // Comments in the variable, or a program that doesn't start: the start itself says so.
    return env;
  }
}
