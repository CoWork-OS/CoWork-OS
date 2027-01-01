/**
 * Settings > AI & Models > Agents and the choice of an agent for a session. The window picks a
 * known program or a registry entry by its id; it never sends a command, and never receives the
 * value of a variable.
 */
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  CONNECTED_AGENT_IPC_CHANNELS as CHANNELS,
  CONNECTED_AGENT_PROGRAMS,
  MAX_AGENT_VARIABLE_VALUE,
  MAX_CONNECTED_AGENT_NAME,
  type ConnectedAgentChoices,
  type ConnectedAgentLimitsUpdate,
  type ConnectedAgentsState,
} from "../../shared/connected-agents";
import type { Task } from "../../shared/types";
import { checkAgent } from "../agent/connected-agents/check";
import { closeAgentConnections } from "../agent/connected-agents/connection";
import { agentPlanLimits } from "../agent/connected-agents/plan-limits";
import { reportPlanFigures } from "../agent/usage-limit-service";
import { agentPlan } from "../../shared/usage-limit-wait";
import { agentSearch, locateAgent } from "../agent/connected-agents/programs";
import { registryAgentToAdd, searchRegistry } from "../agent/connected-agents/registry";
import { ConnectedAgentsStore, toView } from "../agent/connected-agents/settings";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { ConnectedAgentChoicesSchema, validateInput } from "../utils/validation";
import { sendToSessionViews } from "../windows/session-windows";
import { isMainWindowSender } from "./claude-code-handlers";

const agentId = z.string().uuid();
const addSchema = z.union([
  z.object({ program: z.enum(CONNECTED_AGENT_PROGRAMS) }).strict(),
  z
    .object({
      registryId: z.string().regex(/^[a-z][a-z0-9-]{0,99}$/),
      // What the row showed. Only compared with what the main process looks up.
      starts: z.string().min(1).max(20_000),
    })
    .strict(),
]);
const idSchema = z.object({ id: agentId }).strict();
const checkSchema = z
  .object({ id: agentId, model: z.string().min(1).max(200).optional() })
  .strict();
const signInSchema = z.object({ id: agentId, methodId: z.string().min(1).max(200) }).strict();
const updateSchema = z
  .object({
    id: agentId,
    name: z.string().max(MAX_CONNECTED_AGENT_NAME).optional(),
    enabled: z.boolean().optional(),
    sharesTools: z.boolean().optional(),
    setVariable: z
      .object({ name: z.string().max(100), value: z.string().max(MAX_AGENT_VARIABLE_VALUE) })
      .strict()
      .optional(),
    removeVariable: z.string().max(100).optional(),
  })
  .strict();
const newSessionSchema = z
  .object({ agentId: agentId.nullable(), choices: ConnectedAgentChoicesSchema.optional() })
  .strict();
const taskAgentSchema = z
  .object({ taskId: z.string().uuid(), agentId, choices: ConnectedAgentChoicesSchema })
  .strict();

export interface ConnectedAgentIpcDeps {
  getMainWindow: () => BrowserWindow | null;
  /** Refuses a window that is bound to someone who may not manage this task. */
  authorizeTask: (event: IpcMainInvokeEvent, taskId: string) => Promise<unknown>;
  setTaskAgent: (taskId: string, agentId: string, choices: ConnectedAgentChoices) => Task;
  check?: typeof checkAgent;
  locate?: typeof locateAgent;
}

