import { LLM_PROVIDER_TYPES, type LLMProviderType, type Workspace } from "../../../shared/types";

/** What runs the first task: a connected model, or the person's own Claude Code or other agent. */
export type FirstTaskRoute =
  | { providerType: LLMProviderType; modelKey: string }
  | { runtime: "claude-code" }
  | { runtime: "agent"; agentId: string };

export function firstTaskRoute(config: {
  currentProvider: LLMProviderType;
  currentModel: string;
}): FirstTaskRoute {
  return { providerType: config.currentProvider, modelKey: config.currentModel };
}

export function sameFirstTaskRoute(a?: FirstTaskRoute, b?: FirstTaskRoute): boolean {
  if (!a || !b) return a === b;
  if ("runtime" in a || "runtime" in b) {
    if (!("runtime" in a && "runtime" in b) || a.runtime !== b.runtime) return false;
    return a.runtime !== "agent" || (b.runtime === "agent" && a.agentId === b.agentId);
  }
  return a.providerType === b.providerType && a.modelKey === b.modelKey;
}

function restoreRoute(route: unknown): FirstTaskRoute | undefined {
  if (!route || typeof route !== "object") return;
  const { runtime, agentId, providerType, modelKey } = route as Record<string, unknown>;
  if (runtime === "claude-code") return { runtime };
  if (runtime === "agent") {
    return typeof agentId === "string" && UUID.test(agentId) ? { runtime, agentId } : undefined;
  }
  const provider = LLM_PROVIDER_TYPES.find((type) => type === providerType);
  if (!provider || typeof modelKey !== "string" || !modelKey.trim() || modelKey.length > 200) {
    return;
  }
  return { providerType: provider, modelKey };
}

export type OnboardingExit =
  | { kind: "skip" | "explore" | "cancel" }
  | {
      kind: "submit" | "retry";
      prompt: string;
      workspaceId: string | null;
      route?: FirstTaskRoute;
    };

export interface FirstTaskDraft {
  prompt: string;
  workspaceId: string | null;
  submissionId: string;
  route?: FirstTaskRoute;
  /** A retry after losing the host reply must use exactly the same temporary workspace. */
  temporaryWorkspace?: Workspace;
  message?: string;
}

export type FirstTaskCommand = FirstTaskDraft & { kind: "submit" | "retry" };

export function firstTaskAction(
  prompt: string,
  workspaceId: string | null,
  draft?: FirstTaskDraft,
): OnboardingExit | undefined {
  if (!prompt.trim()) return;
  const retry = draft?.workspaceId === workspaceId && draft.prompt.trim() === prompt.trim();
  return { kind: retry ? "retry" : "submit", prompt, workspaceId };
}

export const FIRST_TASK_WORKSPACE_CHANGED =
  "The workspace changed. Review your request before starting it in this workspace.";
export const FIRST_TASK_UNCONFIRMED =
  "CoWork OS couldn’t confirm that this task started. Retry the same request to check for an existing task, or edit the request.";
export const FIRST_TASK_ROUTE_CHANGED =
  "The selected AI model changed. Restore the original selection before retrying, or edit your request to start a new task.";

type DraftStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const DRAFT_KEY = "cowork:first-task:draft:v1";
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** Reloads of the same window restore text and identity only. Never hydrate workspace objects,
 * permissions, credentials or a command from a browser storage record. */
function restoreDraft(storage?: DraftStore): FirstTaskDraft | undefined {
  try {
    const raw = storage?.getItem(DRAFT_KEY);
    if (!raw) return;
    const { prompt, workspaceId, submissionId, route } = JSON.parse(raw);
    if (
      typeof prompt !== "string" ||
      !prompt.trim() ||
      prompt.length > 500_000 ||
      typeof submissionId !== "string" ||
      !UUID.test(submissionId) ||
      (workspaceId !== null &&
        (typeof workspaceId !== "string" || !workspaceId.trim() || workspaceId.length > 256))
    )
      return;
    const restoredRoute = restoreRoute(route);
    if (route !== undefined && !restoredRoute) return;
    return {
      prompt,
      workspaceId,
      submissionId,
      message: FIRST_TASK_UNCONFIRMED,
      ...(restoredRoute ? { route: restoredRoute } : {}),
    };
  } catch {
    return;
  }
}

/**
 * A draft is never executable. A click creates one command, consumed at most once after
 * setup and the disclaimer. Command identity fences late replies even when a retry reuses
 * the host submission id.
 */
export class FirstTaskSubmission {
  private command?: FirstTaskCommand;
  private running = false;
  private saved?: FirstTaskDraft;

