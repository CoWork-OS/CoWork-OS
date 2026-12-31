/**
 * The part of Ask for approval that is particular to OpenCode 2 (see ask-first.ts).
 *
 * Its rules are a list, and the last one that matches counts. A rule that asks isn't enough here:
 * an approval saved in an earlier conversation, or a plugin, can answer it without a word. Its
 * policies switch both off. And a few of its tools never look at the rules, so CoWork first
 * forbids everything and then lists what is known to ask. A tool nobody may use isn't offered.
 *
 * Tried with OpenCode 2.7.0 and a scripted model: commands, new, changed and deleted files, web
 * searches and server tools each asked, against settings that allow everything, saved approvals
 * and a plugin that answers "allow".
 */
import { isRecord, text } from "./rpc";

export interface Rule {
  action: string;
  resource: string;
  effect: string;
}

/** The actions that were seen to ask each time. Servers come on top, each with its own name. */
const ASKING = [
  "read",
  "glob",
  "grep",
  "edit",
  "shell",
  "webfetch",
  "websearch",
  "skill",
  "external_directory",
];

/**
 * What no rule of the person changes. Some of these never ask, another agent has rules of its
 * own, and a script ("execute") or the browser asks once and then does many things.
 */
const OFF = ["opencode_*", "automation_*", "machine_*", "browser*", "execute", "subagent"];

const POLICIES = ["experimental.tool.auto", "experimental.permission.save", "plugin.use"];

const rule = (action: string, effect: string, resource = "*"): Rule => ({
  action,
  resource,
  effect,
});

/** OpenCode's own way to name the tools of a server. */
const toolsOf = (server: string): string => `${server.replace(/[^a-zA-Z0-9_-]/g, "_")}_*`;

/** `*` and `?` as OpenCode reads them. Without a regular expression, as the person writes these. */
export function covers(pattern: string, action: string): boolean {
  // Where the action may stand after each part of the pattern.
  let ends = new Set([0]);
  for (const sign of pattern) {
    if (sign === "*") {
      const first = Math.min(...ends);
      ends = new Set(Array.from({ length: action.length - first + 1 }, (_, i) => first + i));
    } else {
      ends = new Set(
        [...ends]
          .filter((at) => at < action.length && (sign === "?" || action[at] === sign))
          .map((at) => at + 1),
      );
    }
    if (ends.size === 0) return false;
  }
  return ends.has(action.length);
}

/**
 * The person's own rules in their order. What they forbid stays forbidden. What they allow asks,
 * and only for actions that do ask, so "allow everything" doesn't bring back the others.
 */
export function rulesThatAskV2(own: readonly Rule[], servers: readonly string[]): Rule[] {
  const asking = [...ASKING, ...new Set(servers.map(toolsOf))];
  const rules = own.flatMap(({ action, resource, effect }) => {
    if (effect === "deny") return [rule(action, "deny", resource)];
    const wider = asking.filter((known) => covers(action, known));
    if (wider.length > 0) return wider.map((known) => rule(known, "ask", resource));
    return asking.some((known) => covers(known, action)) ? [rule(action, "ask", resource)] : [];
  });
  return [
    rule("*", "deny"),
    ...asking.map((action) => rule(action, "ask")),
    ...rules,
    ...OFF.map((action) => rule(action, "deny")),
  ];
}

const list = (value: unknown): Array<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter(isRecord) : [];

const readRulesOf = (value: unknown): Rule[] =>
  list(value).map((entry) => rule(text(entry.action), text(entry.effect), text(entry.resource)));

/** The settings of each file in `opencode debug config`, or nothing when it is something else. */
function documentsOf(config: unknown): Array<Record<string, unknown>> | undefined {
  if (!Array.isArray(config)) return undefined;
  return list(config).flatMap((entry) =>
    entry.type === "document" && isRecord(entry.info) ? [entry.info] : [],
  );
}

/**
 * The rules for CoWork's agent, from `opencode debug config` and `opencode debug agents`. The
 * second also knows the agents in files of their own.
 */
export function readRulesV2(
  config: unknown,
  agents: unknown,
  server: string | undefined,
): Rule[] | undefined {
  const documents = documentsOf(config);
  if (!documents || !Array.isArray(agents)) return undefined;
  const chosen = documents.map((info) => text(info.default_agent)).filter(Boolean);
  const own = list(agents).find((agent) => text(agent.id) === (chosen.at(-1) ?? "build"));
  const servers = documents.flatMap(({ mcp }) =>
    isRecord(mcp) && isRecord(mcp.servers) ? Object.keys(mcp.servers) : [],
  );
  return rulesThatAskV2(
    // Without that agent the general rules still count.
    own ? readRulesOf(own.permissions) : documents.flatMap((info) => readRulesOf(info.permissions)),
    server ? [...servers, server] : servers,
  );
}

/** What CoWork adds to the settings in OPENCODE_CONFIG_CONTENT. */
export const settingsV2 = (
  given: Record<string, unknown>,
  profile: string,
  description: string,
  permissions: readonly Rule[],
): Record<string, unknown> => ({
  agents: {
    ...(isRecord(given.agents) ? given.agents : {}),
    [profile]: { mode: "primary", description, permissions },
  },
  policies: [
    ...(Array.isArray(given.policies) ? given.policies : []),
    ...POLICIES.map((action) => rule(action, "deny")),
  ],
});

/**
 * What keeps OpenCode from asking although it was given these settings. It leaves out what it
 * doesn't know without a word, and policies of the person's own files win over the ones here.
 */
export function problemWithSettingsV2(
  config: unknown,
  profile: string,
  permissions: readonly Rule[],
): string | undefined {
  const documents = documentsOf(config) ?? [];
  const agentOf = (info: Record<string, unknown>) =>
    isRecord(info.agents) && isRecord(info.agents[profile]) ? info.agents[profile] : undefined;
  const ours = documents.find(agentOf);
  const same = (one: readonly Rule[], other: readonly Rule[]) =>
    JSON.stringify(one) === JSON.stringify(other);
  if (
    !ours ||
    !same(readRulesOf(agentOf(ours)?.permissions), permissions) ||
    !same(
      readRulesOf(ours.policies).slice(-POLICIES.length),
      POLICIES.map((action) => rule(action, "deny")),
    )
  ) {
    return "it did not take on the settings that make it ask. Update CoWork OS, or choose Full access.";
  }
  const lifted = documents
    .filter((info) => info !== ours)
    .flatMap((info) => readRulesOf(info.policies))
    .find(({ action, effect }) => POLICIES.includes(action) && effect !== "deny");
  return lifted
    ? `its settings have a policy that allows ${lifted.action}, which can answer in your place. Remove it, or choose Full access.`
    : undefined;
}
