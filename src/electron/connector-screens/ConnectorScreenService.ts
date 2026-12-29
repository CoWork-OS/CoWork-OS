import { randomUUID } from "node:crypto";
import {
  CONNECTOR_SCREEN_LIMITS,
  connectorToolTitle,
  type ConnectorScreenCallOutcome,
  type ConnectorScreenTool,
  type ConnectorScreenView,
} from "../../shared/connector-screens";
import type { Task, Workspace } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { promptDerivedToolRestrictions } from "../agent/task-tool-restrictions";
import { answerImageNetworkContext } from "../answer-surfaces/network-context";
import { MCPClientManager } from "../mcp/client/MCPClientManager";
import { connectorScreensOn } from "../mcp/client/screen-capability";
import { MCPSettingsManager } from "../mcp/settings";
import type { MCPCallResult, MCPTool } from "../mcp/types";
import { evaluateNetworkPolicy, isAnyNameBelowDenied } from "../security/network-policy";
import { createLogger } from "../utils/logger";
import { ConnectorScreenStore } from "./ConnectorScreenStore";
import { screenToolDefinition, screenToolResult } from "./keep-screen";
import type { ConnectorScreenAction, ConnectorScreenRecord } from "./screen-sql";
import { buildConnectorScreenPolicy } from "./screen-csp";
import { prepareConnectorScreenDocument } from "./screen-document";
import { modelContextText } from "./screen-reports";

const logger = createLogger("ConnectorScreens");

/** Branches of a branch show the screens of the conversation they came from. */
const MAX_BRANCH_DEPTH = 20;

type Question = { title: string; preview?: { label: string; text: string } };

/** One call from a screen, which may stop to ask the person before it finishes. */
class ScreenCall {
  private readonly ready: ConnectorScreenCallOutcome[] = [];
  private waiting: ((outcome: ConnectorScreenCallOutcome) => void) | undefined;

  push(outcome: ConnectorScreenCallOutcome): void {
    const waiting = this.waiting;
    this.waiting = undefined;
    if (waiting) waiting(outcome);
    else this.ready.push(outcome);
  }

  next(): Promise<ConnectorScreenCallOutcome> {
    const outcome = this.ready.shift();
    if (outcome) return Promise.resolve(outcome);
    return new Promise((resolve) => {
      this.waiting = resolve;
    });
  }
}

/**
 * The daemon as a screen's tool call sees it. Every policy decision is the daemon's own; only
 * where a question is asked differs. The person is looking at the screen, often long after the
 * run that showed it ended, so the question goes there and not into the run's own cards, which
 * would put a finished task back to waiting.
 */