export function setupConnectedAgentHandlers(deps: ConnectedAgentIpcDeps): void {
  const check = deps.check ?? checkAgent;
  const locate = deps.locate ?? locateAgent;
  const checking = new Map<string, { model?: string; done: Promise<void> }>();

  const state = async (): Promise<ConnectedAgentsState> => {
    const agents = ConnectedAgentsStore.list().map((agent) => ({
      ...toView(agent),
      limits: agentPlanLimits.get(agent.id),
    }));
    const programs = await Promise.all(
      CONNECTED_AGENT_PROGRAMS.map(async (program) => ({
        program,
        installed: (await locate(program)) !== null,
      })),
    );
    // Codex doesn't need its adapter any more. It stays for those who use it, or have only that.
    const hasCodex = programs.some(({ program, installed }) => program === "codex" && installed);
    const usesAdapter = agents.some(({ program }) => program === "codex-acp");
    return {
      agents,
      programs: programs.filter(
        ({ program, installed }) =>
          program !== "codex-acp" || usesAdapter || (installed && !hasCodex),
      ),
      chosen: ConnectedAgentsStore.getChosen(),
    };
  };

  /** One at a time for an agent: two would only compete for its own files. */
  const runCheck = (id: string, signInWith?: string, model?: string): Promise<void> => {
    const running = checking.get(id);
    if (running && !signInWith && running.model === model) return running.done;
    const next = (running?.done.catch(() => {}) ?? Promise.resolve())
      .then(async () => {
        const agent = ConnectedAgentsStore.get(id);
        if (!agent) return;
        if (model) {
          const selector = agent.options.find((item) => item.kind === "model");
          if (!agent.enabled || !selector?.values.some(({ value }) => value === model)) {
            throw new Error("This model is unavailable.");
          }
          const { status, options } = await check(agent, { model });
          if (!options) throw new Error(status.message || "Could not check the model options.");
          const current = ConnectedAgentsStore.get(id);
          if (
            current?.enabled &&
            JSON.stringify(current.variables) === JSON.stringify(agent.variables)
          ) {
            ConnectedAgentsStore.setModelOptions(id, model, options);
          }
          return;
        }
        const { status, options } = await check(agent, signInWith ? { signInWith } : {});
        // Removed while it was asked.
        if (ConnectedAgentsStore.get(id)) ConnectedAgentsStore.setChecked(id, status, options);
      })
      .finally(() => {
        if (checking.get(id)?.done === next) checking.delete(id);
      });
    checking.set(id, { model, done: next });
    return next;
  };

  const handle = <T>(
    channel: string,
    rate: (typeof RATE_LIMIT_CONFIGS)[keyof typeof RATE_LIMIT_CONFIGS],
    action: (raw: unknown, event: IpcMainInvokeEvent) => T | Promise<T>,
  ) => {
    rateLimiter.configure(channel, rate);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
      if (!isMainWindowSender(event, deps.getMainWindow())) {
        throw new Error("Agents can only be set up in the main window.");
      }
      if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
      return action(raw, event);
    });
  };

  agentPlanLimits.setListener((agentId, limits, all) => {
    const update: ConnectedAgentLimitsUpdate = { agentId, limits };
    sendToSessionViews(deps.getMainWindow(), CHANNELS.LIMITS_UPDATED, update);
    const agent = all && limits && ConnectedAgentsStore.list().find(({ id }) => id === agentId);
    if (agent) reportPlanFigures(agentPlan(agent.name), limits);
  });

  handle(CHANNELS.GET_STATE, RATE_LIMIT_CONFIGS.frequent, state);

  handle(CHANNELS.ADD, RATE_LIMIT_CONFIGS.standard, async (raw) => {
    const added = validateInput(addSchema, raw, "agent");
    if ("registryId" in added) {
      const { registryId, starts } = added;
      ConnectedAgentsStore.add(await registryAgentToAdd(registryId, starts, await agentSearch()));
      return state();
    }
    const { program } = added;
    if (!(await locate(program))) throw new Error("This agent isn't installed on this computer.");
    ConnectedAgentsStore.add(program);
    return state();
  });

  handle(CHANNELS.SEARCH_REGISTRY, RATE_LIMIT_CONFIGS.standard, async () =>
    searchRegistry(await agentSearch()),
  );

  handle(CHANNELS.UPDATE, RATE_LIMIT_CONFIGS.standard, async (raw) => {
    const change = validateInput(updateSchema, raw, "agent");
    ConnectedAgentsStore.update(change);
    // A variable can choose another account, whose limits are others.
    if (change.setVariable || change.removeVariable) agentPlanLimits.clear(change.id);
    if (change.enabled === false) await closeAgentConnections(change.id);
    return state();
  });

  handle(CHANNELS.REMOVE, RATE_LIMIT_CONFIGS.standard, async (raw) => {
    const { id } = validateInput(idSchema, raw, "agent");
    ConnectedAgentsStore.remove(id);
    agentPlanLimits.clear(id);
    await closeAgentConnections(id);
    return state();
  });

  handle(CHANNELS.CHECK, RATE_LIMIT_CONFIGS.standard, async (raw) => {
    const { id, model } = validateInput(checkSchema, raw, "agent");
    await runCheck(id, undefined, model);
    return state();
  });

  handle(CHANNELS.SIGN_IN, RATE_LIMIT_CONFIGS.standard, async (raw) => {
    const { id, methodId } = validateInput(signInSchema, raw, "sign-in");
    await runCheck(id, methodId);
    return state();
  });

  handle(CHANNELS.SET_NEW_SESSION, RATE_LIMIT_CONFIGS.frequent, (raw) => {
    const { agentId: id, choices } = validateInput(newSessionSchema, raw, "agent choice");
    ConnectedAgentsStore.setChosen(id);
    if (id && choices) ConnectedAgentsStore.setChoices(id, choices);
  });

  handle(CHANNELS.SET_TASK_AGENT, RATE_LIMIT_CONFIGS.standard, async (raw, event) => {
    const input = validateInput(taskAgentSchema, raw, "agent choice");
    await deps.authorizeTask(event, input.taskId);
    return deps.setTaskAgent(input.taskId, input.agentId, input.choices);
  });
}
