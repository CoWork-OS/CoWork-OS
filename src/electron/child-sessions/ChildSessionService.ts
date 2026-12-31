import path from "path";
import type { AgentDaemon } from "../agent/daemon";
import { childSessionConfig } from "../agent/session-access-inheritance";
import { GitService } from "../git/GitService";
import {
  CHILD_SESSION_LIMITS,
  buildChildSessionPrompt,
  normalizeChildSessionTitle,
  type ChildSessionEventPayload,
} from "../../shared/child-sessions";
import type { Task, TaskEvent, Workspace } from "../../shared/types";

/** What the service needs from the agent daemon. */
export type ChildSessionHost = Pick<
  AgentDaemon,
  | "getTask"
  | "getWorkspaceById"
  | "listWorkspaces"
  | "getAgentRoleById"
  | "getTaskEvents"
  | "untrustedSourcesHeldBy"
  | "logEvent"
  | "createTask"
>;

export interface StartSessionInput {
  title: unknown;
  task: unknown;
  context?: unknown;
  project?: unknown;
  worktree?: unknown;
}

/** What the running turn says about itself; the agent cannot set any of it. */
export interface StartSessionTurn {
  /** The person's own words in this turn, or "" when something else started it. */
  personRequest: string;
  gameSpendLatched: boolean;
}

export type StartSessionResult =
  | { ok: true; task: Task; workspace: Workspace; worktree: boolean }
  | { ok: false; error: string };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function refuse(error: string): StartSessionResult {
  return { ok: false, error };
}

function worksInWorktree(task: Task): boolean {
  return Boolean(
    task.agentConfig?.requireWorktree ||
    task.agentConfig?.worktreeMode === "worktree" ||
    (task.worktreePath && task.worktreeStatus === "active"),
  );
}

/**
 * Whether the agent of this session may start others. Sub-agents, side chats and bots have
 * their own ways to hand work on, a temporary session must leave nothing behind, and a chat
 * from a channel has no window to show the new session in.
 */
export function canStartSessions(task: Task | undefined): boolean {
  if (!task || task.parentTaskId || task.source === "side_chat") return false;
  const config = task.agentConfig;
  return !(
    config?.temporary ||
    config?.botConversation ||
    config?.gatewayContext ||
    config?.originChannel
  );
}

/**
 * Child sessions: `start_session` starts another session because the person asked for one in
 * this chat. Its prompt is the agent's words, never the person's, so it gets no prompt
 * provenance: it cannot start sessions itself until the person writes in it. It keeps every
 * access limit of the session that started it.
 */
export class ChildSessionService {
  constructor(private readonly host: ChildSessionHost) {}