  constructor(private readonly storage?: DraftStore) {
    this.saved = restoreDraft(storage);
  }

  static forWindow() {
    try {
      return new FirstTaskSubmission(window.sessionStorage);
    } catch {
      return new FirstTaskSubmission();
    }
  }

  private remember(draft?: FirstTaskDraft) {
    this.saved = draft;
    try {
      if (!draft) this.storage?.removeItem(DRAFT_KEY);
      else
        this.storage?.setItem(
          DRAFT_KEY,
          JSON.stringify({
            prompt: draft.prompt,
            submissionId: draft.submissionId,
            workspaceId: draft.temporaryWorkspace?.id ?? draft.workspaceId,
            route: draft.route,
          }),
        );
    } catch {
      // Private or full storage must not break in-memory retry or restore a different request.
      try {
        this.storage?.removeItem(DRAFT_KEY);
      } catch {
        /* Storage is disabled. */
      }
    }
  }

  get draft() {
    return this.saved;
  }

  begin(action: OnboardingExit): FirstTaskCommand | undefined {
    if (!("prompt" in action)) {
      this.clear();
      return;
    }
    if (this.command || !action.prompt.trim()) return;
    const previous = this.saved;
    const same =
      action.kind === "retry" &&
      previous?.workspaceId === action.workspaceId &&
      previous.prompt.trim() === action.prompt.trim();
    const draft: FirstTaskDraft = {
      prompt: action.prompt,
      workspaceId: action.workspaceId,
      submissionId: same ? previous.submissionId : crypto.randomUUID(),
      route: same ? (previous.route ?? action.route) : action.route,
      ...(same && previous.temporaryWorkspace
        ? { temporaryWorkspace: previous.temporaryWorkspace }
        : {}),
    };
    this.remember(draft);
    this.command = { ...draft, kind: action.kind };
    return this.command;
  }

  current(command: FirstTaskCommand) {
    return this.command === command;
  }

  workspaceChanged(workspaceId: string | null) {
    const current = this.command;
    if (!current || current.workspaceId === workspaceId) return false;
    return this.fail(current, FIRST_TASK_WORKSPACE_CHANGED);
  }

  fail(command: FirstTaskCommand, message: string) {
    if (!this.current(command)) return false;
    this.saved = { ...this.saved!, message };
    this.command = undefined;
    this.running = false;
    return true;
  }

  clear() {
    this.remember();
    this.detach();
  }

  detach() {
    this.command = undefined;
    this.running = false;
  }

  async dispatch(
    command: FirstTaskCommand,
    host: {
      currentWorkspace: () => Workspace | null;
      temporaryWorkspace: () => Promise<Workspace | null>;
      route?: () => Promise<FirstTaskRoute>;
      create: (
        workspace: Workspace,
        isCurrent: () => boolean,
        route?: FirstTaskRoute,
      ) => Promise<boolean>;
      onSuccess: (workspace: Workspace) => void;
      onFailure: (draft: FirstTaskDraft) => void;
    },
  ) {
    if (this.running || !this.current(command)) return;
    this.running = true;
    const valid = () =>
      this.current(command) && command.workspaceId === (host.currentWorkspace()?.id ?? null);
    const failed = (message: string) => {
      if (this.fail(command, message)) host.onFailure(this.saved!);
    };
    try {
      if (!valid()) return failed(FIRST_TASK_WORKSPACE_CHANGED);
      const workspace =
        host.currentWorkspace() ?? command.temporaryWorkspace ?? (await host.temporaryWorkspace());
      if (!valid()) return failed(FIRST_TASK_WORKSPACE_CHANGED);
      if (!workspace) return failed("Could not create a workspace for the first task.");
      if (!command.workspaceId) this.remember({ ...this.saved!, temporaryWorkspace: workspace });
      const route = host.route ? await host.route() : command.route;
      if (!valid()) return failed(FIRST_TASK_WORKSPACE_CHANGED);
      if (command.route && !sameFirstTaskRoute(command.route, route)) {
        return failed(FIRST_TASK_ROUTE_CHANGED);
      }
      if (route) this.remember({ ...this.saved!, route });
      const started = await host.create(workspace, valid, route);
      if (!valid()) return failed(FIRST_TASK_WORKSPACE_CHANGED);
      if (!started) return failed(FIRST_TASK_UNCONFIRMED);
      this.clear();
      host.onSuccess(workspace);
    } catch (error) {
      failed(error instanceof Error ? error.message : FIRST_TASK_UNCONFIRMED);
    }
  }
}
