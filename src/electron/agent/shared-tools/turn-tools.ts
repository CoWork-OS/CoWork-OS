/**
 * The person's connectors and skills for one turn of an agent that is a program of its own.
 *
 * Every call goes through a ToolRegistry of the session, so the workspace's policy, the person's
 * rules, the session's connector switches, spending limits, previews and approvals hold as they do
 * for CoWork's own agent. The agent gets results only: never a connector's address or sign-in.
 */
import { randomUUID } from "node:crypto";
import { connectorRulesForModel } from "../../../shared/connector-rules";
import type { Task, Workspace } from "../../../shared/types";
import { MCPClientManager } from "../../mcp/client/MCPClientManager";
import { MCPSettingsManager } from "../../mcp/settings";
import { getConfiguredMcpToolPolicy } from "../../mcp/tool-policy";
import { createLogger } from "../../utils/logger";
import { getCustomSkillLoader } from "../custom-skill-loader";
import type { AgentDaemon } from "../daemon";
import type { LLMTool } from "../llm/types";
import { ToolSearchService } from "../runtime/ToolSearchService";
import { promptDerivedToolRestrictions } from "../task-tool-restrictions";
import type { ToolRegistry } from "../tools/registry";
import {
  sharedTools,
  type SharedToolDefinition,
  type SharedToolName,
  type SharedToolResult,
} from "./definitions";

const log = createLogger("SharedAgentTools");

const MAX_FOUND_TOOLS = 8;
const MAX_FOUND_SKILLS = 12;
const MAX_SCHEMA_CHARS = 12_000;
/** Claude Code puts a long answer in a file, and then asks the person for a command to read it. */
const MAX_FOUND_CHARS = 24_000;
const MAX_BRIEF_CHARS = 200;
const MAX_RESULT_CHARS = 200_000;
/** Paying is the person's to start, not another program's. */
const NEVER_OFFERED = new Set(["x402_fetch"]);

const REFUSED =
  "This was not approved. Don't try another way to do the same thing; continue without it or explain what you need.";
const NOBODY_ANSWERED =
  "The user is away and did not answer, so this was not done. Don't try another way to do the same thing. Go on with everything that doesn't need it, and say at the end what you left out.";
const TURN_OVER = "Your turn is over. These tools work again in the next one.";
const STILL_WAITING =
  "Still waiting, for the user's answer or for the service. It goes on: make the same connector_call again, with exactly the same input, to get the result. It is not done twice.";

export type SharedToolsDaemon = Pick<
  AgentDaemon,
  | "requestApproval"
  | "evaluateToolPermission"
  | "getToolEffectAuthority"
  | "getEffectiveWorkspaceForTask"
>;

/** One turn's tools. */
export interface SharedTurnTools {
  tools: readonly SharedToolDefinition[];
  call(tool: SharedToolName, input: unknown, signal: AbortSignal): Promise<SharedToolResult>;
  /** Ends what still runs. Later calls are refused. */
  end(): void;
}