  async start(
    originId: string,
    input: StartSessionInput,
    turn: StartSessionTurn,
  ): Promise<StartSessionResult> {
    const origin = this.host.getTask(originId);
    if (!origin || !canStartSessions(origin)) {
      return refuse("Sessions can't be started from here. Do the work in this session.");
    }
    if (!turn.personRequest.trim()) {
      return refuse(
        "Only the user can ask for a new session, and this turn did not start with a message " +
          "from them. Suggest the work with propose_task instead.",
      );
    }
    const limits = CHILD_SESSION_LIMITS;
    const title = text(input.title).replace(/\s+/gu, " ");
    const task = text(input.task);
    const context = text(input.context);
    if (!title) return refuse("title is required.");
    if (title.length > limits.titleMaxChars) {
      return refuse(`title must be at most ${limits.titleMaxChars} characters.`);
    }
    if (task.length < limits.taskMinChars) {
      return refuse(
        "task is required: say what the new session should do and what done looks like.",
      );
    }
    if (task.length > limits.taskMaxChars) {
      return refuse(`task must be at most ${limits.taskMaxChars} characters.`);
    }
    if (context.length > limits.contextMaxChars) {
      return refuse(`context must be at most ${limits.contextMaxChars} characters.`);
    }

    const started = this.startedThisTurn(originId);
    if (started.length >= limits.perTurn) {
      return refuse(
        `At most ${limits.perTurn} sessions can be started from one message. Tell the user which are left.`,
      );
    }
    const normalized = normalizeChildSessionTitle(title);
    const same = started.find((item) => normalizeChildSessionTitle(item.title) === normalized);
    if (same) {
      return refuse(`This session was already started (session_id ${same.sessionTaskId}).`);
    }

    const place = this.findWorkspace(origin, text(input.project), turn.personRequest);
    if ("error" in place) return refuse(place.error);
    const { workspace } = place;
    // The person keeps this session out of the project's own folder, so the new one stays out too.
    const isolated = workspace.id === origin.workspaceId && worksInWorktree(origin);
    const worktree =
      (isolated || input.worktree === true) &&
      !workspace.isTemp &&
      workspace.permissions.write &&
      // An isolated project may hold several repositories, which this check does not see.
      (isolated || (await GitService.isGitRepo(workspace.path).catch(() => false)));

    const child = await this.host.createTask({
      title,
      prompt: buildChildSessionPrompt(task, context),
      workspaceId: workspace.id,
      source: "manual",
      agentConfig: {
        ...childSessionConfig(origin.agentConfig, {
          heldSources: this.host.untrustedSourcesHeldBy(originId),
          roleWorksOn: origin.assignedAgentRoleId
            ? this.host.getAgentRoleById(origin.assignedAgentRoleId)?.worksOn
            : undefined,
          gameSpendLatched: turn.gameSpendLatched,
        }),
        worktreeMode: worktree ? "worktree" : "local",
        startedFrom: { taskId: originId, kind: "asked" },
      },
    });
    const payload: ChildSessionEventPayload = {
      sessionTaskId: child.id,
      title,
      status: "completed",
    };
    this.host.logEvent(originId, "child_session_started", payload);
    return { ok: true, task: child, workspace, worktree };
  }

  /** Read from the record, so a turn resumed after a restart does not start a session twice. */
  private startedThisTurn(originId: string): ChildSessionEventPayload[] {
    const events = this.host.getTaskEvents(originId, {
      types: ["user_message", "child_session_started"],
      limit: 50,
    });
    const typeOf = (event: TaskEvent): string =>
      event.legacyType || event.payload?.legacyType || event.type;
    const lastMessage = events.map(typeOf).lastIndexOf("user_message");
    return events
      .slice(lastMessage + 1)
      .filter((event) => typeOf(event) === "child_session_started")
      .map((event) => event.payload as ChildSessionEventPayload);
  }

  /** The session's own folder, or another one of the person's that they named themselves. */
  private findWorkspace(
    origin: Task,
    project: string,
    personRequest: string,
  ): { workspace: Workspace } | { error: string } {
    const own = this.host.getWorkspaceById(origin.workspaceId);
    if (!project) return own ? { workspace: own } : { error: "This session's folder is gone." };
    const wanted = normalizeChildSessionTitle(project);
    const namesOf = (workspace: Workspace) =>
      [workspace.name, path.basename(workspace.path)].map(normalizeChildSessionTitle);
    if (own && namesOf(own).includes(wanted)) return { workspace: own };
    // A page or a file the agent read must not pick the folder: the person has to have named it.
    const said = ` ${normalizeChildSessionTitle(personRequest)} `;
    if (!wanted || !said.includes(` ${wanted} `)) {
      return {
        error:
          `The user did not name "${project}". Leave project out to work in this session's ` +
          "folder, or ask the user which project they mean.",
      };
    }
    if (origin.agentConfig?.botContained) {
      return { error: "This session works in its own folder and can't open another project." };
    }
    const matches = this.host
      .listWorkspaces()
      .filter((workspace) => !workspace.isTemp && namesOf(workspace).includes(wanted));
    if (matches.length === 1) return { workspace: matches[0]! };
    return {
      error:
        matches.length === 0
          ? `No project is called "${project}". Ask the user to add its folder first.`
          : `More than one project is called "${project}". Ask the user which folder they mean.`,
    };
  }
}