function screenCallHost(
  daemon: AgentDaemon,
  /** How to ask whether the called tool may run, in the screen's own words. */
  callQuestion: string,
  neverAsks: () => boolean,
  ask: (question: Question) => Promise<boolean>,
): AgentDaemon {
  const askPerson = async (title: string, details: unknown): Promise<boolean> => {
    if (neverAsks()) return false;
    const preview = (details as { approvalPreview?: Question["preview"] } | undefined)
      ?.approvalPreview;
    return ask({ title, ...(preview ? { preview } : {}) });
  };
  const own: Partial<Record<keyof AgentDaemon, unknown>> = {
    getToolEffectAuthority: (taskId: string, details: unknown) =>
      daemon.getToolEffectAuthority(taskId, details, { finishedRunToo: true }),
    authorizeToolAction: async (
      taskId: string,
      request: Parameters<AgentDaemon["authorizeToolAction"]>[1],
    ): Promise<boolean> => {
      if (request.signal?.aborted) throw new Error("Tool authorization cancelled");
      const permission = await daemon.evaluateToolPermission(taskId, {
        toolName: request.toolName,
        approvalType: request.approvalType,
        details: { ...request.details, tool: request.toolName },
        allowPersistence: true,
      });
      if (permission.decision === "deny") {
        request.onPolicyDeny?.();
        return false;
      }
      if (
        permission.decision === "allow" &&
        !request.requireExplicitApproval &&
        request.allowAutoApprove !== false
      )
        return true;
      // The preview carries the arguments, their cost and the person's rules for the connector.
      return askPerson(callQuestion, request.details);
    },
    // Asked from inside the call, by its server or for a payment: its own words say what for.
    requestApproval: (_taskId: string, _type: string, description: string, details: unknown) =>
      askPerson(description, details),
  };
  return new Proxy(daemon, {
    get(target, key) {
      if (Object.hasOwn(own, key)) return own[key as keyof AgentDaemon];
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** What came of a call that was sent. Without a clear answer the change may have been made. */
function actionOutcome(result: MCPCallResult | undefined): ConnectorScreenAction["outcome"] {
  if (!result) return "unknown";
  if (!result.isError) return "done";
  // The connector contract's word for a write it could not confirm.
  return (result.structuredContent as { status?: unknown } | undefined)?.status === "unknown"
    ? "unknown"
    : "failed";
}

export class ConnectorScreenService {
  private readonly questions = new Map<
    string,
    { taskId: string; screenId: string; call: ScreenCall; settle: (allowed: boolean) => void }
  >();
  private readonly callTimes = new Map<string, number[]>();
  private readonly running = new Map<string, number>();

  constructor(
    private readonly deps: {
      daemon: AgentDaemon;
      createPageUrl: (html: string, csp: string) => string;
    },
  ) {}

  /** The screen, its page address and what the page may reach; null when it is gone. */
  async load(taskId: string, screenId: string): Promise<ConnectorScreenView | null> {
    const found = await this.find(taskId, screenId);
    if (!found) return null;
    const { screen, task, workspace, own } = found;
    const network = answerImageNetworkContext(task, workspace);
    const policy = buildConnectorScreenPolicy(
      screen.pageMeta,
      (url) =>
        evaluateNetworkPolicy({ url, toolName: "connector_screen", ...network }).action === "allow",
      (name) => isAnyNameBelowDenied(name, network.profileDomainRules),
    );
    return {
      id: screen.id,
      serverId: screen.serverId,
      serverName: screen.serverName,
      title: screen.title,
      url: this.deps.createPageUrl(prepareConnectorScreenDocument(screen.html), policy.csp),
      hosts: policy.hosts,
      blockedHosts: policy.blockedHosts,
      ...(screen.pageMeta.prefersBorder !== undefined
        ? { prefersBorder: screen.pageMeta.prefersBorder }
        : {}),
      tool: screen.tool,
      input: screen.input,
      result: screen.result,
      ...(screen.viewState !== undefined ? { viewState: screen.viewState } : {}),
      own,
      connected: this.toolsFor(screen, task).length > 0,
    };
  }

  /** The tools the screen may call, as its server describes them. */
  async listTools(taskId: string, screenId: string): Promise<ConnectorScreenTool[]> {
    const found = await this.find(taskId, screenId);
    return found ? this.toolsFor(found.screen, found.task).map(screenToolDefinition) : [];
  }

  /**
   * Runs one of the connector's tools for its screen, through the same policy, approval and
   * pause checks as the agent's calls. Resolves with the result, a refusal, or a question the
   * person answers with `answer`.
   */
  async callTool(request: {
    taskId: string;
    screenId: string;
    name: string;
    arguments: Record<string, unknown>;
    /** The person had just clicked in the screen; without that, nothing is asked. */
    clicked: boolean;
  }): Promise<ConnectorScreenCallOutcome> {
    const refused = (message: string): ConnectorScreenCallOutcome => ({
      status: "refused",
      message,
    });
    const found = await this.find(request.taskId, request.screenId);
    if (!found) return refused("This screen is no longer available.");
    if (!found.own) return refused("This copy of the screen can only be looked at.");
    const { screen, task } = found;
    const tool = this.toolsFor(screen, task).find(
      (entry) => (entry.serverToolName ?? entry.name) === request.name,
    );
    if (!tool) return refused(`${screen.serverName} has no "${request.name}" for this screen now.`);
    if (!this.admit(screen.id)) return refused("Too many calls from this screen. Try again soon.");
    const call = new ScreenCall();
    void this.run(call, found, tool, request).finally(() => {
      const left = (this.running.get(screen.id) ?? 1) - 1;
      if (left > 0) this.running.set(screen.id, left);
      else this.running.delete(screen.id);
    });
    return call.next();
  }

  /** The person's answer to a call's question; resolves with what the call came to next. */
  async answer(request: {
    taskId: string;
    screenId: string;
    requestId: string;
    allowed: boolean;
  }): Promise<ConnectorScreenCallOutcome> {
    const question = this.questions.get(request.requestId);
    if (question?.taskId !== request.taskId || question.screenId !== request.screenId)
      return { status: "refused", message: "This question was already closed." };
    const next = question.call.next();
    question.settle(request.allowed);
    return next;
  }

  async saveViewState(taskId: string, screenId: string, state: string | null): Promise<boolean> {
    if (state && Buffer.byteLength(state, "utf8") > CONNECTOR_SCREEN_LIMITS.viewStateBytes)
      return false;
    if (!(await this.owns(taskId, screenId))) return false;
    await ConnectorScreenStore.setViewState(screenId, state);
    return true;
  }

  async saveModelContext(
    taskId: string,
    screenId: string,
    report: { content?: unknown; structuredContent?: unknown },
  ): Promise<boolean> {
    if (!(await this.owns(taskId, screenId))) return false;
    await ConnectorScreenStore.setModelContext(screenId, modelContextText(report));
    return true;
  }

  private async owns(taskId: string, screenId: string): Promise<boolean> {
    return (await ConnectorScreenStore.get(screenId))?.taskId === taskId;
  }

  private async find(
    taskId: string,
    screenId: string,
  ): Promise<{
    screen: ConnectorScreenRecord & { html: string };
    task: Task;
    workspace: Workspace;
    own: boolean;
  } | null> {
    const screen = await ConnectorScreenStore.get(screenId);
    const task = await this.deps.daemon.getTaskById(taskId);
    const workspace = task && this.deps.daemon.getEffectiveWorkspaceForTask(taskId);
    if (!screen || !task || !workspace) return null;
    let source: Task | undefined = task;
    for (let depth = 0; source && depth < MAX_BRANCH_DEPTH; depth += 1) {
      if (source.id === screen.taskId) {
        return { screen, task, workspace, own: source.id === taskId };
      }
      source = source.branchFromTaskId
        ? await this.deps.daemon.getTaskById(source.branchFromTaskId)
        : undefined;
    }
    return null;
  }

  private toolsFor(screen: ConnectorScreenRecord, task: Task): MCPTool[] {
    const server = MCPSettingsManager.getServer(screen.serverId);
    if (!server?.enabled || !connectorScreensOn(server)) return [];
    if (task.agentConfig?.connectorsOff?.includes(server.id)) return [];
    try {
      return MCPClientManager.getInstance().listScreenTools(server.id);
    } catch {
      return [];
    }
  }

  private admit(screenId: string): boolean {
    const now = Date.now();
    const recent = (this.callTimes.get(screenId) ?? []).filter((at) => now - at < 60_000);
    const running = this.running.get(screenId) ?? 0;
    if (
      recent.length >= CONNECTOR_SCREEN_LIMITS.callsPerMinute ||
      running >= CONNECTOR_SCREEN_LIMITS.callsAtOnce
    )
      return false;
    recent.push(now);
    this.callTimes.set(screenId, recent);
    this.running.set(screenId, running + 1);
    return true;
  }

  private ask(
    { id: screenId, taskId }: ConnectorScreenRecord,
    call: ScreenCall,
    question: Question,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const requestId = randomUUID();
      const settle = (allowed: boolean) => {
        clearTimeout(timer);
        this.questions.delete(requestId);
        resolve(allowed);
      };
      const timer = setTimeout(() => settle(false), CONNECTOR_SCREEN_LIMITS.answerWithinMs);
      this.questions.set(requestId, { taskId, screenId, call, settle });
      call.push({ status: "ask", requestId, ...question });
    });
  }

  private async run(
    call: ScreenCall,
    found: { screen: ConnectorScreenRecord; task: Task; workspace: Workspace },
    tool: MCPTool,
    request: { arguments: Record<string, unknown>; clicked: boolean },
  ): Promise<void> {
    const { screen, task, workspace } = found;
    const { daemon } = this.deps;
    const title = connectorToolTitle(screenToolDefinition(tool));
    let answered: boolean | undefined;
    let needsClick = false;
    let result: MCPCallResult | undefined;
    let failure: string | undefined;
    let sent = false;
    try {
      const { ToolRegistry } = await import("../agent/tools/registry");
      const { getConfiguredMcpToolPolicy } = await import("../mcp/tool-policy");
      const name = `${MCPSettingsManager.loadSettings().toolNamePrefix || "mcp_"}${tool.name}`;
      const host = screenCallHost(
        daemon,
        `Allow “${title}” in ${screen.serverName}?`,
        () => daemon.neverAsksPerson(task.id),
        async (question) => {
          if (!request.clicked) {
            needsClick = true;
            return false;
          }
          answered = await this.ask(screen, call, question);
          return answered;
        },
      );
      const text = task.rawPrompt || task.prompt || "";
      const registry = new ToolRegistry(
        workspace,
        host,
        task.id,
        task.agentConfig?.gatewayContext,
        [
          ...(task.agentConfig?.toolRestrictions ?? []),
          ...promptDerivedToolRestrictions(`${task.title || ""}\n${text}`),
        ],
      );
      registry.setExecutionModeSource(() => task.agentConfig?.executionMode || "execute");
      registry.setConnectorsOff(task.agentConfig?.connectorsOff);
      // No tool-attempt record: that is how a run finds out, after a restart, that one of its own
      // writes is in doubt. Nothing repeats a screen's call but the person.
      registry.setScreenCaller({
        serverId: screen.serverId,
        onSending: (admitted) => {
          sent = admitted;
        },
        onResult: (answer) => {
          result = answer;
        },
      });
      const changes = getConfiguredMcpToolPolicy(name)?.readOnly !== true;
      try {
        await registry.executeTool(name, request.arguments, { toolUseId: randomUUID() });
      } finally {
        // No registry.cleanup(): it ends what the task has open, such as a sign-in question of the
        // agent's own run, and a connector's call opens none of it.
        const outcome = actionOutcome(result);
        if ((changes && sent) || answered !== undefined) {
          daemon.logEvent(task.id, "connector_screen_call", {
            screenId: screen.id,
            serverName: screen.serverName,
            tool: tool.serverToolName ?? tool.name,
            ...(answered !== undefined ? { allowed: answered } : {}),
            ok: outcome === "done",
            ...(changes && sent && outcome === "unknown" ? { outcomeUnknown: true } : {}),
          });
        }
        if (changes && sent) await ConnectorScreenStore.addAction(screen.id, { title, outcome });
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      logger.info(`A call from a ${screen.serverName} screen did not run: ${failure}`);
    }
    if (result) call.push({ status: "done", result: screenToolResult(result) });
    else if (needsClick)
      call.push({ status: "refused", message: `${title} needs your OK. Click it in the screen.` });
    else if (answered === false)
      call.push({ status: "refused", message: `${title} was not allowed.` });
    else call.push({ status: "refused", message: failure || `${title} did not run.` });
  }
}