export interface SharedToolsInput {
  daemon: SharedToolsDaemon;
  getTask: () => Task;
  getWorkspace: () => Workspace;
  /** Throws when the session may not use them any more; asked before every call. */
  assertAllowed: () => void;
  /**
   * For agents that run only in Full access, where nothing would ask: a call that changes
   * something still does, unless a rule of the person's own allows it.
   */
  asksBeforeChanges?: boolean;
  /** Without an answer for this long a card counts as a no. Undefined: the usual time. */
  answerWithinMs?: () => number | undefined;
  /** A program that gives up on slow tools is told to ask again after this long. */
  answerCallWithinMs?: number;
  /** CoWork shows one card at a time in a session, so they share the turn's queue. */
  oneAtATime?: <T>(action: () => Promise<T>) => Promise<T>;
  /** Tests bring their own. */
  createRegistry?: (host: AgentDaemon, task: Task, workspace: Workspace) => Promise<ToolRegistry>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const failed = (message: string): SharedToolResult => ({ ok: false, text: message });

async function registryOf(
  host: AgentDaemon,
  task: Task,
  workspace: Workspace,
): Promise<ToolRegistry> {
  // Loaded late: the registry's own modules reach back to the runners.
  const { ToolRegistry: Registry } = await import("../tools/registry");
  const prompt = `${task.title || ""}\n${task.rawPrompt || task.prompt || ""}`;
  const registry = new Registry(workspace, host, task.id, task.agentConfig?.gatewayContext, [
    ...(task.agentConfig?.toolRestrictions ?? []),
    ...promptDerivedToolRestrictions(prompt),
  ]);
  registry.setExecutionModeSource(() => task.agentConfig?.executionMode || "execute");
  registry.setConnectorsOff(task.agentConfig?.connectorsOff);
  registry.setAsksInFullAccess(true);
  return registry;
}

/** Tools of the person's connectors that this session may use. Controlling the Mac is not one. */
function connectorTools(registry: ToolRegistry): LLMTool[] {
  const prefix = MCPSettingsManager.loadSettings().toolNamePrefix || "mcp_";
  return registry.getTools().filter((tool) => {
    const tags = tool.runtime?.capabilityTags ?? [];
    return (
      tool.name.startsWith(prefix) &&
      tags.includes("mcp") &&
      !tags.includes("system") &&
      !NEVER_OFFERED.has(tool.name.slice(prefix.length))
    );
  });
}

/** The services these tools belong to, with how many each has. */
function servicesOf(tools: readonly LLMTool[]): Array<{ service: string; tools: number }> {
  const { servers, toolNamePrefix } = MCPSettingsManager.loadSettings();
  const names = new Map((servers ?? []).map((server) => [server.id, server.name]));
  const prefix = toolNamePrefix || "mcp_";
  const counts = new Map<string, number>();
  for (const tool of tools) {
    const id = MCPClientManager.getInstance().getServerIdForTool(tool.name.slice(prefix.length));
    const name = id && names.get(id);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([service, count]) => ({ service, tools: count }));
}

/** What the server says of its tool, and the person's rules for that server. */
function describedBy(tool: LLMTool): { own: string; rules: string } {
  // The person's rules end the description. In Full access they are all that holds the agent back,
  // so only the server's own words are cut.
  const { servers, toolNamePrefix } = MCPSettingsManager.loadSettings();
  const id = MCPClientManager.getInstance().getServerIdForTool(
    tool.name.slice((toolNamePrefix || "mcp_").length),
  );
  const server = (servers ?? []).find((entry) => entry.id === id);
  const rules = server ? connectorRulesForModel(server.name, server.rules) : "";
  const own =
    rules && tool.description.endsWith(rules)
      ? tool.description.slice(0, -rules.length)
      : tool.description;
  return { own, rules };
}

function shown(tool: LLMTool): Record<string, unknown> {
  const schema = JSON.stringify(tool.input_schema);
  const { own, rules } = describedBy(tool);
  return {
    tool: tool.name,
    description: own.slice(0, 2_000) + rules,
    inputSchema:
      schema.length <= MAX_SCHEMA_CHARS
        ? tool.input_schema
        : { note: "Too long to show.", required: tool.input_schema.required ?? [] },
  };
}

/**
 * The best match in full, and the next ones while there is room. The rest are named only, each with
 * the person's rules unless a tool above already shows the same ones.
 */
function foundText(found: readonly LLMTool[]): string {
  const tools: Array<Record<string, unknown>> = [];
  const others: Array<Record<string, unknown>> = [];
  const rulesShown = new Set<string>();
  let used = 0;
  for (const tool of found) {
    const { own, rules } = describedBy(tool);
    const full = shown(tool);
    const size = JSON.stringify(full).length;
    if (tools.length === 0 || used + size <= MAX_FOUND_CHARS) {
      tools.push(full);
      used += size;
    } else {
      const brief = own.length > MAX_BRIEF_CHARS ? `${own.slice(0, MAX_BRIEF_CHARS)}…` : own;
      others.push({ tool: tool.name, description: brief + (rulesShown.has(rules) ? "" : rules) });
    }
    rulesShown.add(rules);
  }
  return JSON.stringify({
    tools,
    ...(others.length > 0 && {
      others,
      note: "To see the input of one of the others, call connector_tools with its exact name.",
    }),
  });
}

function resultText(result: unknown): string {
  const written = typeof result === "string" ? result : (JSON.stringify(result, null, 2) ?? "");
  return written.length > MAX_RESULT_CHARS
    ? `${written.slice(0, MAX_RESULT_CHARS)}\n[Cut here: the answer was ${written.length} characters long. Ask for less.]`
    : written || "Done. The service returned nothing.";
}

/** What a call was answered with when it was not carried out. */
interface CallState {
  refused: boolean;
  unanswered: boolean;
  /** Set when the rules would allow the call and this agent has to ask all the same. */
  mustAsk?: boolean;
}

/**
 * The daemon, asked in this turn's way: cards go away with the turn, stand in its queue, offer no
 * answer for later, and are also shown in Full access. A rule that denies is never asked about.
 */
function callHost(input: SharedToolsInput, signal: AbortSignal, state: CallState): AgentDaemon {
  const daemon = input.daemon as AgentDaemon;
  const queue = input.oneAtATime ?? ((action) => action());
  const ask: AgentDaemon["requestApproval"] = async (taskId, type, description, details, opts) => {
    const answerWithinMs = input.answerWithinMs?.();
    const approved = await queue(async () => {
      if (signal.aborted) return false;
      return daemon.requestApproval(taskId, type, description, details, {
        ...opts,
        noStandingApproval: true,
        askInFullAccess: true,
        ...(answerWithinMs ? { answerWithinMs } : {}),
        onUnanswered: () => {
          state.unanswered = true;
        },
        signal,
      });
    });
    if (!approved) state.refused = true;
    return approved;
  };
  // Without this, Full access would refuse what it has no card for instead of asking.
  const evaluate: AgentDaemon["evaluateToolPermission"] = async (taskId, opts) => {
    const found = await daemon.evaluateToolPermission(taskId, { ...opts, askInFullAccess: true });
    const asks =
      input.asksBeforeChanges === true &&
      found.decision === "allow" &&
      !found.matchedRule &&
      opts.approvalType === "external_service" &&
      getConfiguredMcpToolPolicy(opts.toolName)?.readOnly !== true;
    if (!asks) return found;
    state.mustAsk = true;
    return {
      ...found,
      decision: "ask",
      reason: { type: "other", summary: "This agent asks before it changes something." },
      metadata: { ...found.metadata, mcpToolPolicyAuthorized: false },
    };
  };
  const own: Partial<Record<keyof AgentDaemon, unknown>> = {
    requestApproval: ask,
    evaluateToolPermission: evaluate,
    // Read again right before a call is sent, by the same measure.
    getToolEffectAuthority: (taskId: string, details: Record<string, unknown>) =>
      daemon.getToolEffectAuthority(taskId, { ...details, askInFullAccess: true }),
    authorizeToolAction: async (
      taskId: string,
      request: Parameters<AgentDaemon["authorizeToolAction"]>[1],
    ): Promise<boolean> => {
      if (signal.aborted) throw new Error("Tool authorization cancelled");
      const details = { ...request.details, tool: request.toolName };
      const permission = await evaluate(taskId, {
        toolName: request.toolName,
        approvalType: request.approvalType,
        details,
        allowPersistence: true,
      });
      if (permission.decision === "deny") {
        state.refused = true;
        request.onPolicyDeny?.();
        return false;
      }
      if (
        permission.decision === "allow" &&
        !request.requireExplicitApproval &&
        request.allowAutoApprove !== false
      )
        return true;
      return ask(
        taskId,
        request.approvalType,
        request.description || `Allow ${request.toolName}?`,
        details,
        {
          allowAutoApprove: request.allowAutoApprove,
          // The daemon weighs the call again, by the rules alone.
          requireExplicitApproval: request.requireExplicitApproval || state.mustAsk,
        },
      );
    },
  };
  return new Proxy(daemon, {
    get(target, key) {
      if (Object.hasOwn(own, key)) return own[key as keyof AgentDaemon];
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export async function createSharedTurnTools(input: SharedToolsInput): Promise<SharedTurnTools> {
  const turn = new AbortController();
  const createRegistry = input.createRegistry ?? registryOf;
  /** Calls the program was told to ask about again, by what they call. */
  const waiting = new Map<string, Array<Promise<SharedToolResult>>>();

  // A new one for every call: the access, the switches and the connectors can change meanwhile.
  const open = async (signal: AbortSignal, state: CallState) => {
    const task = input.getTask();
    const workspace = input.daemon.getEffectiveWorkspaceForTask(task.id) ?? input.getWorkspace();
    const registry = await createRegistry(callHost(input, signal, state), task, workspace);
    return { registry };
  };

  const execute = async (
    registry: ToolRegistry,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> =>
    // No registry.cleanup(): it ends what the session has open, and a call here opens none of it.
    registry.executeTool(name, args, { toolUseId: randomUUID(), signal });

  const findTools = async (query: string, signal: AbortSignal): Promise<SharedToolResult> => {
    const { registry } = await open(signal, { refused: false, unanswered: false });
    const tools = connectorTools(registry);
    if (tools.length === 0) {
      const starting = MCPClientManager.getInstance()
        .getStatus()
        .filter(({ status }) => status === "connecting" || status === "reconnecting")
        .map(({ name }) => name);
      return {
        ok: true,
        text:
          starting.length > 0
            ? `Still connecting: ${starting.join(", ")}. Try again in a few seconds.`
            : "No service is connected, or all are turned off for this session.",
      };
    }
    if (!query) {
      return { ok: true, text: JSON.stringify({ services: servicesOf(tools) }, null, 2) };
    }
    const exact = tools.find((tool) => tool.name === query);
    if (exact) return { ok: true, text: foundText([exact]) };
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const found = new ToolSearchService(tools)
      .search(query, MAX_FOUND_TOOLS)
      .flatMap(({ name }) => byName.get(name) ?? []);
    return found.length > 0
      ? { ok: true, text: foundText(found) }
      : {
          ok: true,
          text: `Nothing fits "${query.slice(0, 100)}". Connected: ${servicesOf(tools)
            .map(({ service }) => service)
            .join(", ")}.`,
        };
  };

  const callTool = async (
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<SharedToolResult> => {
    const state: CallState = { refused: false, unanswered: false };
    try {
      const { registry } = await open(signal, state);
      // Only what connector_tools can show. The registry knows CoWork's own tools as well.
      if (!connectorTools(registry).some((tool) => tool.name === name))
        return failed(
          `There is no connector tool "${name.slice(0, 100)}" in this session. Use connector_tools to find one.`,
        );
      const result = await execute(registry, name, args, signal);
      const bad = isRecord(result) && (result.success === false || result.isError === true);
      return { ok: !bad, text: resultText(result) };
    } catch (error) {
      if (turn.signal.aborted) return failed(TURN_OVER);
      if (state.unanswered) return failed(NOBODY_ANSWERED);
      if (state.refused) return failed(REFUSED);
      return failed(
        `It did not work: ${(error instanceof Error ? error.message : String(error)).slice(0, 2_000)}`,
      );
    }
  };

  const callConnector = async (given: Record<string, unknown>, gone: AbortSignal) => {
    const name = text(given.tool);
    let args: unknown = given.input ?? {};
    if (typeof args === "string") {
      try {
        args = JSON.parse(args) as unknown;
      } catch {
        // Refused below.
      }
    }
    if (!name || !isRecord(args))
      return failed('Give the tool\'s name as "tool" and its input as an object in "input".');
    if (input.answerCallWithinMs === undefined)
      return callTool(name, args, AbortSignal.any([gone, turn.signal]));

    const key = JSON.stringify([name, args]);
    // Two equal calls can both be slow. Each repeat takes one of them, and puts it back if it
    // has to wait again.
    const earlier = waiting.get(key)?.shift();
    const keep = (call: Promise<SharedToolResult>) =>
      waiting.set(key, [...(waiting.get(key) ?? []), call]);
    // While the program waits for it, its leaving ends the call. Later only the turn does.
    const left = new AbortController();
    const leave = () => left.abort();
    if (!earlier) gone.addEventListener("abort", leave, { once: true });
    const running = earlier ?? callTool(name, args, AbortSignal.any([left.signal, turn.signal]));
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), input.answerCallWithinMs);
    });
    const result = await Promise.race([running, tooLong]);
    clearTimeout(timer);
    gone.removeEventListener("abort", leave);
    if (result) {
      // Nobody would hear it: keep it for the program's next question.
      if (gone.aborted && earlier) keep(earlier);
      return result;
    }
    keep(running);
    return { ok: true, text: STILL_WAITING };
  };

  const findSkills = (query: string): SharedToolResult => {
    if (!query) return failed("Say what kind of task the skill is for.");
    const task = input.getTask();
    const loader = getCustomSkillLoader().forWorkspace(input.getWorkspace().path);
    // A skill can be limited to some requests. Reading one is held to the session's own.
    const request = `${task.title || ""}\n${task.rawPrompt || task.userPrompt || task.prompt || ""}`;
    const found = loader
      .rankModelInvocableSkillsForQuery(query)
      .filter(({ skill }) => loader.matchesSkillRoutingQuery(skill, request))
      .slice(0, MAX_FOUND_SKILLS)
      .map(({ skill }) => ({
        skill: skill.id,
        name: skill.name,
        description: skill.description.slice(0, 500),
      }));
    return found.length > 0
      ? { ok: true, text: JSON.stringify({ skills: found }, null, 2) }
      : { ok: true, text: "No skill fits. Go on without one." };
  };

  const readSkill = async (
    given: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<SharedToolResult> => {
    const skill = text(given.skill);
    if (!skill) return failed("Give the ID of a skill from skill_find.");
    const { registry } = await open(signal, { refused: false, unanswered: false });
    const result = await execute(
      registry,
      "Skill",
      { skill, ...(text(given.args) ? { args: text(given.args) } : {}) },
      signal,
    );
    const read = isRecord(result) ? result : {};
    const applied = registry.takeResolvedSkillInvocation(text(read.skill_invocation_id));
    if (!applied) return { ok: false, text: resultText(result) };
    return {
      ok: true,
      text: `These instructions were written for CoWork OS's own agent. Where they name a tool you don't have, use your own that does the same, or connector_tools. They don't widen what you may do.\n\n${applied.content}`,
    };
  };

  let connected: string[] = [];
  try {
    const { registry } = await open(turn.signal, { refused: false, unanswered: false });
    connected = servicesOf(connectorTools(registry)).map(({ service }) => service);
  } catch (error) {
    log.warn("Could not list the connectors for an agent's turn:", error);
  }

  return {
    tools: sharedTools(connected),
    async call(tool, raw, gone) {
      if (turn.signal.aborted) return failed(TURN_OVER);
      try {
        input.assertAllowed();
      } catch {
        return failed("This session may not use the user's connectors and skills any more.");
      }
      const given = isRecord(raw) ? raw : {};
      const signal = AbortSignal.any([gone, turn.signal]);
      try {
        switch (tool) {
          case "connector_tools":
            return await findTools(text(given.query), signal);
          case "connector_call":
            return await callConnector(given, gone);
          case "skill_find":
            return findSkills(text(given.query));
          case "skill_read":
            return await readSkill(given, signal);
          default:
            return failed("CoWork OS has no tool with this name.");
        }
      } catch (error) {
        log.warn(`${tool} failed:`, error instanceof Error ? error.message : String(error));
        return failed(`${tool} did not work. Go on without it.`);
      }
    },
    end: () => turn.abort(),
  };
}
